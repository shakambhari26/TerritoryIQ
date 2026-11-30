import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { register } from "node:module";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

// The modules under test are marked `import "server-only"`, which only Next resolves; outside Next it is an empty module.
register(
  "data:text/javascript," +
    encodeURIComponent('export async function resolve(s, c, n) { return s === "server-only" ? { url: "data:text/javascript,export {}", shortCircuit: true } : n(s, c); }'),
);

/**
 * Changing the team (src/features/globe/roster, team-admin.server.ts) must never change anything by accident: the
 * recomputed numbers must equal the build's, re-uploading the original sheet must change nobody, and edits must do
 * exactly what they say. Needs `npm run data:build-globe`.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const overlayPath = join(ROOT, "data", "generated", "globe-overlay.json");
const { sourcePath, SOURCES } = await import("../../scripts/lib/sources.ts");
const sheetPath = sourcePath(SOURCES.find((s) => s.key === "workbook")!);
const ready = existsSync(overlayPath) && existsSync(sheetPath);

describe("the team list", { skip: ready ? false : "run npm run data:build-globe first" }, async () => {
  const { applyRoster, rosterOf, addPerson, removePerson, diffRosters } = await import("../../src/features/globe/roster/roster.server.ts");
  const { importSheet } = await import("../../src/features/globe/roster/sheet-import.server.ts");
  const base = JSON.parse(readFileSync(overlayPath, "utf8"));
  const pick = (b: { staff: number; fieldStaff: number; roleCounts: unknown; vacancies: number; state: string }) => JSON.stringify([b.staff, b.fieldStaff, b.roleCounts, b.vacancies, b.state]);

  it("recomputing from the base roster gives exactly the build's numbers", () => {
    const again = applyRoster(base, rosterOf(base));
    base.blocks.forEach((b: Parameters<typeof pick>[0] & { id: string }, i: number) => assert.equal(pick(again.blocks[i]), pick(b), b.id));
    base.districts.forEach((d: { id: string; staff: number; vacancies: number }, i: number) => assert.deepEqual([again.districts[i].staff, again.districts[i].vacancies], [d.staff, d.vacancies], d.id));
    assert.equal(again.meta.sheet?.staff, base.meta.sheet.staff);
    assert.deepEqual(again.meta.sheet?.spread, base.meta.sheet.spread);
  });

  it("uploading the team sheet the app was built from again places every row and changes nobody", () => {
    const result = importSheet(readFileSync(sheetPath), base);
    assert.ok(result.ok);
    assert.equal(result.report.placed, 357);
    assert.deepEqual(result.report.unplaced, []);
    assert.deepEqual(result.report.guessed, []);
    assert.deepEqual(result.report.outside.map((o: { label: string }) => o.label), ["Jharkhand-W"]);
    assert.deepEqual(diffRosters(base, rosterOf(base), result.roster), []);
  });

  it("a file that is not the sheet is refused with a reason", () => {
    const result = importSheet(Buffer.from("not a spreadsheet"), base);
    assert.equal(result.ok, false);
  });

  it("adding and removing a person changes that place only, and refuses duplicates and unknown people", () => {
    const mejia = base.blocks.find((b: { name: string }) => b.name === "Mejia");
    const added = addPerson(rosterOf(base), mejia.id, "PRIMARY", "new person");
    assert.equal(typeof added, "object");
    const after = applyRoster(base, added as never);
    assert.equal(after.blocks.find((b: { id: string }) => b.id === mejia.id)!.staff, mejia.staff + 1);
    const changes = diffRosters(base, rosterOf(base), added as never);
    assert.deepEqual(changes.map((c: { place: string; added: unknown[]; removed: unknown[] }) => [c.place, c.added, c.removed]), [["Mejia", [{ role: "PRIMARY", name: "New Person" }], []]]);
    assert.equal(typeof addPerson(added as never, mejia.id, "PRIMARY", "NEW PERSON"), "string", "a duplicate is refused");
    const removed = removePerson(added as never, mejia.id, "PRIMARY", "New Person");
    assert.deepEqual(diffRosters(base, rosterOf(base), removed as never), []);
    assert.equal(typeof removePerson(rosterOf(base), mejia.id, "DSO", "Nobody Here"), "string", "removing someone not listed is refused");
  });
});

describe("dealer list sales persons become Primary Sales Officers", async () => {
  const { dealerPrimaries } = await import("../../src/features/globe/roster/dealer-primaries.server.ts");
  // Synthetic: not real places or people.
  const person = (role: string, slot: number, name: string | null) => ({ role, slot, name, vacant: name === null });
  const row = (people: ReturnType<typeof person>[]) => ({ unitId: "TU-1", blockLabel: "", territory: "T", people, namedPeople: 0 });
  const roster = () => ({
    "GB-1": [row([person("ASM", 1, "Ada Lark"), person("PRIMARY", 1, "Bo Finch")])],
    "GB-2": [row([person("ASM", 1, "Ada Lark"), person("PRIMARY", 1, null)])],
    "GB-3": [],
  });
  const dealer = (row: number, employee: string | null) => ({ id: `DL-${row}`, sourceRow: row, name: `Shop ${row}`, status: "ACTIVE", fy: "2026-27", volume: 1, monthly: [1], employee, sheetDistrict: "D", sheetBlock: "B" });
  const built = {
    meta: { schema: 2 }, towns: [{ id: "GT-1", name: "Town", districtId: "GD-1", note: "n" }],
    placements: [
      { placeId: "GB-1", districtId: "GD-1", rule: "automatic", note: null, entities: [dealer(2, "Bo Finch"), dealer(3, "Ada Lark"), dealer(4, "Ada Lark"), dealer(5, "Cy Wren")] },
      { placeId: "GB-2", districtId: "GD-1", rule: "automatic", note: null, entities: [dealer(6, "Cy Wren")] },
      { placeId: "GB-3", districtId: "GD-1", rule: "automatic", note: null, entities: [dealer(7, "Cy Wren"), dealer(8, null)] },
      { placeId: "GT-1", districtId: "GD-1", rule: "town", note: "n", entities: [dealer(9, "Di Moss")] },
    ],
    toConfirm: [{ districtId: "GD-1", reason: "r", entities: [dealer(10, "Di Moss")] }],
  };
  const result = dealerPrimaries(roster() as never, built as never);
  const primaries = (id: string) => result.roster[id].flatMap((r: { people: Array<{ role: string; slot: number; name: string | null }> }) => r.people.filter((p) => p.role === "PRIMARY").map((p) => `${p.slot}:${p.name}`));

  it("adds each name as Primary where they have dealers, in the next slot, most dealers first; an ASM keeps that role", () => {
    assert.deepEqual(primaries("GB-1"), ["1:Bo Finch", "2:Ada Lark", "3:Cy Wren"]);
    assert.ok(result.roster["GB-1"][0].people.some((p: { role: string; name: string | null }) => p.role === "ASM" && p.name === "Ada Lark"));
  });

  it("fills a vacant Primary slot first, and gives a block with no row a new one", () => {
    assert.deepEqual(primaries("GB-2"), ["1:Cy Wren"]);
    assert.deepEqual(primaries("GB-3"), ["1:Cy Wren"]);
  });

  it("leaves someone already Primary as they are, removes nobody, and adds nobody for towns, blocks to confirm or no name", () => {
    assert.equal(result.alreadyPrimary, 1);
    assert.equal(result.noBlock, 2);
    assert.ok(!JSON.stringify(result.roster).includes("Di Moss"));
    assert.deepEqual(roster()["GB-1"][0].people.length, 2, "the input roster is not changed");
    assert.equal(result.added.length, 4);
  });
});
