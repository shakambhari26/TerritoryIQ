/**
 * Fetches the OpenStreetMap outlines the India customer layer draws: the states named in CUSTOMER LIST.xlsx
 * (admin_level 4) and only the districts (admin_level 5) that have a customer, as agreed with the sheet's owner
 * (2026-11-30). Raw responses go to data/raw/osm-india/ with their SHA-256 values in manifest.json; the West Bengal
 * files in data/raw/osm/ are never touched.
 *
 *   node scripts/globe/fetch-india-osm.mts --index-only   names and boxes only (small), to review district spellings
 *   node scripts/globe/fetch-india-osm.mts                then the outlines of the states and reviewed districts
 *
 * Network access happens only when you run this script. The app, the builds and the tests stay offline. Data is
 * community-sourced under the Open Database Licence (ODbL).
 */
import path from "node:path";
import { overpassClient, type OverpassIndexElement } from "../lib/overpass.ts";
import { ROOT } from "../lib/sources.ts";
import { CUSTOMERS_CONFIG } from "../../src/features/globe/lenses/customers.config.ts";

const OUT_DIR = path.join(ROOT, "data", "raw", "osm-india");
const client = overpassClient(OUT_DIR, { refresh: process.argv.includes("--refresh") });
const indexOnly = process.argv.includes("--index-only");

type Index = { elements: OverpassIndexElement[] };

// 1. Every Indian state and union territory: names, codes and boxes only.
const states = (await client.query(
  "index-states.json",
  `[out:json][timeout:180];area["ISO3166-1"="IN"][admin_level=2]->.in;rel(area.in)["boundary"="administrative"]["admin_level"="4"];out tags bb;`,
)) as Index;

const wanted = Object.entries(CUSTOMERS_CONFIG.states);
const stateRel = new Map<string, OverpassIndexElement>();
for (const [sheetState, rule] of wanted) {
  const hit = states.elements.filter((e) => rule.iso.includes(e.tags?.["ISO3166-2"] ?? ""));
  if (hit.length !== 1) throw new Error(`state ${sheetState}: expected one OSM relation with ISO3166-2 in ${rule.iso}, found ${hit.length}`);
  stateRel.set(sheetState, hit[0]);
}
console.log(`states: ${stateRel.size} of ${wanted.length} found by ISO code`);

// 2. The districts inside each state (names, LGD codes and boxes only).
for (const rel of stateRel.values()) {
  const iso = rel.tags!["ISO3166-2"];
  await client.query(
    `index-districts-${iso}.json`,
    `[out:json][timeout:180];rel(${rel.id});map_to_area->.s;rel(area.s)["boundary"="administrative"]["admin_level"="5"];out tags bb;`,
  );
}

if (!indexOnly) {
  // 3. Outlines: the states, then only the reviewed districts that have a customer.
  const districtIds = new Set<number>();
  // West Bengal districts are already in the West Bengal download, data/raw/osm; the build reads them from there.
  for (const rule of Object.values(CUSTOMERS_CONFIG.districts)) if (rule.kind !== "west-bengal") districtIds.add(rule.osmRelation);
  const stateIds = [...stateRel.values()].map((s) => s.id).sort((a, b) => a - b);
  for (const id of stateIds) {
    await client.query(`state-geom-${id}.json`, `[out:json][timeout:600];rel(id:${id});out geom;`);
  }
  const ids = [...districtIds].sort((a, b) => a - b);
  for (let i = 0; i < ids.length; i += 6) {
    const chunk = ids.slice(i, i + 6);
    await client.query(`districts-geom-${String(i / 6 + 1).padStart(2, "0")}.json`, `[out:json][timeout:600];rel(id:${chunk.join(",")});out geom;`);
  }
  console.log(`outlines: ${stateIds.length} states, ${ids.length} districts`);
}

console.log(`done. manifest: ${path.relative(ROOT, await client.saveManifest())}`);
