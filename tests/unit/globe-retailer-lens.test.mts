import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { monthOfExcelDate, ruleKey } from "../../src/features/globe/lenses/network-config.ts";
import { parseNetworkPayload } from "../../src/features/globe/lenses/network-payload.ts";
import { projectNetwork } from "../../src/features/globe/lenses/network-projection.server.ts";
import type { BuiltNetwork } from "../../src/features/globe/lenses/network-server-types.ts";
import { DEALER_LENS, LENSES, parseLensId, RETAILER_LENS } from "../../src/features/globe/lenses/registry.ts";
import { RETAILERS_CONFIG } from "../../src/features/globe/lenses/retailers.config.ts";
import type { GlobeManifest } from "../../src/features/globe/types.ts";

/**
 * The retailer lens: the West Bengal retailer lifting sheet, placed on the same places as the sales team and the dealers.
 * Each retailer shows the tonnes it lifted per month and the dealer it buys from. No phone number or owner's name is
 * ever read. The real build is checked by counting only, so a failure never prints a real retailer.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

describe("retailer lens: the rules", () => {
  it("is its own lens, after the dealers, with no sales-person views and the dealer shown per retailer", () => {
    assert.deepEqual(LENSES.map((l) => l.id), ["sales", "dealers", "retailers", "customers"]);
    assert.equal(parseLensId("retailers"), "retailers");
    assert.equal(RETAILER_LENS.teamLinked, false);
    assert.equal(RETAILER_LENS.parentLabel, "Dealer");
    assert.equal(RETAILER_LENS.volumeWord, "lifting");
    assert.equal(DEALER_LENS.teamLinked, true);
    assert.equal(DEALER_LENS.volumeWord, "sales");
  });

  it("reads the MASTER COPY sheet, never the phone column, and checks every row's months against APR-NOV", () => {
    const sheet = RETAILERS_CONFIG.sheet;
    assert.equal(sheet.sheetName, "MASTER COPY");
    assert.equal(sheet.totalHeader, "APR-NOV");
    assert.deepEqual(sheet.notRead, ["PHONE NO"]);
    assert.ok(!Object.values(sheet.columns).some((h) => /PHONE|PROPRIETOR/i.test(h ?? "")), "no phone or owner column is read");
  });

  it("Excel date headers are read as their month; anything else is not a month", () => {
    assert.deepEqual(monthOfExcelDate("46113"), { month: 3, year: 2026 }); // Apr-26
    assert.deepEqual(monthOfExcelDate("46327"), { month: 10, year: 2026 }); // Nov-26
    assert.equal(monthOfExcelDate("APR-NOV"), null);
    assert.equal(monthOfExcelDate("9000000001"), null); // a phone number is not a date
    assert.equal(monthOfExcelDate("12"), null);
  });

  it("a row changes district only through a rule that says so, and each such rule names its evidence", () => {
    for (const [key, alias] of Object.entries(RETAILERS_CONFIG.places.aliases)) {
      const home = RETAILERS_CONFIG.places.districts[key.split("|")[0]];
      assert.ok(home, `${key}: the sheet district is known`);
      if (alias.kind === "moved") assert.notEqual(alias.district, home, `${key}: a moved rule moves the row`);
      else assert.ok(alias.district === undefined || alias.district === home, `${key}: only a moved rule may name another district`);
      assert.ok(alias.note.length > 10, `${key}: says why`);
    }
    for (const [key, reason] of Object.entries(RETAILERS_CONFIG.places.toConfirm)) assert.ok(reason.length > 10, `${key}: says what is unclear`);
    assert.equal(ruleKey(" NADIA ", "BANGAON  "), "NADIA|BANGAON");
  });

  it("the browser accepts a retailer's dealer and refuses anything that is not plain text", () => {
    const manifest = { lens: "retailers", meta: { months: ["Apr"] }, places: [{ id: "GB-1", count: 1, volume: 2, monthly: [2] }], towns: [], districts: [{ id: "GD-1", count: 1, volume: 2, monthly: [2], places: 1, covered: 1, toConfirm: 0 }] };
    const entity = { id: "RE-5", name: "Synthetic Hardware", type: "Retailer", volume: 2, monthly: [2], employee: null, parent: "Synthetic Iron Stores", sheetBlock: "X" };
    const body = (e: unknown) => ({ districtId: "GD-1", data: { scope: "district", districtId: "GD-1", places: [{ placeId: "GB-1", entities: [e] }], toConfirm: [], people: [] } });
    assert.ok(parseNetworkPayload(body(entity), "GD-1", manifest as never, "WB"));
    assert.ok(parseNetworkPayload(body({ ...entity, parent: null }), "GD-1", manifest as never, "WB"));
    assert.equal(parseNetworkPayload(body({ ...entity, parent: 7 }), "GD-1", manifest as never, "WB"), null);
    assert.equal(parseNetworkPayload(body({ ...entity, parent: "" }), "GD-1", manifest as never, "WB"), null);
    const withoutParent: Record<string, unknown> = { ...entity };
    delete withoutParent.parent;
    assert.equal(parseNetworkPayload(body(withoutParent), "GD-1", manifest as never, "WB"), null);
  });

  it("has its own route and client, like the dealers, and the page passes both lenses", () => {
    assert.match(read("src/app/api/globe/retailers/route.ts"), /getNetworkLookup\("retailers", id\)/);
    assert.match(read("src/features/globe/lenses/retailers-client.ts"), /const RETAILERS_URL = "\/api\/globe\/retailers";/);
    assert.match(read("src/app/globe/page.tsx"), /getNetworkManifest\("retailers", manifest\)/);
    assert.match(read("src/features/globe/sources.server.ts"), /file: "retailers\.json"/);
  });
});

// ---- the real build ---------------------------------------------------------------------------------------------
const FILE = join(ROOT, "data", "generated", "retailers.json");
const OVERLAY_FILE = join(ROOT, "data", "generated", "globe-overlay.json");
const ready = existsSync(FILE) && existsSync(OVERLAY_FILE);

describe("retailer lens: the real build", { skip: ready ? false : "run node scripts/globe/build-network.mts retailers first" }, () => {
  const real = ready ? (JSON.parse(readFileSync(FILE, "utf8")) as BuiltNetwork) : null;
  const overlay = ready ? JSON.parse(readFileSync(OVERLAY_FILE, "utf8")) : null;
  const all = real ? [...real.placements.flatMap((p) => p.entities), ...real.toConfirm.flatMap((h) => h.entities)] : [];

  it("accounts for every sheet row exactly once", () => {
    assert.equal(real!.meta.lens, "retailers");
    assert.equal(all.length, real!.meta.sheet.rows);
    assert.equal(real!.meta.counts.total, real!.meta.sheet.rows);
    assert.equal(new Set(all.map((e) => e.id)).size, all.length, "no row is placed twice");
  });

  it("holds no phone number and every row names its dealer", () => {
    const text = readFileSync(FILE, "utf8");
    assert.equal((text.match(/\b[6-9]\d{9}\b/g) ?? []).length, 0, "no 10-digit mobile number");
    assert.equal(all.filter((e) => !e.parent).length, 0);
    assert.ok(all.every((e) => !("phone" in e) && !("proprietor" in e)));
  });

  it("each row's months add up to its total, over eight months Apr–Nov 2026", () => {
    assert.deepEqual(real!.meta.sheet.months, ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov"]);
    assert.equal(real!.meta.sheet.period, "Apr–Nov 2026");
    const off = all.filter((e) => !e.monthly || e.monthly.length !== 8 || Math.abs(e.monthly.reduce((a, b) => a + b, 0) - (e.volume ?? 0)) > 0.01);
    assert.equal(off.length, 0, `${off.length} rows whose months do not add up`);
  });

  it("every placement is a place of the sales map in its own district, or one of the lens's towns", () => {
    const district = new Map(overlay.blocks.map((b: { id: string; districtId: string }) => [b.id, b.districtId]));
    const towns = new Set(real!.towns.map((t) => t.id));
    const bad = real!.placements.filter((p) => !(towns.has(p.placeId) || district.get(p.placeId) === p.districtId));
    assert.equal(bad.length, 0, `${bad.length} placements are off the map`);
  });

  it("the page's manifest built from it holds no retailer or dealer name, by count", () => {
    const manifest = projectNetwork(real!, { ...overlay, blocks: overlay.blocks.map((b: Record<string, unknown>) => ({ ...b, rowIds: [] })) } as GlobeManifest, new Map(), "Retailer");
    const text = JSON.stringify(manifest).toLowerCase();
    const names = new Set(all.flatMap((e) => [e.name, e.parent ?? ""]).filter((n) => n.length >= 8).map((n) => n.toLowerCase()));
    const leaked = [...names].filter((n) => text.includes(n)).length;
    assert.ok(names.size > 500, `${names.size} names checked`);
    assert.equal(leaked, 0, `${leaked} names reached the manifest`);
  });
});
