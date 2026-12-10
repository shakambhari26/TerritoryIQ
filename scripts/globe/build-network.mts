/**
 * Builds a network lens (dealers, retailers; masons, engineers later) from its sheet, placed on the places the
 * sales lens already put on the map. No new geography: a dealer lands on an existing place ID, so a block is the same
 * block in every lens.
 *
 *   node scripts/globe/build-network.mts dealers           # writes data/generated/dealers.json
 *   node scripts/globe/build-network.mts dealers --check   # resolve and report, write nothing
 *   node scripts/globe/build-network.mts retailers         # writes data/generated/retailers.json
 *
 * Inputs (read-only, offline)
 *   data-source/<sheet file>             the lens's sheet (file name in its config); its SHA-256 is recorded in the output
 *   data/generated/globe-overlay.json    the shared places (run `npm run data:build-globe` first)
 *   src/features/globe/lenses/<lens>.config.ts   the reviewed rules (see network-config.ts for how a row is placed)
 *
 * The build fails on any row that is placed by nothing, a rule that matches no row, a rule that moves a row to another
 * district without being a "moved" rule, an unknown header, month columns that are not consecutive months, or a sales value that is not a number. Cells under no header are reported, never read. Every placement that is
 * not automatic is printed, so the report is the review.
 */

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DEALERS_CONFIG } from "../../src/features/globe/lenses/dealers.config.ts";
import { monthLabel, monthOfExcelDate, monthOfHeader, ruleKey, type NetworkConfig } from "../../src/features/globe/lenses/network-config.ts";
import type { BuiltEntity, BuiltHeld, BuiltNetwork, BuiltPlacement } from "../../src/features/globe/lenses/network-server-types.ts";
import { RETAILERS_CONFIG } from "../../src/features/globe/lenses/retailers.config.ts";
import { DEALER_LENS, RETAILER_LENS, type LensId, type NetworkLens } from "../../src/features/globe/lenses/registry.ts";
import { matchKey, tidyName } from "../../src/features/globe/roster/sheet-clean.ts";
import { ROOT, SOURCE_DIR } from "../lib/sources.ts";
import { readFirstSheet, readSheets } from "../lib/xlsx.ts";

const LENSES: Partial<Record<LensId, { lens: NetworkLens; config: NetworkConfig }>> = {
  dealers: { lens: DEALER_LENS, config: DEALERS_CONFIG },
  retailers: { lens: RETAILER_LENS, config: RETAILERS_CONFIG },
};

const lensId = process.argv[2] as LensId | undefined;
const CHECK_ONLY = process.argv.includes("--check");
const target = lensId ? LENSES[lensId] : undefined;
if (!target) {
  console.error(`Usage: node scripts/globe/build-network.mts <${Object.keys(LENSES).join("|")}> [--check]`);
  process.exit(2);
}
const { lens, config } = target;
const GENERATED = path.join(ROOT, "data", "generated");

// ------------------------------------------------------------------ places --
interface Place {
  id: string;
  name: string;
  districtId: string | null;
  placement?: { keys: string[] };
}
const overlay = JSON.parse(await readFile(path.join(GENERATED, "globe-overlay.json"), "utf8").catch(() => {
  console.error("data/generated/globe-overlay.json is missing. Run `npm run data:build-globe` first.");
  process.exit(1);
})) as { meta: { generatedAt: string }; districts: Array<{ id: string; name: string }>; blocks: Place[] };
const districtByName = new Map(overlay.districts.map((d) => [d.name, d]));
const districtName = new Map(overlay.districts.map((d) => [d.id, d.name]));

