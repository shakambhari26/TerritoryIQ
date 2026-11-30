import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { ServerManifest } from "../../src/features/globe/server-types.ts";
import { datasetFromGlobe, sheetRowOf } from "../../src/features/territory/from-globe.server.ts";
import { buildModel } from "../../src/features/territory/model.ts";
import { teamPeople } from "../../src/features/territory/people.ts";

/**
 * The Workspace and the Overview show the Globe's team (dataset.server.ts → from-globe.server.ts). These tests hold the
 * promise that the three pages agree: every place, every row and every count is the Globe's, and a saved team change
 * reaches the Workspace's data. Run against the real globe build when it exists, and a small synthetic team always.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BUILT = join(ROOT, "data", "generated", "globe-overlay.json");

const person = (role: string, slot: number, name: string | null, vacant = false) => ({ role, slot, name, vacant });
const record = (unitId: string, blockLabel: string, territory: string, people: ReturnType<typeof person>[]) => ({ unitId, blockLabel, territory, people, namedPeople: people.filter((p) => p.name && !p.vacant).length });

function synthetic(): ServerManifest {
  const block = (id: string, name: string, districtId: string, records: ReturnType<typeof record>[], drawn = true) =>
    ({ id, name, lgdCode: Number(id.slice(3)), districtId, state: "represented", reason: `From the sheet (${name}).`, contested: false, staff: 0, roleCounts: {}, fieldStaff: 0, vacancies: 0, records, geometry: drawn ? { bbox: [0, 0, 1, 1], anchor: [0.5, 0.5], vertices: 4 } : null, noGeometryReason: drawn ? null : "No outline: municipal area." }) as never;
  return {
    meta: { generatedAt: "2026-11-17T00:00:00.000Z", inputs: { "AREA MAPPING.xlsx": { sha256: "abc" } }, sheet: { rows: 4, mappedRows: 4, staff: 3 } },
    districts: [{ id: "GD-1", name: "Alpha", lgdCode: 1, geometry: { bbox: [0, 0, 1, 1], anchor: [0.5, 0.5], vertices: 4 } }],
    blocks: [
      // Two sheet rows on one place: their people are combined, as on the Globe.
      block("GB-11", "Khatra", "GD-1", [
        record("TU-001", "Khatra-I", "BANKURA", [person("ASM", 1, "Amit Jana"), person("SECONDARY", 1, "Amit Bag")]),
        record("TU-002", "Khatra-II", "BANKURA", [person("ASM", 1, "amit jana"), person("SECONDARY", 1, null, true)]),
      ]),
      block("GB-12", "Siliguri", "GD-1", [record("TU-M-GB-12", "", "Added in TerritoryIQ", [person("PRIMARY", 1, "Ravi Kumar")])], false),
    ],
  } as unknown as ServerManifest;
}

describe("the Workspace's data is the Globe's team", () => {
  it("places, rows and people come across unchanged, and rows sharing a place are combined, not a conflict", () => {
    const dataset = datasetFromGlobe(synthetic(), { id: 7, createdAt: "2026-11-20T10:00:00.000Z", summary: "Added Ravi Kumar in Siliguri." });
    assert.deepEqual(dataset.features.map((f) => [f.id, f.kind, f.districtId]), [["GD-1", "district", null], ["GB-11", "block", "GD-1"], ["GB-12", "block", "GD-1"]]);
    assert.equal(dataset.features.find((f) => f.id === "GB-12")!.boundary, null, "a place the Globe cannot draw has no outline");
    assert.match(dataset.features.find((f) => f.id === "GB-12")!.boundaryGap!, /municipal/);
    assert.deepEqual(dataset.crosswalk.map((c) => [c.unitId, c.featureId]), [["TU-001", "GB-11"], ["TU-002", "GB-11"], ["TU-M-GB-12", "GB-12"]]);
    assert.deepEqual(dataset.meta.source, { kind: "globe-team", teamVersion: 7, teamSavedAt: "2026-11-20T10:00:00.000Z", teamSummary: "Added Ravi Kumar in Siliguri.", builtAt: "2026-11-17T00:00:00.000Z", sheetRows: 4, placedRows: 3 });

    const model = buildModel(dataset);
    assert.equal(model.unitAllocation.get("TU-001")!.state, "allocated", "two rows on one Globe place are not 'conflicting'");
    assert.equal(model.summary.units.byState.conflicting, 0);

    const team = teamPeople(dataset);
    const khatra = team.byPlace.get("GB-11")!;
    assert.equal(khatra.people, 2, "the same person on two rows counts once, case-insensitively");
    assert.equal(khatra.fieldStaff, 1);
    assert.equal(khatra.vacancies, 1);
    assert.equal(khatra.band.key, "low");
    assert.deepEqual(khatra.byRole.ASM, ["Amit Jana"]);
    assert.deepEqual(team.summary, { people: 3, places: 2, fieldStaffPerPlace: 1, noFieldStaff: 0, vacancies: 1, byBand: { low: 2, few: 0, good: 0, many: 0 } });
  });

  it("a row added on the Globe has no sheet row; a sheet row keeps its number", () => {
    assert.equal(sheetRowOf("TU-001"), 2);
    assert.equal(sheetRowOf("TU-291"), 292);
    assert.equal(sheetRowOf("TU-M-GB-12"), 0);
  });

  it("on the real build, every place's people, field staff and vacancies equal the Globe's own counts", { skip: existsSync(BUILT) ? false : "run npm run data:build-globe first" }, () => {
    const server = JSON.parse(readFileSync(BUILT, "utf8")) as ServerManifest;
    const dataset = datasetFromGlobe(server, null);
    const team = teamPeople(dataset);
    assert.equal(team.byPlace.size, server.blocks.length, "every Globe place is a Workspace place");
    for (const block of server.blocks) {
      const p = team.byPlace.get(block.id)!;
      assert.deepEqual([p.people, p.fieldStaff, p.vacancies], [block.staff, block.fieldStaff, block.vacancies], block.name);
    }
    assert.equal(team.summary.people, server.meta.sheet!.staff, "the same head count as the Globe");
    assert.equal(dataset.units.length, server.blocks.reduce((n, b) => n + b.records.length, 0), "every placed row, none invented");
    assert.equal(dataset.features.filter((f) => f.kind === "block" && f.boundary).length, server.blocks.filter((b) => b.geometry).length, "the same places drawn");
  });
});
