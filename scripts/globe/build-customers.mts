/**
 * Builds the customer lens from data-source/CUSTOMER LIST.xlsx (dealers and distributors across India) onto the India
 * map (data/generated/india-overlay.json, from build-india-map.mts). Writes data/generated/customer-list.json (server
 * only: it holds firms, owners and phones).
 *
 * Guardrails, agreed with the sheet's owner (2026-11-30): nothing is removed, merged or de-duplicated.
 *   - Every row that has anything in it becomes exactly one customer (`CU-<row>`), repeats included. Only rows with no
 *     cell filled at all (the blank rows after the list) are skipped, and they are counted.
 *   - A row is placed in the district its State and District cells name, through a reviewed rule in customers.config.ts
 *     (spelling, sales area). No rule, no guess: the build fails and names the row.
 *   - Names that also appear in the West Bengal dealer list, or more than once in this list, are written to ONE list of
 *     NB notes (for the NB box). A note never changes, moves or hides a row. Where the same name is in the same district
 *     (very likely the same firm) the dealer list's sales are shown on the customer.
 *   - Every text is kept as written (outer spaces trimmed). The total placed must equal the rows read, or nothing is written.
 *
 *   node scripts/globe/build-customers.mts [--check]
 */

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { readFirstSheet } from "../lib/xlsx.ts";
import { ROOT, SOURCE_DIR } from "../lib/sources.ts";
import { CUSTOMERS_CONFIG } from "../../src/features/globe/lenses/customers.config.ts";
import { SIMILAR_NAMES } from "../../src/features/globe/lenses/customer-notes.config.ts";
import { firmKey } from "../../src/features/globe/lenses/firm-name.ts";
import type { BuiltCustomers } from "../../src/features/globe/lenses/customer-server-types.ts";
import type { CustomerEntity, CustomerNote, NoteCustomer, NoteDealer } from "../../src/features/globe/lenses/customer-types.ts";
import type { BuiltNetwork } from "../../src/features/globe/lenses/network-server-types.ts";

const CHECK_ONLY = process.argv.includes("--check");
const GENERATED = path.join(ROOT, "data", "generated");
const config = CUSTOMERS_CONFIG;

// --------------------------------------------------------------- the map --
const india = JSON.parse(await readFile(path.join(GENERATED, "india-overlay.json"), "utf8")) as {
  meta: { generatedAt: string };
  districts: Array<{ id: string; name: string }>;
  blocks: Array<{ id: string; name: string; districtId: string }>;
  sheetKeys: Record<string, string>;
};
const placeById = new Map(india.blocks.map((b) => [b.id, b]));
const stateName = new Map(india.districts.map((d) => [d.id, d.name]));

// ------------------------------------------------------------- the sheet --
const sheetPath = path.join(SOURCE_DIR, config.sheet.file);
const bytes = await readFile(sheetPath);
const sha256 = createHash("sha256").update(bytes).digest("hex");
const rows = readFirstSheet(bytes);
const headerRow = rows.find((r) => r.row === 1);
if (!headerRow) throw new Error(`${config.sheet.file}: no header row.`);
const letterOf = new Map<string, string>();
for (const [letter, text] of Object.entries(headerRow.cells)) {
  const header = text.trim().toUpperCase();
  if (!header) continue;
  if (letterOf.has(header)) throw new Error(`${config.sheet.file}: the header "${header}" appears twice.`);
  letterOf.set(header, letter);
}
const col = {} as Record<keyof typeof config.sheet.columns, string>;
for (const [key, header] of Object.entries(config.sheet.columns) as Array<[keyof typeof config.sheet.columns, string]>) {
  const letter = letterOf.get(header);
  if (!letter) throw new Error(`${config.sheet.file}: no column headed "${header}". Headers found: ${[...letterOf.keys()].join(", ")}.`);
  col[key] = letter;
}
const unread = [...letterOf.entries()].filter(([, letter]) => !Object.values(col).includes(letter));
const cell = (r: (typeof rows)[number], key: keyof typeof col) => (r.cells[col[key]] ?? "").trim();
const optional = (r: (typeof rows)[number], key: keyof typeof col) => cell(r, key) || null;