// ------------------------------------------------------------------- sheet --
const sheetPath = path.join(SOURCE_DIR, config.sheet.file);
const bytes = await readFile(sheetPath).catch(() => {
  console.error(`The sheet is missing: data-source/${config.sheet.file}. Nothing was built.`);
  process.exit(1);
});
const sha256 = createHash("sha256").update(bytes).digest("hex");
const HEADER_ROW = config.sheet.headerRow ?? 1;
let rows: ReturnType<typeof readFirstSheet>;
if (config.sheet.sheetName) {
  const sheets = readSheets(bytes);
  const wanted = sheets.find((s) => s.name.trim() === config.sheet.sheetName);
  if (!wanted) {
    console.error(`The workbook has no "${config.sheet.sheetName}" sheet (it has: ${sheets.map((s) => s.name).join(", ")}). Nothing was built.`);
    process.exit(1);
  }
  rows = wanted.rows;
} else rows = readFirstSheet(bytes);
const header = rows.find((r) => r.row === HEADER_ROW);
if (!header) throw new Error(`The sheet has no header row (row ${HEADER_ROW}).`);
const norm = (s: string) => s.replace(/\s+/g, " ").trim();
const problems: string[] = [];
// Headers the sheet leaves blank but its owner has named (config.sheet.blankHeaders).
for (const [letter, { header: text, note }] of Object.entries(config.sheet.blankHeaders ?? {})) {
  const written = norm(header.cells[letter] ?? "");
  if (written && written.toUpperCase() !== text.toUpperCase()) problems.push(`column ${letter}: the rule names it "${text}" but the sheet now says "${written}"; remove or update the rule`);
  else if (!rows.some((r) => r.row > HEADER_ROW && norm(r.cells[letter] ?? "") !== "")) problems.push(`column ${letter}: the rule names it "${text}" but no row fills it`);
  else if (!written) {
    header.cells[letter] = text;
    console.log(`  column ${letter} read as ${text}: ${note}`);
  }
}
const letterOf = new Map(Object.entries(header.cells).map(([letter, text]) => [norm(text).toUpperCase(), letter]));
const column = (headerText: string | undefined) => (headerText ? letterOf.get(headerText.toUpperCase()) : undefined);
for (const [field, headerText] of Object.entries(config.sheet.columns)) {
  if (headerText && !column(headerText)) problems.push(`no "${headerText}" column (for ${field}); headers are: ${[...letterOf.keys()].join(", ")}`);
}
// Column letters in sheet order: A..Z, AA..
const columnIndex = (letter: string) => [...letter].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
// The month columns, in sheet order. They must be consecutive months, each once.
const monthColumns: Array<{ letter: string; month: number }> = [];
const monthYears = new Set<number>();
let period: string | null = null;
if (config.sheet.monthHeader) {
  for (const [text, letter] of [...letterOf].sort((a, b) => columnIndex(a[1]) - columnIndex(b[1]))) {
    if (config.sheet.monthHeader === "excel-date") {
      const date = monthOfExcelDate(text);
      if (!date) continue;
      monthYears.add(date.year);
      monthColumns.push({ letter, month: date.month });
      continue;
    }
    if (!config.sheet.monthHeader.test(text)) continue;
    const month = monthOfHeader(text);
    if (month === null) problems.push(`column ${letter} "${text}" looks like a month but is not one`);
    else monthColumns.push({ letter, month });
  }
  if (!monthColumns.length) problems.push(`no month columns (headers like "APR", "MAY", "JUNE")`);
  for (let i = 1; i < monthColumns.length; i++) {
    if (monthColumns[i].month !== (monthColumns[i - 1].month + 1) % 12) problems.push(`month columns are not consecutive months: ${monthColumns.map((m) => monthLabel(m.month)).join(", ")}`);
  }
  if (monthColumns.length) period = monthColumns.length === 1 ? monthLabel(monthColumns[0].month) : `${monthLabel(monthColumns[0].month)}–${monthLabel(monthColumns.at(-1)!.month)}`;
  if (period && monthYears.size === 1) period += ` ${[...monthYears][0]}`;
}
const totalLetter = column(config.sheet.totalHeader);
if (config.sheet.totalHeader && !totalLetter) problems.push(`no "${config.sheet.totalHeader}" column (the period total)`);
for (const text of config.sheet.notRead ?? []) if (!column(text)) problems.push(`no "${text}" column, which the rules say is deliberately not read; update notRead`);
const months = monthColumns.map((m) => monthLabel(m.month));
if (problems.length) fail();

// Cells under no header are never read. Say so, so a column added without a header is noticed, not silently dropped.
const unheaded = new Map<string, number[]>();
for (const row of rows) {
  if (row.row <= HEADER_ROW) continue;
  for (const [letter, value] of Object.entries(row.cells)) {
    if (header.cells[letter] !== undefined || norm(value) === "") continue;
    unheaded.set(letter, [...(unheaded.get(letter) ?? []), row.row]);
  }
}

const cell = (row: (typeof rows)[number], field: keyof NetworkConfig["sheet"]["columns"]) => {
  const letter = column(config.sheet.columns[field]);
  return letter ? norm(row.cells[letter] ?? "") : "";
};

