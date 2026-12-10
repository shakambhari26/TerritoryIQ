import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { handleLookupRequest } from "../../src/features/globe/block-rows-route.server.ts";
import { COUNT_BANDS, COVERAGE_BANDS, countBand, coverageBand, networkPaint, withTowns } from "../../src/features/globe/lenses/network-paint.ts";
import { monthLabel, monthOfHeader } from "../../src/features/globe/lenses/network-config.ts";
import { lookupForMonth, networkForMonth, payloadForMonth, validMonth } from "../../src/features/globe/lenses/network-month.ts";
import { NETWORK_SCOPE_PATTERN, parseNetworkPayload } from "../../src/features/globe/lenses/network-payload.ts";
import { lookupNetwork, projectNetwork, type TeamIndex } from "../../src/features/globe/lenses/network-projection.server.ts";
import type { BuiltEntity, BuiltNetwork } from "../../src/features/globe/lenses/network-server-types.ts";
import { parseLensId } from "../../src/features/globe/lenses/registry.ts";
import type { GlobeManifest } from "../../src/features/globe/types.ts";

/**
 * The dealer lens: placed on the sales lens's places, counts on the page, names on demand. Synthetic names and places
 * for the rules; the real build is checked by counting only, so a failure never prints a real dealer or person.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

// ---- synthetic data: not real geography, not real businesses or people -------------------------------------------
const DEALERS = ["Quillfeather Hardware", "Dovetail Iron Mart", "Fennimore Builders", "Wrenfield Traders", "Halloway Steel"];
const PEOPLE = ["Zelda Quill", "Orrin Dove", "Tobias Wren"];
const geometry = { bbox: [88.1, 22.2, 88.9, 22.9] as const, anchor: [88.5, 22.5] as const, vertices: 12 };

function places(): GlobeManifest {
  const block = (id: string, districtId: string, staff: number) => ({
    id, name: `Place ${id}`, lgdCode: 0, districtId, state: "represented" as const, reason: "r", contested: false, staff, fieldStaff: staff,
    roleCounts: { ASM: 0, PRIMARY: staff, SECONDARY: 0, DSO: 0 }, vacancies: 0, rowIds: [], geometry, noGeometryReason: null,
  });
  const district = (id: string) => ({ id, name: `District ${id}`, lgdCode: 0, state: "represented" as const, reason: "r", blockCount: 2, staff: 2, vacancies: 0, representedBlockCount: 2, drawnBlockCount: 2, geometry, noGeometryReason: null });
  return {
    meta: { schema: 2, generatedAt: "2026-01-01T00:00:00Z", inputs: {}, crs: "c", layerSource: "s", licence: "l", attribution: "a", snapshots: [], status: "Provisional", colourRule: {},
      counts: { districts: 2, districtsDrawn: 2, districtsRepresented: 2, blocks: 4, blocksDrawn: 4, blocksRepresented: 4, blocksRepresentedAndDrawn: 4, blocksNoRepresentativeConfirmed: 0, blocksUnresolved: 0, blocksContested: 0, shapesRejected: 0, parentFailures: 0, duplicateShapes: 0 } },
    state: { id: "WB", name: "State", bbox: [88, 22, 89, 23], centre: [88.5, 22.5], basis: "b" },
    districts: [district("GD-1"), district("GD-2")],
    blocks: [block("GB-1", "GD-1", 3), block("GB-2", "GD-1", 2), block("GB-3", "GD-2", 0), block("GB-4", "GD-2", 4)],
    rejected: [],
  };
}

// Two month columns (Sep, Oct): every synthetic dealer sold 1 in October and the rest in September.
const entity = (row: number, name: string, employee: string | null, volume: number): BuiltEntity => ({
  id: `DL-${row}`, sourceRow: row, name, status: "ACTIVE", fy: "2026-27", volume, monthly: [volume - 1, 1], employee, sheetDistrict: "D", sheetBlock: `Sheet label ${row}`,
});

function built(): BuiltNetwork {
  return {
    meta: {
      schema: 2, lens: "dealers", generatedAt: "2026-02-02T00:00:00Z",
      source: { kind: "built-in", from: "f", at: "2026-02-02T00:00:00Z", fileName: "sheet.xlsx", verify: "v" },
      sheet: { fileName: "sheet.xlsx", sha256: "0".repeat(64), rows: 6, period: "Sep–Oct", months: ["Sep", "Oct"], fy: ["2026-27"], statuses: { ACTIVE: 6 } },
      counts: { total: 6, onPlaces: 4, inTowns: 1, toConfirm: 1 },
      placesBuiltAgainst: { generatedAt: "2026-01-01T00:00:00Z", places: 4 },
    },
    towns: [{ id: "GT-1", name: "Synthetic town", districtId: "GD-2", note: "municipal town" }],
    placements: [
      { placeId: "GB-1", districtId: "GD-1", rule: "automatic", note: null, entities: [entity(2, DEALERS[0], PEOPLE[0], 10.5), entity(3, DEALERS[1], PEOPLE[1], 4)] },
      { placeId: "GB-4", districtId: "GD-2", rule: "spelling", note: "n", entities: [entity(4, DEALERS[2], PEOPLE[2], 20)] },
      { placeId: "GT-1", districtId: "GD-2", rule: "town", note: "n", entities: [entity(5, DEALERS[3], PEOPLE[0], 1)] },
      // A place the map no longer has: never dropped, held in its district.
      { placeId: "GB-999", districtId: "GD-1", rule: "automatic", note: null, entities: [entity(6, DEALERS[4], null, 2)] },
    ],
    toConfirm: [{ districtId: "GD-1", reason: "which of two blocks?", entities: [entity(7, "Unplaced Synthetic Store", PEOPLE[1], 3)] }],
  };
}

// Zelda works GB-1 and GB-4; Orrin works GB-2 (so his GB-1 dealer is "elsewhere"); Tobias is not in the team.
const team = (): TeamIndex =>
  new Map([
    ["zelda quill", { name: "Zelda Quill", roles: new Set(["PRIMARY"]), places: new Set(["GB-1", "GB-4"]) }],
    ["orrin dove", { name: "Orrin Dove", roles: new Set(["ASM"]), places: new Set(["GB-2"]) }],
  ]);

describe("dealer lens: the page's manifest (counts only)", () => {
  const manifest = projectNetwork(built(), places(), team());
  const text = JSON.stringify(manifest);

  it("carries no dealer, person or sheet-label text", () => {
    for (const secret of [...DEALERS, ...PEOPLE, "Unplaced Synthetic Store", "Sheet label"]) assert.ok(!text.includes(secret), "a name reached the manifest");
  });

  it("counts every row once: on places, in towns, and to confirm (including a placement whose place left the map)", () => {
    assert.deepEqual(manifest.meta.counts, { total: 6, onPlaces: 3, inTowns: 1, toConfirm: 2, places: 4, covered: 2 });
    assert.deepEqual(manifest.places.map((p) => [p.id, p.count, p.volume]), [["GB-1", 2, 14.5], ["GB-4", 1, 20]]);
    assert.deepEqual(manifest.towns.map((t) => [t.id, t.districtId, t.count]), [["GT-1", "GD-2", 1]]);
    const gd1 = manifest.districts.find((d) => d.id === "GD-1")!;
    assert.deepEqual({ count: gd1.count, places: gd1.places, covered: gd1.covered, toConfirm: gd1.toConfirm }, { count: 4, places: 2, covered: 1, toConfirm: 2 });
    assert.equal(manifest.meta.volume, 40.5);
  });

  it("carries each figure month by month too, adding up to the period's total", () => {
    assert.deepEqual(manifest.meta.months, ["Sep", "Oct"]);
    assert.deepEqual(manifest.meta.monthly, [34.5, 6]);
    assert.deepEqual(manifest.places.map((p) => [p.id, p.monthly]), [["GB-1", [12.5, 2]], ["GB-4", [19, 1]]]);
    assert.deepEqual(manifest.districts.find((d) => d.id === "GD-1")!.monthly, [15.5, 4]);
  });

  it("links primary-sales names to the team in force, as counts", () => {
    assert.deepEqual(manifest.meta.employees, { inTeam: 4, notInTeam: 1, notGiven: 1, people: 3, peopleNotInTeam: 1 });
  });
});

describe("dealer lens: one district's names, on demand", () => {
  it("lists that district's places with their dealers, and how each primary-sales name relates to the team", () => {
    const payload = lookupNetwork(built(), places(), team(), "GD-1");
    assert.ok(payload && payload.scope === "district");
    assert.deepEqual(payload.places.map((p) => p.placeId), ["GB-1"]);
    const links = Object.fromEntries(payload.places[0].entities.map((e) => [e.name, e.employee?.link]));
    assert.deepEqual(links, { [DEALERS[0]]: "here", [DEALERS[1]]: "elsewhere" });
    assert.equal(payload.toConfirm.length, 2, "the held row and the row whose place left the map");
    assert.ok(payload.toConfirm.some((h) => /no longer on the map/.test(h.reason)));
    assert.ok(!JSON.stringify(payload).includes(DEALERS[2]), "another district's dealer is not in this district's answer");
  });

  it("a town or a held row is 'here' when the person works anywhere in that district; a name not in the team says so", () => {
    const gd2 = lookupNetwork(built(), places(), team(), "GD-2");
    assert.ok(gd2 && gd2.scope === "district");
    const town = gd2.places.find((p) => p.placeId === "GT-1")!;
    assert.equal(town.entities[0].employee?.link, "here");
    const notInTeam = gd2.places.find((p) => p.placeId === "GB-4")!;
    assert.equal(notInTeam.entities[0].employee?.link, "not-in-team");
  });

  it("the state scope gives each primary-sales person once, most dealers first, and every row to confirm", () => {
    const payload = lookupNetwork(built(), places(), team(), "WB");
    assert.ok(payload && payload.scope === "state");
    assert.deepEqual(payload.people.map((p) => [p.name, p.count, p.inTeam, p.outside]), [["Orrin Dove", 2, true, 1], ["Zelda Quill", 2, true, 0], ["Tobias Wren", 1, false, 0]]);
    assert.equal(payload.toConfirm.length, 2);
  });

  it("an ID that is no district and not the state is not found", () => {
    assert.equal(lookupNetwork(built(), places(), team(), "GD-404"), null);
    assert.equal(lookupNetwork(built(), places(), team(), "GB-1"), null);
  });
});

describe("dealer lens: partner type (Dealer, Distributor, ...)", () => {
  it("a sheet with no type column makes every row the lens's default type, counted in the manifest", () => {
    const manifest = projectNetwork(built(), places(), team());
    assert.deepEqual(manifest.meta.types, { Dealer: manifest.meta.counts.total });
    const payload = lookupNetwork(built(), places(), team(), "GD-1");
    assert.ok(payload && payload.scope === "district");
    assert.ok([...payload.places.flatMap((p) => p.entities), ...payload.toConfirm].every((e) => e.type === "Dealer"));
  });

  it("a row with its own type keeps it, and the counts split by type", () => {
    const mixed = built();
    mixed.placements[0].entities[0].type = "Distributor";
    const manifest = projectNetwork(mixed, places(), team(), "Dealer");
    assert.equal(manifest.meta.types.Distributor, 1);
    assert.equal(manifest.meta.types.Dealer, manifest.meta.counts.total - 1);
    const payload = lookupNetwork(mixed, places(), team(), mixed.placements[0].districtId, "Dealer");
    assert.ok(payload && payload.scope === "district");
    const row = payload.places.flatMap((p) => p.entities).find((e) => e.id === mixed.placements[0].entities[0].id);
    assert.equal(row?.type, "Distributor");
  });

  it("the browser refuses an answer whose rows have no type", () => {
    const manifest = projectNetwork(built(), places(), team());
    const answer = JSON.parse(JSON.stringify({ districtId: "GD-1", data: lookupNetwork(built(), places(), team(), "GD-1") }));
    assert.ok(parseNetworkPayload(answer, "GD-1", manifest, "WB"));
    delete answer.data.places[0].entities[0].type;
    assert.equal(parseNetworkPayload(answer, "GD-1", manifest, "WB"), null);
  });
});

describe("dealer lens: the month filter", () => {
  const manifest = projectNetwork(built(), places(), team());

  it("reads month headers as the sheet writes them, and nothing else", () => {
    assert.deepEqual(["APR", "MAY", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "SEPT", "OCTOBER", "NOV"].map(monthOfHeader), [3, 4, 5, 6, 7, 8, 8, 9, 10]);
    for (const bad of ["APR-OCT", "MARKET", "JUNK", "FY", "OCTOBERS"]) assert.equal(monthOfHeader(bad), null, bad);
    assert.equal(monthLabel(5), "Jun");
  });

  it("a month shows that month's sales everywhere and names it; counts never change", () => {
    const oct = networkForMonth(manifest, 1);
    assert.equal(oct.meta.period, "Oct");
    assert.equal(oct.meta.volume, 6);
    assert.deepEqual(oct.places.map((p) => [p.id, p.count, p.volume]), [["GB-1", 2, 2], ["GB-4", 1, 1]]);
    assert.deepEqual(oct.meta.counts, manifest.meta.counts);
    assert.equal(networkForMonth(manifest, null), manifest, "all months is the period as built");
  });

  it("names follow the month too: dealers and each sales person's total", () => {
    const sep = payloadForMonth(lookupNetwork(built(), places(), team(), "WB")!, 0);
    assert.deepEqual(sep.people.map((p) => [p.name, p.volume]), [["Orrin Dove", 5], ["Zelda Quill", 9.5], ["Tobias Wren", 19]]);
    const gd1 = lookupForMonth({ state: "ready", data: lookupNetwork(built(), places(), team(), "GD-1")! }, 1);
    assert.ok(gd1.state === "ready" && gd1.data.scope === "district");
    assert.deepEqual(gd1.data.places[0].entities.map((e) => e.volume), [1, 1]);
  });

  it("a month that is not in the sheet falls back to all months", () => {
    assert.equal(validMonth(manifest, 1), 1);
    for (const bad of [2, -1, 0.5]) assert.equal(validMonth(manifest, bad), null);
  });
});

describe("dealer lens: the browser's check of a lookup", () => {
  const manifest = projectNetwork(built(), places(), team());
  const answer = (id: string) => JSON.parse(JSON.stringify({ districtId: id, data: lookupNetwork(built(), places(), team(), id) }));

  it("accepts the server's own answers", () => {
    for (const id of ["GD-1", "GD-2", "WB"]) assert.ok(parseNetworkPayload(answer(id), id, manifest, "WB"), id);
  });

  it("accepts every team role, managers' long post names included, and refuses a role the app does not know", () => {
    // Regression: "DY_MANAGER_PRIMARY" (18 letters) once failed a 16-letter limit, and the whole district's dealers were refused.
    const withPeople = answer("WB");
    assert.ok(withPeople.data.people.length > 0, "the state answer lists people");
    withPeople.data.people[0].roles = ["DY_MANAGER_SECONDARY", "MANAGER_PRIMARY", "PRIMARY"];
    assert.ok(parseNetworkPayload(withPeople, "WB", manifest, "WB"));
    withPeople.data.people[0].roles = ["CEO"];
    assert.equal(parseNetworkPayload(withPeople, "WB", manifest, "WB"), null);
  });

  it("refuses another district's answer, a missing or extra dealer, an extra key, and a bad link", () => {
    assert.equal(parseNetworkPayload(answer("GD-2"), "GD-1", manifest, "WB"), null);
    const fewer = answer("GD-1");
    fewer.data.places[0].entities.pop();
    assert.equal(parseNetworkPayload(fewer, "GD-1", manifest, "WB"), null);
    const extra = answer("GD-1");
    extra.data.places[0].entities.push({ ...extra.data.places[0].entities[0], id: "DL-99" });
    assert.equal(parseNetworkPayload(extra, "GD-1", manifest, "WB"), null);
    const key = answer("GD-1");
    key.data.places[0].entities[0].secret = "x";
    assert.equal(parseNetworkPayload(key, "GD-1", manifest, "WB"), null);
    const link = answer("GD-1");
    link.data.places[0].entities[0].employee.link = "verified";
    assert.equal(parseNetworkPayload(link, "GD-1", manifest, "WB"), null);
    const months = answer("GD-1");
    months.data.places[0].entities[0].monthly = [1, 2, 3];
    assert.equal(parseNetworkPayload(months, "GD-1", manifest, "WB"), null, "one figure per month of the sheet");
    const twice = answer("GD-2");
    twice.data.places.push(twice.data.places[0]);
    assert.equal(parseNetworkPayload(twice, "GD-2", manifest, "WB"), null);
  });

  it("the route accepts a district ID or the state ID only, through the shared hardened handler", async () => {
    assert.ok(NETWORK_SCOPE_PATTERN.test("GD-12") && NETWORK_SCOPE_PATTERN.test("WB"));
    for (const bad of ["GB-1", "GT-1", "wb", "GD-", "GD-1 ", "../x"]) assert.ok(!NETWORK_SCOPE_PATTERN.test(bad), bad);
    const request = (body: string) => new Request("http://127.0.0.1:3000/api/globe/dealers", { method: "POST", headers: { "content-type": "application/json", host: "127.0.0.1:3000" }, body });
    const options = { key: "districtId", pattern: NETWORK_SCOPE_PATTERN, field: "data", available: true, lookup: (id: string) => lookupNetwork(built(), places(), team(), id) };
    const ok = await handleLookupRequest(request('{"districtId":"GD-1"}'), options);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("cache-control"), "private, no-store");
    assert.equal((await handleLookupRequest(request('{"districtId":"GB-1"}'), options)).status, 400);
    assert.equal((await handleLookupRequest(request('{"districtId":"GD-404"}'), options)).status, 404);
  });
});

describe("dealer lens: map colours", () => {
  it("a block with no dealer is the warm 'gap' colour; districts are coloured by coverage", () => {
    assert.equal(countBand(0).key, "none");
    assert.equal(countBand(1).key, "one");
    assert.equal(countBand(3).key, "some");
    assert.equal(countBand(9).key, "many");
    assert.equal(coverageBand(0.39).key, "low");
    assert.equal(coverageBand(0.8).key, "full");
    const paint = networkPaint(places(), projectNetwork(built(), places(), team()));
    assert.equal(paint.get("block:GB-2")!.fill, COUNT_BANDS[0].colour, "no dealer");
    assert.equal(paint.get("block:GB-1")!.fill, COUNT_BANDS[2].colour, "two dealers");
    assert.equal(paint.get("district:GD-1")!.fill, COVERAGE_BANDS[1].colour, "1 of 2 blocks covered = 50%");
  });

  it("towns are listed with the lens's places but never get an outline", () => {
    const view = withTowns(places(), projectNetwork(built(), places(), team()));
    const town = view.blocks.find((b) => b.id === "GT-1")!;
    assert.equal(town.geometry, null);
    assert.equal(town.districtId, "GD-2");
    assert.equal(view.blocks.length, 5);
  });

  it("the lens in the address is one of the known lenses, or the sales team", () => {
    assert.equal(parseLensId("dealers"), "dealers");
    assert.equal(parseLensId("retailers"), "retailers");
    assert.equal(parseLensId("masons"), "sales"); // planned, not built
    assert.equal(parseLensId(["dealers"]), "sales");
    assert.equal(parseLensId(undefined), "sales");
  });
});

// ---- the real build ---------------------------------------------------------------------------------------------
const DEALERS_FILE = join(ROOT, "data", "generated", "dealers.json");
const OVERLAY_FILE = join(ROOT, "data", "generated", "globe-overlay.json");
const ready = existsSync(DEALERS_FILE) && existsSync(OVERLAY_FILE);

describe("dealer lens: the real build", { skip: ready ? false : "run npm run data:build-globe and npm run data:build-dealers first" }, () => {
  const real = ready ? (JSON.parse(readFileSync(DEALERS_FILE, "utf8")) as BuiltNetwork) : null;
  const overlay = ready ? JSON.parse(readFileSync(OVERLAY_FILE, "utf8")) : null;

  it("accounts for every sheet row exactly once", () => {
    const counted = real!.placements.reduce((n, p) => n + p.entities.length, 0) + real!.toConfirm.reduce((n, h) => n + h.entities.length, 0);
    assert.equal(counted, real!.meta.sheet.rows);
    assert.equal(real!.meta.counts.total, real!.meta.sheet.rows);
    const ids = [...real!.placements.flatMap((p) => p.entities), ...real!.toConfirm.flatMap((h) => h.entities)].map((e) => e.id);
    assert.equal(new Set(ids).size, ids.length, "no row is placed twice");
  });

  it("each row's months add up to its total", () => {
    const all = [...real!.placements.flatMap((p) => p.entities), ...real!.toConfirm.flatMap((h) => h.entities)];
    const off = all.filter((e) => !e.monthly || e.monthly.length !== real!.meta.sheet.months.length || Math.abs(e.monthly.reduce((a, b) => a + b, 0) - (e.volume ?? 0)) > 0.01);
    assert.equal(off.length, 0, `${off.length} rows whose months do not add up`);
  });

  it("every placement is a place of the sales map in its own district, or one of the lens's towns", () => {
    const district = new Map(overlay.blocks.map((b: { id: string; districtId: string }) => [b.id, b.districtId]));
    const towns = new Set(real!.towns.map((t) => t.id));
    const bad = real!.placements.filter((p) => !(towns.has(p.placeId) || district.get(p.placeId) === p.districtId));
    assert.equal(bad.length, 0, `${bad.length} placements are off the map`);
  });

  it("the page's manifest built from it holds no dealer name and no primary-sales name, by count", () => {
    const manifest = projectNetwork(real!, { ...overlay, blocks: overlay.blocks.map((b: Record<string, unknown>) => ({ ...b, rowIds: [] })) } as GlobeManifest, new Map());
    const text = JSON.stringify(manifest).toLowerCase();
    const names = new Set([...real!.placements.flatMap((p) => p.entities), ...real!.toConfirm.flatMap((h) => h.entities)].flatMap((e) => [e.name, e.employee ?? ""]).filter((n) => n.length >= 6).map((n) => n.toLowerCase()));
    const leaked = [...names].filter((n) => text.includes(n)).length;
    assert.ok(names.size > 100, `${names.size} names checked`);
    assert.equal(leaked, 0, `${leaked} names reached the manifest`);
  });
});
