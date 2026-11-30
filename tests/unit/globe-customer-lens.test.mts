import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { handleLookupRequest } from "../../src/features/globe/block-rows-route.server.ts";
import { verifyGlobeLayer } from "../../src/features/globe/layer-integrity.ts";
import { INDIA_LAYER, WEST_BENGAL_LAYER } from "../../src/features/globe/layer-identity.ts";
import { mergeLayer } from "../../src/features/globe/layer-merge.ts";
import { bandOf, customerPaint, DISTRICT_BANDS, STATE_BANDS } from "../../src/features/globe/lenses/customer-paint.ts";
import { CUSTOMER_SCOPE_PATTERN, parseCustomerPayload } from "../../src/features/globe/lenses/customer-payload.ts";
import type { BuiltCustomers } from "../../src/features/globe/lenses/customer-server-types.ts";
import type { CustomerEntity } from "../../src/features/globe/lenses/customer-types.ts";
import { lookupCustomers, projectCustomers } from "../../src/features/globe/lenses/customers-projection.server.ts";
import { firmKey } from "../../src/features/globe/lenses/firm-name.ts";
import { parseLensId } from "../../src/features/globe/lenses/registry.ts";
import type { BuiltNetwork } from "../../src/features/globe/lenses/network-server-types.ts";
import type { GlobeManifest } from "../../src/features/globe/types.ts";
import { readFirstSheet } from "../../scripts/lib/xlsx.ts";