// ----------------------------------------------------------------- resolve --
type Resolution =
  | { kind: "place"; placeId: string; districtId: string; rule: BuiltPlacement["rule"]; note: string | null }
  | { kind: "held"; districtId: string; reason: string };

const used = new Set<string>();
const townIds = new Map<string, { id: string; name: string; districtId: string; note: string }>();
const seenTownNumbers = new Set<number>();
for (const [key, town] of Object.entries(config.places.towns)) {
  const district = districtByName.get(town.district);
  if (!district) problems.push(`town rule "${key}": unknown district "${town.district}"`);
  if (seenTownNumbers.has(town.id)) problems.push(`town rule "${key}": town number ${town.id} is used twice`);
  seenTownNumbers.add(town.id);
  if (district) townIds.set(key, { id: `GT-${town.id}`, name: town.name, districtId: district.id, note: town.note });
}

function resolve(sheetDistrict: string, sheetBlock: string, where: string): Resolution | null {
  const key = ruleKey(sheetDistrict, sheetBlock);
  const homeName = config.places.districts[sheetDistrict];
  const home = homeName ? districtByName.get(homeName) : undefined;
  if (!home) {
    problems.push(`${where}: no district for the sheet's "${sheetDistrict}" (add it to places.districts)`);
    return null;
  }
  const rules = [config.places.toConfirm[key], config.places.towns[key], config.places.aliases[key]].filter(Boolean).length;
  if (rules > 1) {
    problems.push(`${where}: "${key}" has more than one rule`);
    return null;
  }
  if (config.places.toConfirm[key]) {
    used.add(key);
    return { kind: "held", districtId: home.id, reason: config.places.toConfirm[key] };
  }
  const town = townIds.get(key);
  if (town) {
    used.add(key);
    if (town.districtId !== home.id) problems.push(`${where}: town "${town.name}" is not in the sheet's district ${home.name}`);
    return { kind: "place", placeId: town.id, districtId: town.districtId, rule: "town", note: town.note };
  }
  const alias = config.places.aliases[key];
  if (alias) {
    used.add(key);
    const district = alias.district ? districtByName.get(alias.district) : home;
    if (!district) {
      problems.push(`${where}: alias names an unknown district "${alias.district}"`);
      return null;
    }
    // GUARDRAIL: a row changes district only through a rule that says so.
    if (district.id !== home.id && alias.kind !== "moved") problems.push(`${where}: alias moves the row to ${district.name} but is not a "moved" rule`);
    if (district.id === home.id && alias.kind === "moved") problems.push(`${where}: "moved" rule does not move the row`);
    const found = overlay.blocks.filter((b) => b.districtId === district.id && b.name === alias.place);
    if (found.length !== 1) {
      problems.push(`${where}: alias names "${alias.place}" in ${district.name}, which matches ${found.length} places`);
      return null;
    }
    return { kind: "place", placeId: found[0].id, districtId: district.id, rule: alias.kind, note: alias.note };
  }
  const wanted = matchKey(sheetBlock);
  const found = overlay.blocks.filter((b) => b.districtId === home.id && (b.placement?.keys ?? [matchKey(b.name)]).includes(wanted));
  if (found.length !== 1) {
    const elsewhere = overlay.blocks.filter((b) => b.districtId !== home.id && (b.placement?.keys ?? []).includes(wanted));
    const hint = elsewhere.length ? ` (a place of that name is in ${elsewhere.map((b) => districtName.get(b.districtId!)).join(", ")})` : "";
    problems.push(`${where}: "${sheetBlock}" matches ${found.length} places in ${home.name}${hint}`);
    return null;
  }
  return { kind: "place", placeId: found[0].id, districtId: home.id, rule: "automatic", note: null };
}

// ---------------------------------------------------------------- entities --
const placements = new Map<string, BuiltPlacement>();
const held = new Map<string, BuiltHeld>();
const statuses: Record<string, number> = {};
const fys = new Set<string>();
const placeholders = new Set(config.employees.placeholders.map((p) => p.toUpperCase()));
const usedEmployeeAliases = new Set<string>();
let dataRows = 0;

function employeeName(raw: string): string | null {
  const upper = raw.toUpperCase();
  if (!upper || placeholders.has(upper)) return null;
  const alias = config.employees.aliases[upper];
  if (alias) usedEmployeeAliases.add(upper);
  return alias ?? tidyName(raw);
}

