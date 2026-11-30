/**
 * Makes every EMPLOYEE name of the dealer list a Primary Sales Officer of each block where they have a dealer, as one new
 * saved version of the team (rules: src/features/globe/roster/dealer-primaries.server.ts). Nobody is removed; the
 * version can be undone from the team history ("Restore") like any other.
 *
 *   node scripts/globe/dealer-primaries.mts            # show what would change, save nothing
 *   node scripts/globe/dealer-primaries.mts --apply    # save it as the team in force
 *
 * It works on the team in force where the app keeps it: the local file data/local/team-versions.json, or the database
 * when DATABASE_URL is set (then it changes the team everyone sees). Run `npm run data:build-dealers` first.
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
const { rosterOf } = await import("../../src/features/globe/roster/roster.server.ts");
const { dealerPrimaries } = await import("../../src/features/globe/roster/dealer-primaries.server.ts");
const { peopleChanges } = await import("../../src/features/globe/roster/people-diff.server.ts");
const { storageKind, teamStore } = await import("../../src/features/globe/team-store.server.ts");
import type { BuiltNetwork } from "../../src/features/globe/lenses/network-server-types.ts";
import type { ServerManifest } from "../../src/features/globe/server-types.ts";

const APPLY = process.argv.includes("--apply");
const GENERATED = path.join(ROOT, "data", "generated");
const base = JSON.parse(await readFile(path.join(GENERATED, "globe-overlay.json"), "utf8")) as ServerManifest;
const built = JSON.parse(await readFile(path.join(GENERATED, "dealers.json"), "utf8")) as BuiltNetwork;
if (built.meta.schema !== 2 || built.meta.lens !== "dealers") throw new Error("data/generated/dealers.json is out of date: run npm run data:build-dealers.");

const store = teamStore();
const latest = await store.latest();
const before = latest ? await store.roster(latest.id) : rosterOf(base);
if (!before) throw new Error(`The team version ${latest?.id} could not be read.`);
console.log(`Team in force: ${latest ? `version ${latest.id} (${latest.summary})` : "the area-mapping sheet"}, from the ${storageKind()}.`);

const result = dealerPrimaries(before, built);
const blockName = new Map(base.blocks.map((b) => [b.id, b.name]));
const districtName = new Map(base.districts.map((d) => [d.id, d.name]));
const districtOf = new Map(base.blocks.map((b) => [b.id, districtName.get(b.districtId ?? "") ?? ""]));
const byPerson = new Map<string, string[]>();
for (const a of result.added) byPerson.set(a.name, [...(byPerson.get(a.name) ?? []), `${blockName.get(a.blockId)} (${districtOf.get(a.blockId)})${a.filledVacancy ? " [filled a vacancy]" : ""}`]);

console.log(`Already a Primary Sales Officer in their dealers' block: ${result.alreadyPrimary}. Dealers with no team block (towns, blocks to confirm): ${result.noBlock}.`);
console.log(`To add as Primary Sales Officer: ${result.added.length} (person, block) pairs, ${byPerson.size} people, ${new Set(result.added.map((a) => a.blockId)).size} blocks.`);
for (const [name, places] of [...byPerson].sort((a, b) => a[0].localeCompare(b[0]))) console.log(`  ${name}: ${places.join(", ")}`);

const changes = peopleChanges(base, before, result.roster);
console.log(`People: ${changes.joined.length} join the team (${changes.joined.map((p) => p.name).join(", ") || "none"}), ${changes.left.length} leave, ${changes.roleChanged.length} gain a role, ${changes.moved.length} cover more places.`);
if (changes.left.length) throw new Error("This would remove someone from the team; nothing was saved.");

if (!result.added.length) console.log("Nothing to change.");
else if (!APPLY) console.log("Nothing saved. Run again with --apply to save this as the team in force.");
else {
  const summary = `Made the dealer list's sales persons Primary Sales Officers where they have dealers: ${byPerson.size} people added as Primary in ${new Set(result.added.map((a) => a.blockId)).size} blocks (${built.meta.sheet.fileName}).`;
  const version = await store.save("add", summary, result.roster, { by: "Dealer list", fileName: built.meta.sheet.fileName, changes });
  console.log(`Saved as version ${version.id}: ${version.summary}`);
}
process.exit(0);