// ------------------------------------------------------------ the dealers --
let dealers: BuiltNetwork | null = null;
try {
  dealers = JSON.parse(await readFile(path.join(GENERATED, "dealers.json"), "utf8")) as BuiltNetwork;
} catch {
  console.log("note: data/generated/dealers.json is not built; no dealer-list notes can be written.");
}
const wbDistrictName = new Map<string, string>();
try {
  const wb = JSON.parse(await readFile(path.join(GENERATED, "globe-overlay.json"), "utf8")) as { districts: Array<{ id: string; name: string }> };
  for (const d of wb.districts) wbDistrictName.set(d.id, d.name);
} catch {
  /* no West Bengal map: dealer districts are shown as the dealer sheet writes them */
}
interface DealerRef extends NoteDealer {
  districtName: string;
}
const dealerList: DealerRef[] = [];
for (const p of dealers?.placements ?? [])
  for (const e of p.entities) dealerList.push({ id: e.id, name: e.name, district: wbDistrictName.get(p.districtId) ?? e.sheetDistrict, block: e.sheetBlock, volume: e.volume, districtName: wbDistrictName.get(p.districtId) ?? e.sheetDistrict });
for (const h of dealers?.toConfirm ?? [])
  for (const e of h.entities) dealerList.push({ id: e.id, name: e.name, district: wbDistrictName.get(h.districtId) ?? e.sheetDistrict, block: e.sheetBlock, volume: e.volume, districtName: wbDistrictName.get(h.districtId) ?? e.sheetDistrict });
const dealerById = new Map(dealerList.map((d) => [d.id, d]));
const dealersByKey = new Map<string, DealerRef[]>();
for (const d of dealerList) dealersByKey.set(firmKey(d.name), [...(dealersByKey.get(firmKey(d.name)) ?? []), d]);
const dealerPeriod = dealers?.meta.sheet.period ?? null;