for (const row of rows.filter((r) => r.row > HEADER_ROW).sort((a, b) => a.row - b.row)) {
  const name = cell(row, "name");
  const sheetDistrict = cell(row, "district");
  const sheetBlock = cell(row, "block");
  if (!name && !sheetDistrict && !sheetBlock) continue; // a blank row
  dataRows++;
  const where = `row ${row.row}`;
  if (!name || !sheetDistrict || !sheetBlock) {
    problems.push(`${where}: a blank ${!name ? "name" : !sheetDistrict ? "district" : "block"}`);
    continue;
  }
  let volume: number | null = null;
  let monthly: number[] | null = null;
  if (monthColumns.length) {
    monthly = monthColumns.map(({ letter }) => {
      const raw = norm(row.cells[letter] ?? "");
      const v = raw === "" ? 0 : Number(raw);
      if (!Number.isFinite(v)) problems.push(`${where}: ${header.cells[letter]} sales "${raw}" is not a number`);
      return Math.round(v * 1000) / 1000;
    });
    if (monthly.some((v) => !Number.isFinite(v))) continue;
    volume = Math.round(monthly.reduce((a, b) => a + b, 0) * 1000) / 1000;
    if (totalLetter) {
      const raw = norm(row.cells[totalLetter] ?? "");
      const total = raw === "" ? 0 : Number(raw);
      if (!Number.isFinite(total) || Math.abs(total - volume) > 0.01) problems.push(`${where}: the months add up to ${volume} but ${config.sheet.totalHeader} says "${raw}"`);
    }
  }
  const status = cell(row, "status") || null;
  const fy = cell(row, "fy") || null;
  if (status) statuses[status] = (statuses[status] ?? 0) + 1;
  if (fy) fys.add(fy);
  const entity: BuiltEntity = {
    id: `${lens.id === "dealers" ? "DL" : lens.id.slice(0, 2).toUpperCase()}-${row.row}`,
    sourceRow: row.row,
    name: tidyName(name),
    status,
    fy,
    volume,
    monthly,
    employee: employeeName(cell(row, "employee")),
    sheetDistrict,
    sheetBlock,
    ...(config.sheet.columns.parent ? { parent: cell(row, "parent") ? tidyName(cell(row, "parent")) : null } : {}),
  };
  const res = resolve(sheetDistrict, sheetBlock, `${where} (${ruleKey(sheetDistrict, sheetBlock)})`);
  if (!res) continue;
  if (res.kind === "held") {
    const k = `${res.districtId}|${res.reason}`;
    const group = held.get(k) ?? { districtId: res.districtId, reason: res.reason, entities: [] };
    group.entities.push(entity);
    held.set(k, group);
  } else {
    const group = placements.get(res.placeId) ?? { placeId: res.placeId, districtId: res.districtId, rule: res.rule, note: res.note, entities: [] };
    // Two sheet spellings of one place (KHANAKUL 1 / KHANAKUL I) join the same group; keep the stronger explanation.
    if (group.rule === "automatic" && res.rule !== "automatic") Object.assign(group, { rule: res.rule, note: res.note });
    group.entities.push(entity);
    placements.set(res.placeId, group);
  }
}

const allRules = [...Object.keys(config.places.aliases), ...Object.keys(config.places.towns), ...Object.keys(config.places.toConfirm)];
for (const key of allRules) if (!used.has(key)) problems.push(`rule "${key}" matches no sheet row`);
for (const key of Object.keys(config.employees.aliases)) if (!usedEmployeeAliases.has(key)) problems.push(`employee alias "${key}" matches no sheet row`);
if (problems.length) fail();

