/**
 * Makes the team as built from the team sheet (data/generated/globe-overlay.json, `npm run data:build-globe`) the team in
 * force, as one new saved version, exactly as if the sheet had been uploaded in the app. Needed after the team sheet
 * itself is replaced: while any version is saved, the newest one is what everyone sees, not the rebuilt sheet.
 * Earlier versions stay in the history and can be restored.
 *
 *   node scripts/globe/adopt-built-team.mts            # show what would change, save nothing
 *   node scripts/globe/adopt-built-team.mts --apply    # save it as the team in force
 *
 * It works where the app keeps the team: the local file data/local/team-versions.json, or the database when
 * DATABASE_URL is set (then it changes the team everyone sees).
 */

import { readFile } from "node:fs/promises";
import { register } from "node:module";
import path from "node:path";

// The modules below are marked `import "server-only"`, which only Next resolves; here it is an empty module.
register(
  "data:text/javascript," +
    encodeURIComponent('export async function resolve(s, c, n) { return s === "server-only" ? { url: "data:text/javascript,export {}", shortCircuit: true } : n(s, c); }'),
);
const { ROOT } = await import("../lib/sources.ts");
const { applyRoster, diffRosters, rosterOf } = await import("../../src/features/globe/roster/roster.server.ts");
const { peopleChanges, nothingChanged } = await import("../../src/features/globe/roster/people-diff.server.ts");
const { storageKind, teamStore } = await import("../../src/features/globe/team-store.server.ts");
const { ROLE_NAME } = await import("../../src/features/globe/staffing.ts");
import type { ServerManifest } from "../../src/features/globe/server-types.ts";

const APPLY = process.argv.includes("--apply");

/** One line for the change history, person by person (a place-by-place count would count every manager once per place). */
export function newSheetSummary(file: string, rows: number, c: { joined: unknown[]; left: unknown[]; roleChanged: unknown[]; moved: unknown[] }, managers: number): string {
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  return `New team sheet (${file}): ${n(rows, "row", "rows")} placed. ${n(c.joined.length, "person", "people")} joined, ${c.left.length} left, ${c.roleChanged.length} changed role, ${c.moved.length} cover different places.${managers ? ` ${n(managers, "manager", "managers")} (GM, DGM, AGM, Consultant, ...) now listed, not counted.` : ""}`;
}
const base = JSON.parse(await readFile(path.join(ROOT, "data", "generated", "globe-overlay.json"), "utf8")) as ServerManifest;
const sheetFile = Object.entries(base.meta.inputs).find(([, input]) => input.kind === "area-mapping-sheet")?.[0] ?? "the team sheet";

const store = teamStore();
const latest = await store.latest();
const before = latest ? await store.roster(latest.id) : rosterOf(base);
if (!before) throw new Error(`The team version ${latest?.id} could not be read.`);
console.log(`Team in force: ${latest ? `version ${latest.id} (${latest.summary})` : "the team sheet as built"}, from the ${storageKind()}.`);
if (!latest) {
  console.log("No version is saved, so the rebuilt sheet is already the team in force. Nothing to do.");
  process.exit(0);
}

const after = rosterOf(base);
const current = applyRoster(base, before);
const changes = peopleChanges(base, before, after);
const places = diffRosters(base, before, after);
const roles = (list: string[]) => list.map((r) => ROLE_NAME[r] ?? r).join(" & ");
console.log(`Built from ${sheetFile}: ${base.meta.sheet?.staff} people in the working team, ${base.meta.sheet?.managers ?? 0} managers, ${base.blocks.filter((b) => b.staff > 0).length} places with people.`);
console.log(`Team in force now: ${current.meta.sheet?.staff} people, ${current.blocks.filter((b) => b.staff > 0).length} places with people.`);
console.log(`Places whose team changes: ${places.length}.`);
console.log(`Join (${changes.joined.length}): ${changes.joined.map((p) => `${p.name} (${roles(p.roles)})`).join("; ") || "none"}`);
console.log(`Leave (${changes.left.length}): ${changes.left.map((p) => `${p.name} (${roles(p.roles)})`).join("; ") || "none"}`);
console.log(`Role changes (${changes.roleChanged.length}): ${changes.roleChanged.map((p) => `${p.name}: ${roles(p.from)} -> ${roles(p.to)}`).join("; ") || "none"}`);
console.log(`Cover different places (${changes.moved.length}): ${changes.moved.map((p) => `${p.name} +${p.added.length}/-${p.removed.length}`).join("; ") || "none"}`);
console.log(`Vacant posts: ${changes.vacancies.before} -> ${changes.vacancies.after}.`);

if (nothingChanged(changes)) console.log("Nothing to change.");
else if (!APPLY) console.log("Nothing saved. Run again with --apply to save this as the team in force.");
else {
  const summary = newSheetSummary(sheetFile, base.meta.sheet?.mappedRows ?? 0, changes, base.meta.sheet?.managers ?? 0);
  const version = await store.save("upload", summary, after, { by: "Team sheet update", fileName: sheetFile, changes });
  console.log(`Saved as version ${version.id}: ${version.summary}`);
}
process.exit(0);