/**
 * The customer lens (CUSTOMER LIST.xlsx, dealers and distributors across India) on its own map of India. The guardrails
 * agreed with the sheet's owner (2026-11-30): nothing removed, merged or de-duplicated; every row is one customer; names
 * that repeat are written to one NB list, never acted on. Synthetic names and places for the rules; the real build is
 * checked by counting only, so a failure never prints a real firm, person or phone number.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

// ---- synthetic data: not real geography, not real businesses or people -------------------------------------------
const geometry = { bbox: [80.1, 20.2, 80.9, 20.9] as const, anchor: [80.5, 20.5] as const, vertices: 12 };

function indiaMap(): GlobeManifest {
  const district = (id: string, stateId: string) => ({
    id, name: `Synthetic district ${id}`, lgdCode: 1, districtId: stateId, state: "represented" as const, reason: "r", contested: false, staff: 0, fieldStaff: 0,
    roleCounts: { ASM: 0, PRIMARY: 0, SECONDARY: 0, DSO: 0 }, vacancies: 0, rowIds: [], geometry, noGeometryReason: null,
  });
  const state = (id: string) => ({ id, name: `Synthetic state ${id}`, lgdCode: 0, state: "represented" as const, reason: "r", blockCount: 2, staff: 0, vacancies: 0, representedBlockCount: 2, drawnBlockCount: 2, geometry, noGeometryReason: null });
  return {
    meta: { schema: 2, generatedAt: "2026-01-01T00:00:00Z", inputs: {}, crs: "c", layerSource: "s", licence: "l", attribution: "a", snapshots: [], status: "Provisional", colourRule: {},
      counts: { districts: 2, districtsDrawn: 2, districtsRepresented: 2, blocks: 3, blocksDrawn: 3, blocksRepresented: 3, blocksRepresentedAndDrawn: 3, blocksNoRepresentativeConfirmed: 0, blocksUnresolved: 0, blocksContested: 0, shapesRejected: 0, parentFailures: 0, duplicateShapes: 0 } },
    state: { id: "IN", name: "India", bbox: [80, 20, 81, 21], centre: [80.5, 20.5], basis: "b" },
    districts: [state("IS-AA"), state("IS-BB")],
    blocks: [district("ID-1", "IS-AA"), district("ID-2", "IS-AA"), district("ID-3", "IS-BB")],
    rejected: [],
  };
}

const customer = (row: number, firm: string, type = "Dealer", extra: Partial<CustomerEntity> = {}): CustomerEntity => ({
  id: `CU-${row}`, sourceRow: row, erpId: String(9000 + row), parentId: "9000", firm, owner: `Owner ${row}`, phone: `0000${row}`, type,
  sheetDistrict: "Synthetic", sheetBlock: `Town ${row}`, team: { stateHead: "Head A", rsmAsm: null, soAso: null, meSe: null }, dealerSales: null, inNotes: false, ...extra,
});

function built(): BuiltCustomers {
  return {
    meta: {
      schema: 1, lens: "customers", generatedAt: "2026-02-02T00:00:00Z",
      source: { kind: "built-in", from: "f", at: "2026-02-02T00:00:00Z", fileName: "list.xlsx", verify: "v" },
      sheet: { fileName: "list.xlsx", sha256: "0".repeat(64), rows: 5 },
      counts: { total: 5, states: 2, districts: 3, notes: 1 },
      builtAgainst: { indiaMap: "2026-01-01T00:00:00Z", dealers: null, dealerPeriod: "Apr–Nov" },
    },
    placements: [
      // The same firm twice in one district: two customers, never merged.
      { placeId: "ID-1", stateId: "IS-AA", rule: "same", note: null, customers: [customer(2, "Quillfeather Traders", "Dealer", { inNotes: true }), customer(3, "Quillfeather Traders", "Dealer", { inNotes: true })] },
      { placeId: "ID-2", stateId: "IS-AA", rule: "spelling", note: "n", customers: [customer(4, "Dovetail Iron Mart", "Distributor")] },
      { placeId: "ID-3", stateId: "IS-BB", rule: "same", note: null, customers: [customer(5, "Fennimore Builders"), customer(6, "Wrenfield Steel", "Dealer", { dealerSales: { dealerName: "Wrenfield Steel", volume: 12.5, period: "Apr–Nov" } })] },
    ],
    notes: [
      {
        kind: "repeated", match: "same-name", sameDistrict: false,
        customers: [2, 3].map((r) => ({ id: `CU-${r}`, firm: "Quillfeather Traders", type: "Dealer", state: "Synthetic state IS-AA", district: "Synthetic district ID-1", placeId: "ID-1" })),
        dealers: [],
      },
    ],
  };
}

describe("customer lens: when two firm names count as the same name (for the NB box only)", () => {
  it("ignores case, punctuation, M/S, Co, Pvt Ltd and the usual spellings of business words", () => {
    for (const [a, b] of [
      ["Quillfeather Enterprises", "QUILLFEATHER ENTERPRISE"],
      ["Dovetail Traders", "Dovetail Trading Co."],
      ["Fennimore Iron Stores", "FENNIMORE IRON STORE"],
      ["M/S Wrenfield Hardware", "Wrenfield HW"],
      ["Shree Halloway Traders", "Sri Halloway Trading Company"],
      ["Laxmi Halloway Enetrprises", "Laxmi Halloway Enterprise"],
    ])
      assert.equal(firmKey(a), firmKey(b), `${a} = ${b}`);
  });

  it("does not stretch to names that only look alike: those need a reviewed pair", () => {
    for (const [a, b] of [
      ["Raj Traders", "Taj Trading"],
      ["Quill Steel", "Hindquill Steel"],
      ["Sri Dovetail Enterprises", "Sree Dovetail Enterprise-Northtown"],
      ["Wren Enterprises", "Maa Wren Enterprise"],
    ])
      assert.notEqual(firmKey(a), firmKey(b), `${a} ≠ ${b}`);
  });
});

describe("customer lens: the page's manifest (counts only)", () => {
  const manifest = projectCustomers(built(), indiaMap());
  const text = JSON.stringify(manifest);

  it("holds no firm, owner, phone, ERP ID or sales-team name", () => {
    for (const leak of ["Quillfeather", "Dovetail", "Fennimore", "Wrenfield", "Owner ", "00002", "9002", "Head A", "Town 2"]) assert.ok(!text.includes(leak), leak);
  });

  it("counts every row once, repeats included, per district, per state and per type", () => {
    assert.equal(manifest.meta.counts.total, 5);
    assert.equal(manifest.places.find((p) => p.id === "ID-1")!.count, 2, "the same firm twice is two customers");
    assert.deepEqual(manifest.states.find((s) => s.id === "IS-AA")!.types, { Dealer: 2, Distributor: 1 });
    assert.deepEqual(manifest.meta.types, { Dealer: 4, Distributor: 1 });
    assert.equal(manifest.states.reduce((n, s) => n + s.count, 0), manifest.places.reduce((n, p) => n + p.count, 0));
  });

  it("refuses a build made against another India map rather than show it with customers missing", () => {
    const stale = built();
    stale.placements[2].placeId = "ID-999";
    assert.throws(() => projectCustomers(stale, indiaMap()), /another India map/);
    const moved = built();
    moved.placements[2].stateId = "IS-AA";
    assert.throws(() => projectCustomers(moved, indiaMap()), /another India map/);
  });
});

describe("customer lens: names on demand, checked against the counts", () => {
  const manifest = projectCustomers(built(), indiaMap());
  const answer = (id: string) => ({ districtId: id, data: structuredClone(lookupCustomers(built(), indiaMap(), id)) as unknown as Record<string, unknown> & { places: Array<{ customers: unknown[] }> } });

  it("a state's lookup holds every customer of every one of its districts, copied field by field", () => {
    const data = lookupCustomers(built(), indiaMap(), "IS-AA");
    assert.ok(data && data.scope === "state");
    assert.equal(data.places.reduce((n, p) => n + p.customers.length, 0), 3);
    assert.deepEqual(data.places[0].customers[0], customer(2, "Quillfeather Traders", "Dealer", { inNotes: true }));
    assert.equal(lookupCustomers(built(), indiaMap(), "IS-ZZ"), null);
    assert.equal(lookupCustomers(built(), indiaMap(), "ID-1"), null, "a district is not a lookup scope");
  });

  it("the India lookup is the NB notes and nothing else", () => {
    const data = lookupCustomers(built(), indiaMap(), "IN");
    assert.ok(data && data.scope === "india");
    assert.equal(data.notes.length, 1);
    assert.equal(data.dealerPeriod, "Apr–Nov");
  });

  it("the browser accepts exactly the expected answer and refuses anything else", () => {
    assert.ok(parseCustomerPayload(answer("IS-AA"), "IS-AA", manifest));
    assert.ok(parseCustomerPayload(answer("IS-BB"), "IS-BB", manifest));
    assert.ok(parseCustomerPayload(answer("IN"), "IN", manifest));
    assert.equal(parseCustomerPayload(answer("IS-AA"), "IS-BB", manifest), null, "another state's answer");
    const missing = answer("IS-AA");
    missing.data.places[0].customers.pop();
    assert.equal(parseCustomerPayload(missing, "IS-AA", manifest), null, "a customer missing");
    const extra = answer("IS-AA");
    extra.data.places[0].customers.push(customer(99, "Extra Synthetic"));
    assert.equal(parseCustomerPayload(extra, "IS-AA", manifest), null, "a customer too many");
    const dropped = answer("IS-AA");
    dropped.data.places.pop();
    assert.equal(parseCustomerPayload(dropped, "IS-AA", manifest), null, "a whole district missing");
    const key = answer("IS-BB");
    (key.data.places[0].customers[0] as Record<string, unknown>).address = "x";
    assert.equal(parseCustomerPayload(key, "IS-BB", manifest), null, "an unexpected field");
    const twice = answer("IS-BB");
    twice.data.places[0].customers[1] = twice.data.places[0].customers[0];
    assert.equal(parseCustomerPayload(twice, "IS-BB", manifest), null, "one customer twice in the answer");
    const notes = answer("IN") as unknown as { districtId: string; data: { notes: unknown[] } };
    notes.data.notes.push(notes.data.notes[0]);
    assert.equal(parseCustomerPayload(notes, "IN", manifest), null, "more notes than the page was told");
  });

  it("the route accepts a state ID or India only, through the shared hardened handler", async () => {
    assert.ok(CUSTOMER_SCOPE_PATTERN.test("IS-BR") && CUSTOMER_SCOPE_PATTERN.test("IN"));
    for (const bad of ["ID-212", "GD-1", "WB", "is-br", "IS-B", "IS-BR ", "../x"]) assert.ok(!CUSTOMER_SCOPE_PATTERN.test(bad), bad);
    const request = (body: string) => new Request("http://127.0.0.1:3000/api/globe/customers", { method: "POST", headers: { "content-type": "application/json", host: "127.0.0.1:3000" }, body });
    const options = { key: "districtId", pattern: CUSTOMER_SCOPE_PATTERN, field: "data", available: true, lookup: (id: string) => lookupCustomers(built(), indiaMap(), id) };
    const ok = await handleLookupRequest(request('{"districtId":"IS-AA"}'), options);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("cache-control"), "private, no-store");
    assert.equal((await handleLookupRequest(request('{"districtId":"ID-1"}'), options)).status, 400);
    assert.equal((await handleLookupRequest(request('{"districtId":"IS-ZZ"}'), options)).status, 404);
  });
});

describe("customer lens: map colours and the lens in the address", () => {
  it("darker means more customers, for districts and for states", () => {
    assert.equal(bandOf(DISTRICT_BANDS, 1).key, "one");
    assert.equal(bandOf(DISTRICT_BANDS, 15).key, "many");
    assert.equal(bandOf(STATE_BANDS, 219).key, "many");
    const paint = customerPaint(projectCustomers(built(), indiaMap()));
    assert.equal(paint.get("block:ID-1")!.fill, DISTRICT_BANDS[1].colour, "two customers");
    assert.equal(paint.get("district:IS-AA")!.fill, STATE_BANDS[0].colour, "three customers");
  });

  it("?lens=customers opens the customer lens", () => {
    assert.equal(parseLensId("customers"), "customers");
  });
});

// ---- the real build -----------------------------------------------------------------------------------------------
const GENERATED = join(ROOT, "data", "generated");
const SHEET = join(ROOT, "data-source", "CUSTOMER LIST.xlsx");
const files = { built: join(GENERATED, "customer-list.json"), map: join(GENERATED, "india-overlay.json"), layer: join(GENERATED, "india-boundaries.json"), dealers: join(GENERATED, "dealers.json") };
const ready = Object.values(files).every(existsSync) && existsSync(SHEET);

describe("customer lens: the real build", { skip: ready ? false : "run the India map and customer builds first (see docs/globe-prototype.md)" }, () => {
  const real = ready ? (JSON.parse(readFileSync(files.built, "utf8")) as BuiltCustomers) : null;
  const mapFile = ready ? (JSON.parse(readFileSync(files.map, "utf8")) as GlobeManifest & { sheetKeys: Record<string, string> }) : null;
  const sheetRows = ready ? readFirstSheet(readFileSync(SHEET)).filter((r) => r.row !== 1 && Object.values(r.cells).some((v) => v.trim() !== "")) : [];
  const all = real ? real.placements.flatMap((p) => p.customers) : [];

  it("is built from the sheet as it is now (SHA-256)", () => {
    assert.equal(real!.meta.sheet.sha256, createHash("sha256").update(readFileSync(SHEET)).digest("hex"));
  });

  it("has every filled row of the sheet exactly once: nothing removed, nothing merged, nothing added", () => {
    assert.equal(all.length, sheetRows.length, `${all.length} customers for ${sheetRows.length} filled rows`);
    assert.equal(real!.meta.counts.total, sheetRows.length);
    assert.equal(real!.meta.sheet.rows, sheetRows.length);
    assert.equal(new Set(all.map((c) => c.id)).size, all.length, "no row is placed twice");
    assert.deepEqual(all.map((c) => c.sourceRow).sort((a, b) => a - b), sheetRows.map((r) => r.row).sort((a, b) => a - b), "the same rows");
  });

  it("keeps every repeated firm name as its own row, and every ERP ID as many times as the sheet has it", () => {
    const sheetErp = new Map<string, number>();
    const header = readFirstSheet(readFileSync(SHEET)).find((r) => r.row === 1)!;
    const col = (name: string) => Object.entries(header.cells).find(([, v]) => v.trim().toUpperCase() === name)![0];
    const [erp, firm] = [col("CUSTOMER ERP ID"), col("FIRM NAME")];
    for (const r of sheetRows) sheetErp.set(r.cells[erp].trim(), (sheetErp.get(r.cells[erp].trim()) ?? 0) + 1);
    const builtErp = new Map<string, number>();
    for (const c of all) builtErp.set(c.erpId, (builtErp.get(c.erpId) ?? 0) + 1);
    assert.deepEqual([...builtErp].sort(), [...sheetErp].sort(), "ERP IDs, with their counts");
    const sheetFirms = new Set(sheetRows.map((r) => r.cells[firm].trim()));
    assert.ok(sheetFirms.size < sheetRows.length, "the sheet repeats some firm names (control)");
    assert.equal(new Set(all.map((c) => c.firm)).size, sheetFirms.size, "the same distinct firm names");
  });

  it("puts each row in the state its State cell names, with the same counts per state as the sheet", () => {
    const header = readFirstSheet(readFileSync(SHEET)).find((r) => r.row === 1)!;
    const stateCol = Object.entries(header.cells).find(([, v]) => v.trim().toUpperCase() === "CUSTOMER STATE")![0];
    const sheetCount = new Map<string, number>();
    for (const r of sheetRows) sheetCount.set(r.cells[stateCol].trim().toLowerCase(), (sheetCount.get(r.cells[stateCol].trim().toLowerCase()) ?? 0) + 1);
    const stateName = new Map(mapFile!.districts.map((d) => [d.id, d.name.toLowerCase()]));
    const builtCount = new Map<string, number>();
    for (const p of real!.placements) builtCount.set(stateName.get(p.stateId)!, (builtCount.get(stateName.get(p.stateId)!) ?? 0) + p.customers.length);
    assert.deepEqual([...builtCount].sort(), [...sheetCount].sort());
  });

  it("places every customer on a district of the India map, inside its own state", () => {
    const stateOf = new Map(mapFile!.blocks.map((b) => [b.id, b.districtId]));
    const bad = real!.placements.filter((p) => stateOf.get(p.placeId) !== p.stateId);
    assert.equal(bad.length, 0, `${bad.length} placements are off the map`);
  });

  it("writes NB notes only about rows that exist, and flags exactly those rows", () => {
    const ids = new Set(all.map((c) => c.id));
    const noted = new Set(real!.notes.flatMap((n) => n.customers.map((c) => c.id)));
    assert.ok(real!.notes.length > 0);
    assert.equal(real!.notes.length, real!.meta.counts.notes);
    assert.ok([...noted].every((id) => ids.has(id)), "every note names real rows");
    assert.deepEqual(all.filter((c) => c.inNotes).map((c) => c.id).sort(), [...noted].sort());
    const dealers = JSON.parse(readFileSync(files.dealers, "utf8")) as BuiltNetwork;
    const dealerIds = new Set([...dealers.placements.flatMap((p) => p.entities), ...dealers.toConfirm.flatMap((h) => h.entities)].map((e) => e.id));
    assert.ok(real!.notes.every((n) => n.dealers.every((d) => dealerIds.has(d.id))), "every dealer in a note is a real dealer row");
    for (const n of real!.notes.filter((x) => x.match === "same-name")) {
      const keys = new Set([...n.customers.map((c) => firmKey(c.firm)), ...n.dealers.map((d) => firmKey(d.name))]);
      assert.equal(keys.size, 1, "a same-name note holds one name only");
    }
  });

  it("shows dealer-list sales only on a customer with the same name in the same district", () => {
    const withSales = all.filter((c) => c.dealerSales);
    for (const c of withSales) {
      const note = real!.notes.find((n) => n.sameDistrict && n.customers.some((x) => x.id === c.id));
      assert.ok(note, "a same-district note backs every sales figure");
    }
  });

  it("the page's manifest built from it holds no firm, owner, phone or sales-team name, by count", () => {
    const map: GlobeManifest = { ...mapFile! };
    delete (map as { sheetKeys?: unknown }).sheetKeys;
    const text = JSON.stringify(projectCustomers(real!, map)).toLowerCase();
    const names = new Set(all.flatMap((c) => [c.firm, c.owner, c.team.stateHead ?? "", c.team.rsmAsm ?? "", c.team.soAso ?? "", c.team.meSe ?? ""]).filter((n) => n.length >= 6).map((n) => n.toLowerCase()));
    const phones = new Set(all.map((c) => c.phone).filter((p) => p.length >= 6));
    assert.ok(names.size > 100 && phones.size > 100, `${names.size} names and ${phones.size} phones checked`);
    assert.equal([...names].filter((n) => text.includes(n)).length, 0, "names in the manifest");
    assert.equal([...phones].filter((p) => text.includes(p)).length, 0, "phones in the manifest");
  });

  it("the India outline file passes the server check and the browser join with its own identity, and never as West Bengal's", () => {
    const bytes = readFileSync(files.layer);
    const map: GlobeManifest = { ...mapFile! };
    assert.equal(verifyGlobeLayer(bytes, map, INDIA_LAYER).ok, true);
    assert.equal(verifyGlobeLayer(bytes, map, WEST_BENGAL_LAYER).ok, false);
    const merged = mergeLayer(map, JSON.parse(bytes.toString("utf8")), INDIA_LAYER);
    assert.ok(merged.ok, merged.ok ? "" : merged.reason);
    if (merged.ok) {
      assert.equal(merged.refused.length, 0, `${merged.refused.length} outlines refused`);
      assert.equal(merged.overlay.meta.counts.blocksDrawn, map.blocks.length, "every district with customers is drawn");
    }
    assert.equal(mergeLayer(map, JSON.parse(bytes.toString("utf8"))).ok, false, "the West Bengal identity refuses it");
  });

  it("leaves the West Bengal dealer lens as it was: every dealer row still there", () => {
    const dealers = JSON.parse(readFileSync(files.dealers, "utf8")) as BuiltNetwork;
    const counted = dealers.placements.reduce((n, p) => n + p.entities.length, 0) + dealers.toConfirm.reduce((n, h) => n + h.entities.length, 0);
    assert.equal(counted, dealers.meta.sheet.rows);
  });
});