function fail(): never {
  console.error(`The ${lens.noun.many} sheet could not be placed completely (${problems.length} problem(s)):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}

// ------------------------------------------------------------------ output --
const placementList = [...placements.values()].sort((a, b) => a.placeId.localeCompare(b.placeId));
const heldList = [...held.values()];
const inTowns = placementList.filter((p) => p.rule === "town").reduce((n, p) => n + p.entities.length, 0);
const onPlaces = placementList.filter((p) => p.rule !== "town").reduce((n, p) => n + p.entities.length, 0);
const toConfirm = heldList.reduce((n, h) => n + h.entities.length, 0);
const usedTowns = new Set(placementList.filter((p) => p.rule === "town").map((p) => p.placeId));
const generatedAt = new Date().toISOString();

const built: BuiltNetwork = {
  meta: {
    schema: 2,
    lens: lens.id,
    generatedAt,
    source: {
      kind: "built-in",
      from: `${config.sheet.file}, the ${lens.noun.one} list the app was built with`,
      at: generatedAt,
      fileName: config.sheet.file,
      verify: `Rebuild with \`node scripts/globe/build-network.mts ${lens.id}\`: it prints every ${lens.noun.one} placed by a rule, and fails if any row cannot be placed.`,
    },
    sheet: { fileName: config.sheet.file, sha256, rows: dataRows, period, months, fy: [...fys].sort(), statuses },
    counts: { total: onPlaces + inTowns + toConfirm, onPlaces, inTowns, toConfirm },
    placesBuiltAgainst: { generatedAt: overlay.meta.generatedAt, places: overlay.blocks.length },
  },
  towns: [...townIds.values()].filter((t) => usedTowns.has(t.id)),
  placements: placementList,
  toConfirm: heldList,
};
if (built.meta.counts.total !== dataRows) throw new Error(`Counted ${built.meta.counts.total} ${lens.noun.many} but the sheet has ${dataRows} rows.`);

// ------------------------------------------------------------------ report --
const placeName = (id: string) => overlay.blocks.find((b) => b.id === id)?.name ?? townIds.get([...townIds].find(([, t]) => t.id === id)?.[0] ?? "")?.name ?? id;
const byRule = new Map<string, number>();
for (const p of placementList) byRule.set(p.rule, (byRule.get(p.rule) ?? 0) + p.entities.length);
console.log(`${lens.label}: ${dataRows} rows (sheet SHA-256 ${sha256.slice(0, 12)}…), period ${period ?? "none"}, FY ${[...fys].join(", ")}, status ${JSON.stringify(statuses)}`);
if (months.length) {
  const all = [...placementList, ...heldList].flatMap((p) => p.entities);
  const totals = months.map((m, i) => `${m} ${(Math.round(all.reduce((n, e) => n + (e.monthly?.[i] ?? 0), 0) * 100) / 100).toLocaleString("en-IN")}`);
  console.log(`  sales by month: ${totals.join(" · ")}`);
}
for (const [letter, at] of unheaded) console.warn(`  NOT READ: column ${letter} has no header but ${at.length} row(s) fill it (rows ${at.join(", ")}). Give it a header to include it.`);
console.log(`  on map places: ${onPlaces} · in towns without an outline: ${inTowns} · block to confirm: ${toConfirm}`);
console.log(`  placed by rule: ${[...byRule].map(([r, n]) => `${r} ${n}`).join(", ")}`);
for (const rule of ["moved", "locality", "municipal", "town"] as const) {
  const list = placementList.filter((p) => p.rule === rule);
  if (!list.length) continue;
  console.log(`  ${rule}:`);
  for (const p of list) console.log(`    ${[...new Set(p.entities.map((e) => `${e.sheetDistrict} / ${e.sheetBlock}`))].join(" + ")} -> ${placeName(p.placeId)} (${districtName.get(p.districtId)}), ${p.entities.length} · ${p.note}`);
}
if (heldList.length) {
  console.log(`  to confirm (kept in their district, not on a block):`);
  for (const h of heldList) console.log(`    ${districtName.get(h.districtId)}: ${h.entities.length} · ${h.reason}`);
}
const placeCount = overlay.blocks.length;
const covered = new Set(placementList.filter((p) => p.rule !== "town").map((p) => p.placeId)).size;
console.log(`Coverage: ${covered} of ${placeCount} map places have at least one ${lens.noun.one}.`);
const everyone = [...placementList, ...heldList].flatMap((p) => p.entities);
if (config.sheet.columns.employee) {
  const employees = new Map<string, number>();
  for (const e of everyone) employees.set(e.employee ?? "(none given)", (employees.get(e.employee ?? "(none given)") ?? 0) + 1);
  console.log(`${lens.employeeLabel} names: ${employees.size} (${[...employees].filter(([n]) => n === "(none given)").map(([, c]) => c)[0] ?? 0} rows give none). Linking to the team happens on the server, against the team in force.`);
}
if (config.sheet.columns.parent) {
  const parents = new Set(everyone.map((e) => e.parent).filter(Boolean));
  console.log(`${config.sheet.columns.parent}: ${parents.size} different names; ${everyone.filter((e) => !e.parent).length} rows give none.`);
}

if (!CHECK_ONLY) {
  await writeFile(path.join(GENERATED, lens.file), JSON.stringify(built));
  console.log(`wrote data/generated/${lens.file}`);
}