// ------------------------------------------------------------- placement --
interface Row {
  entity: CustomerEntity;
  placeId: string;
  stateId: string;
  sheetState: string;
  rule: string;
  note: string | null;
}
const placed: Row[] = [];
let blankRows = 0;
const problems: string[] = [];
for (const r of rows) {
  if (r.row === 1) continue;
  if (Object.values(r.cells).every((v) => v.trim() === "")) {
    blankRows++;
    continue;
  }
  const need = ["serial", "erpId", "firm", "state", "district", "type"] as const;
  const missing = need.filter((k) => !cell(r, k));
  if (missing.length) {
    problems.push(`row ${r.row}: no ${missing.map((k) => config.sheet.columns[k]).join(", ")}`);
    continue;
  }
  const sheetState = cell(r, "state");
  const sheetDistrict = cell(r, "district");
  const key = `${sheetState.toUpperCase()}|${sheetDistrict.toUpperCase()}`;
  const rule = config.districts[key];
  const placeId = india.sheetKeys[key];
  if (!rule || !placeId || !placeById.has(placeId)) {
    problems.push(`row ${r.row}: "${sheetState} / ${sheetDistrict}" has no reviewed place rule in customers.config.ts`);
    continue;
  }
  placed.push({
    entity: {
      id: `CU-${r.row}`,
      sourceRow: r.row,
      erpId: cell(r, "erpId"),
      parentId: cell(r, "parentId"),
      firm: cell(r, "firm"),
      owner: cell(r, "owner"),
      phone: cell(r, "phone"),
      type: cell(r, "type"),
      sheetDistrict,
      sheetBlock: cell(r, "block"),
      team: { stateHead: optional(r, "stateHead"), rsmAsm: optional(r, "rsmAsm"), soAso: optional(r, "soAso"), meSe: optional(r, "meSe") },
      dealerSales: null,
      inNotes: false,
    },
    placeId,
    stateId: placeById.get(placeId)!.districtId,
    sheetState,
    rule: rule.kind,
    note: rule.note,
  });
}
if (problems.length) {
  console.error(`Nothing was written. ${problems.length} row(s) cannot be placed:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
const dataRows = rows.filter((r) => r.row !== 1).length - blankRows;
if (placed.length !== dataRows) throw new Error(`Placed ${placed.length} customers but the sheet has ${dataRows} filled rows.`);
if (new Set(placed.map((p) => p.entity.id)).size !== placed.length) throw new Error("Two customers share an ID.");

// ------------------------------------------------------------------ notes --
const noteCustomer = (p: Row): NoteCustomer => ({
  id: p.entity.id,
  firm: p.entity.firm,
  type: p.entity.type,
  state: stateName.get(p.stateId) ?? p.sheetState,
  district: placeById.get(p.placeId)!.name,
  placeId: p.placeId,
});
const noteDealer = (d: DealerRef): NoteDealer => ({ id: d.id, name: d.name, district: d.district, block: d.block, volume: d.volume });
const isWestBengal = (p: Row) => p.stateId === "IS-WB";
const notes: CustomerNote[] = [];

// 1. The same name (firm-name.ts): in both lists, or more than once in the customer list.
const byKey = new Map<string, Row[]>();
for (const p of placed) byKey.set(firmKey(p.entity.firm), [...(byKey.get(firmKey(p.entity.firm)) ?? []), p]);
for (const [key, group] of [...byKey].sort((a, b) => a[0].localeCompare(b[0]))) {
  const matched = dealersByKey.get(key) ?? [];
  if (matched.length === 0 && group.length < 2) continue;
  const sameDistrict = group.some((p) => isWestBengal(p) && matched.some((d) => d.districtName === placeById.get(p.placeId)!.name));
  notes.push({ kind: matched.length ? "both-lists" : "repeated", match: "same-name", sameDistrict, customers: group.map(noteCustomer), dealers: matched.map(noteDealer) });
  for (const p of group) {
    p.entity.inNotes = true;
    // The same name in the same district: show that dealer's sales on the customer (only when exactly one dealer fits).
    const here = isWestBengal(p) ? matched.filter((d) => d.districtName === placeById.get(p.placeId)!.name) : [];
    if (here.length === 1 && here[0].volume !== null && dealerPeriod) p.entity.dealerSales = { dealerName: here[0].name, volume: here[0].volume, period: dealerPeriod };
  }
}

// 2. Reviewed similar names (customer-notes.config.ts), grouped so one firm's pairs make one note.
const byErp = new Map<string, Row[]>();
for (const p of placed) byErp.set(p.entity.erpId, [...(byErp.get(p.entity.erpId) ?? []), p]);
const similarGroups = new Map<string, { customers: Set<string>; dealers: Set<string> }>();
for (const pair of SIMILAR_NAMES) {
  const rowsHere = byErp.get(pair.customerErp) ?? [];
  if (rowsHere.length !== 1 || rowsHere[0].entity.firm !== pair.customerFirm) throw new Error(`similarNames: ERP ${pair.customerErp} is not one row named "${pair.customerFirm}" any more. Review the pair.`);
  const dealer = dealerById.get(pair.dealerId);
  if (!dealer || dealer.name !== pair.dealerName) throw new Error(`similarNames: ${pair.dealerId} is not "${pair.dealerName}" any more. Review the pair.`);
  if (firmKey(pair.customerFirm) === firmKey(pair.dealerName)) throw new Error(`similarNames: "${pair.customerFirm}" and "${pair.dealerName}" are already the same name; remove the pair.`);
  const group = firmKey(pair.customerFirm);
  const entry = similarGroups.get(group) ?? { customers: new Set(), dealers: new Set() };
  entry.customers.add(rowsHere[0].entity.id);
  entry.dealers.add(pair.dealerId);
  similarGroups.set(group, entry);
}
const rowById = new Map(placed.map((p) => [p.entity.id, p]));
for (const entry of similarGroups.values()) {
  const group = [...entry.customers].map((id) => rowById.get(id)!).sort((a, b) => a.entity.sourceRow - b.entity.sourceRow);
  group.forEach((p) => (p.entity.inNotes = true));
  notes.push({ kind: "both-lists", match: "similar-name", sameDistrict: false, customers: group.map(noteCustomer), dealers: [...entry.dealers].sort().map((id) => noteDealer(dealerById.get(id)!)) });
}

// ----------------------------------------------------------------- output --
const groups = new Map<string, Row[]>();
for (const p of placed) groups.set(p.placeId, [...(groups.get(p.placeId) ?? []), p]);
const generatedAt = new Date().toISOString();
const built: BuiltCustomers = {
  meta: {
    schema: 1,
    lens: "customers",
    generatedAt,
    source: {
      kind: "built-in",
      from: `${config.sheet.file}, the customer list the app was built with`,
      at: generatedAt,
      fileName: config.sheet.file,
      verify: "Rebuild with `node scripts/globe/build-customers.mts`: it prints every customer placed by a rule and every NB note, and fails if any row cannot be placed.",
    },
    sheet: { fileName: config.sheet.file, sha256, rows: dataRows },
    counts: { total: placed.length, states: new Set(placed.map((p) => p.stateId)).size, districts: groups.size, notes: notes.length },
    builtAgainst: { indiaMap: india.meta.generatedAt, dealers: dealers?.meta.generatedAt ?? null, dealerPeriod },
  },
  placements: [...groups.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([placeId, group]) => {
      // A district reached through more than one sheet spelling keeps every rule's note.
      const noteList = [...new Set(group.map((g) => (g.note ? `${g.entity.sheetDistrict}: ${g.note}` : null)).filter((n): n is string => n !== null))];
      return {
        placeId,
        stateId: group[0].stateId,
        rule: [...new Set(group.map((g) => g.rule))].sort().join("+"),
        note: noteList.length ? noteList.join("; ") : null,
        customers: group.map((g) => g.entity).sort((a, b) => a.sourceRow - b.sourceRow),
      };
    }),
  notes,
};
const total = built.placements.reduce((n, p) => n + p.customers.length, 0);
if (total !== dataRows) throw new Error(`The output holds ${total} customers, the sheet ${dataRows}.`);

// ----------------------------------------------------------------- report --
const types = new Map<string, number>();
for (const p of placed) types.set(p.entity.type, (types.get(p.entity.type) ?? 0) + 1);
console.log(`Sheet: ${config.sheet.file} (sha256 ${sha256.slice(0, 12)}…), ${dataRows} customers, ${blankRows} blank rows after the list skipped.`);
console.log(`  Types: ${[...types].map(([t, n]) => `${t} ${n}`).join(", ")}.`);
if (unread.length) console.log(`  NOT READ: column(s) ${unread.map(([h, l]) => `${l} "${h}"`).join(", ")}.`);
console.log(`Placed on ${groups.size} districts in ${built.meta.counts.states} states:`);
for (const s of india.districts) {
  const mine = placed.filter((p) => p.stateId === s.id);
  if (mine.length) console.log(`  ${s.name.padEnd(16)} ${String(mine.length).padStart(4)}`);
}
const ruled = placed.filter((p) => p.rule !== "same" && p.rule !== "west-bengal");
console.log(`Placed by a reviewed rule (${ruled.length}):`);
for (const [k, g] of Object.entries(Object.groupBy(ruled, (p) => `${p.sheetState} / ${p.entity.sheetDistrict}`))) console.log(`  ${k} -> ${placeById.get(g![0].placeId)!.name} (${g!.length}): ${g![0].note}`);
const ercount = new Map<string, number>();
for (const p of placed) ercount.set(p.entity.erpId, (ercount.get(p.entity.erpId) ?? 0) + 1);
const repeatedErp = [...ercount].filter(([, n]) => n > 1);
console.log(`ERP IDs: ${ercount.size} distinct${repeatedErp.length ? `; listed more than once (all kept): ${repeatedErp.map(([e, n]) => `${e} ×${n}`).join(", ")}` : ", none repeated"}.`);
console.log(`NB notes (${notes.length}), nothing removed:`);
for (const n of notes) {
  const c = n.customers.map((x) => `${x.firm} [${x.state}/${x.district}]`).join(" + ");
  const d = n.dealers.map((x) => `${x.name} [${x.district}/${x.block}]`).join(" + ");
  console.log(`  ${n.kind === "repeated" ? "twice in the customer list" : n.match === "same-name" ? "same name" : "similar name"}${n.sameDistrict ? ", same district" : ""}: ${c}${d ? ` <-> ${d}` : ""}`);
}
const withSales = placed.filter((p) => p.entity.dealerSales);
console.log(`Dealer-list sales shown on: ${withSales.map((p) => `${p.entity.firm} (${p.entity.dealerSales!.period} ${p.entity.dealerSales!.volume})`).join(", ") || "none"}.`);

if (!CHECK_ONLY) {
  await writeFile(path.join(GENERATED, "customer-list.json"), JSON.stringify(built));
  console.log("wrote data/generated/customer-list.json");
}
