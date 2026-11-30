import "server-only";
import { parseWorkbook } from "../../../../scripts/lib/workbook.ts";
import { ALIASES, AREAS_WITHOUT_OUTLINE, OUTSIDE_STATE, TERRITORY_DISTRICT, TOWN_OUTLINES } from "../area-mapping.config.ts";
import type { ServerManifest, ServerRecord } from "../server-types.ts";
import type { ImportReport } from "../team-types.ts";

export type { ImportReport };
import type { Roster } from "./roster.server.ts";
import { buildCanonical, editDistance, matchKey, placeName, tidyName } from "./sheet-clean.ts";

/**
 * Reads an uploaded team sheet (.xlsx) into a roster: either the area-mapping layout (DISTRICT, BLOCK, ASM, PRIMARY ×3,
 * SECONDARY ×5, DSO ×3) or the designation layout (a "Dump" sheet with District, Name of Block and one column per post,
 * managers included: scripts/lib/workbook.ts). Every row is placed the way the build does: the reviewed rules in
 * area-mapping.config.ts first, then the row's name inside its district, then a close spelling (at most two letters
 * different) inside its district, shown in the preview for a person to check. A row that still matches no place, or
 * more than one, is reported as not placed: it is never moved to another district or guessed.
 * Names are cleaned exactly as the build cleans them (sheet-clean.ts).
 */

export type ImportResult = { ok: true; roster: Roster; report: ImportReport } | { ok: false; error: string };

const compact = (key: string) => key.split("#")[0];
const numeral = (key: string) => key.split("#")[1] ?? "";

export function importSheet(bytes: Buffer, base: ServerManifest): ImportResult {
  let sheet: ReturnType<typeof parseWorkbook>;
  try {
    sheet = parseWorkbook(bytes);
  } catch (error) {
    return { ok: false, error: `This file is not a team sheet the app can read: ${error instanceof Error ? error.message : "it could not be read"}.` };
  }
  if (sheet.units.length === 0) return { ok: false, error: "The sheet has no rows." };
  if (sheet.units.length > 5000) return { ok: false, error: "The sheet has too many rows." };

  const territoryOf = new Map(sheet.salesTerritories.map((t) => [t.id, t.label.trim()]));
  const districtIdByName = new Map(base.districts.map((d) => [d.name.toLowerCase(), d.id]));
  const districtName = new Map(base.districts.map((d) => [d.id, d.name]));
  const territoryDistrict = new Map(Object.entries(TERRITORY_DISTRICT).map(([k, v]) => [k.toLowerCase(), v]));
  // Only ever the blocks of one named district: an unknown district matches nothing (it is reported, never searched state-wide).
  const blocksIn = (districtId: string | undefined) => (districtId ? base.blocks.filter((b) => b.districtId === districtId) : []);

  const canonical = buildCanonical(sheet.units.flatMap((u) => [...u.slots, ...(u.managers ?? [])].flatMap((s) => s.names.map((raw) => ({ territory: territoryOf.get(u.salesTerritoryId)!, raw })))));
  const corrections = new Map<string, string>();
  const clean = (raw: string, territory: string) => {
    const tidy = tidyName(raw);
    const name = canonical.get(territory)?.get(tidy) ?? tidy;
    const original = raw.replace(/\s+/g, " ").trim();
    if (name !== original && name.toLowerCase() !== original.toLowerCase()) corrections.set(original, name);
    return name;
  };

  const roster: Roster = Object.fromEntries(base.blocks.map((b) => [b.id, [] as ServerRecord[]]));
  const report: ImportReport = { rows: sheet.units.length, placed: 0, outside: [], unplaced: [], guessed: [], corrections: [] };

  for (const [index, unit] of sheet.units.entries()) {
    const territory = territoryOf.get(unit.salesTerritoryId)!;
    const label = unit.blockLabel.trim();
    const ruleKey = `${territory}|${label}`;
    const row = unit.sourceRow;

    if (OUTSIDE_STATE[ruleKey]) {
      report.outside.push({ row, territory, label, note: OUTSIDE_STATE[ruleKey] });
      continue;
    }
    let blockId: string | null = null;
    const area = AREAS_WITHOUT_OUTLINE[ruleKey] ?? TOWN_OUTLINES[ruleKey];
    if (area) blockId = base.blocks.find((b) => b.placement?.areaKey === area.key)?.id ?? null;
    if (!blockId) {
      const alias = ALIASES[ruleKey];
      const districtId = districtIdByName.get((alias?.district ?? territoryDistrict.get(territory.toLowerCase()) ?? "").toLowerCase());
      const wanted = matchKey(alias?.osm ?? label);
      const wantedFixed = matchKey(placeName(label));
      const exact = (pool: typeof base.blocks) => pool.filter((b) => b.placement?.keys.includes(wanted) || b.placement?.keys.includes(wantedFixed));
      let hits = exact(blocksIn(districtId));
      if (hits.length === 1) blockId = hits[0].id;
      else if (hits.length === 0) {
        // A close spelling inside the district: the same trailing numeral and at most two letters different.
        hits = blocksIn(districtId).filter((b) => b.placement?.keys.some((k) => numeral(k) === numeral(wanted) && editDistance(compact(k), compact(wanted)) <= 2 && compact(wanted).length >= 4));
        if (districtId && hits.length === 1) {
          blockId = hits[0].id;
          report.guessed.push({ row, label, place: hits[0].name, district: districtName.get(hits[0].districtId ?? "") ?? "", how: "close spelling" });
        }
        // GUARDRAIL: a row is never moved to a district its DISTRICT column does not name (that would be a guess). The
        // only cross-district rows are the reviewed ones in area-mapping.config.ts (ALIASES / MOVED_BY_OUTLINE).
      }
      if (!blockId) {
        report.unplaced.push({ row, territory, label, reason: districtId ? (hits.length > 1 ? "matches more than one place" : "no place with this name in the district") : `unknown district "${territory}"` });
        continue;
      }
    }

    const people: ServerRecord["people"] = [];
    // The working team, then the managers (shown, never counted), as the build orders them.
    for (const slot of [...unit.slots, ...(unit.managers ?? [])]) {
      if (slot.status === "vacant") people.push({ role: slot.role, slot: slot.slot, name: null, vacant: true });
      else for (const raw of slot.names) if (raw.trim()) people.push({ role: slot.role, slot: slot.slot, name: clean(raw, territory), vacant: false });
    }
    roster[blockId].push({
      unitId: `TU-${String(index + 1).padStart(3, "0")}`,
      sourceRow: row,
      blockLabel: placeName(label),
      territory,
      people,
      namedPeople: people.filter((p) => !p.vacant).length,
    });
    report.placed++;
  }
  report.corrections = [...corrections].map(([from, to]) => ({ from, to })).filter((c) => c.from.split(" ").length !== c.to.split(" ").length || editDistance(c.from.toLowerCase(), c.to.toLowerCase()) > 0);
  return { ok: true, roster, report };
}
