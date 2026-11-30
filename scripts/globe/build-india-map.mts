/**
 * Builds the customer lens's map of India from the OpenStreetMap outlines fetched by scripts/globe/fetch-india-osm.mts:
 * the states named in CUSTOMER LIST.xlsx and only the districts that have a customer (agreed with the sheet's owner,
 * 2026-11-30). Writes, under data/generated/:
 *
 *   india-boundaries.json   the outline path data (served by /geo/india-boundaries.json, checked by layer-integrity.ts)
 *   india-overlay.json      the validated manifest, in the globe's own shape so the renderer draws it unchanged:
 *                             state      = India (the whole view)
 *                             districts  = the states       (IS-<ISO code>, e.g. IS-BR)
 *                             blocks     = their districts  (ID-<LGD district code>, e.g. ID-212 Patna)
 *
 * It holds place names only, no customer data: customers are placed on it by scripts/globe/build-customers.mts.
 * The West Bengal map (globe-overlay.json, globe-boundaries.json) is not touched.
 *
 *   node scripts/globe/build-india-map.mts [--check]
 */

import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { relationToGeometry, type OsmRelation } from "../../src/features/geo/osm.ts";
import type { Polygon as GeoPolygon } from "../../src/features/geo/geometry.ts";
import { encodeShape, unionViewBox } from "../../src/features/geo/layer.ts";
import { layerToLngLat } from "../../src/features/geo/projection.ts";
import { decodeGeometry, pointInPolygons } from "../../src/features/globe/shapes.ts";
import { INDIA_LAYER_FILE, INDIA_LAYER_KIND } from "../../src/features/globe/layer-identity.ts";
import { CUSTOMERS_CONFIG } from "../../src/features/globe/lenses/customers.config.ts";
import type { BoundaryShape } from "../../src/features/territory/types.ts";
import { ROOT } from "../lib/sources.ts";

const CHECK_ONLY = process.argv.includes("--check");
const GENERATED = path.join(ROOT, "data", "generated");
const RAW_INDIA = path.join(ROOT, "data", "raw", "osm-india");
const RAW_WB = path.join(ROOT, "data", "raw", "osm");
/** States are seen whole India at a time; districts one state at a time. Coarser than West Bengal's 0.0006 on purpose. */
const STATE_TOLERANCE = 0.008;
const DISTRICT_TOLERANCE = 0.002;
const STATUS =
  "Provisional outlines from OpenStreetMap (community-sourced, simplified, not official boundaries). Which customer is where comes only from the customer list.";
const DATASET_ID = "globe-india-customers";

// ---------------------------------------------------------------- raw data --
type RawElement = OsmRelation & { type?: string };
const relations = new Map<number, RawElement>();
const snapshots = new Set<string>();
const rawSha: Record<string, string> = {};
async function readRaw(dir: string, label: string, pick: (file: string) => boolean) {
  for (const file of (await readdir(dir)).filter(pick).sort()) {
    const bytes = await readFile(path.join(dir, file));
    const json = JSON.parse(bytes.toString("utf8")) as { elements: RawElement[]; osm3s?: { timestamp_osm_base?: string } };
    let used = false;
    for (const e of json.elements) {
      if (e.type !== undefined && e.type !== "relation") continue;
      relations.set(e.id, e);
      used = true;
    }
    if (used) {
      rawSha[`${label}/${file}`] = createHash("sha256").update(bytes).digest("hex");
      if (json.osm3s?.timestamp_osm_base) snapshots.add(json.osm3s.timestamp_osm_base);
    }
  }
}
await readRaw(RAW_INDIA, "osm-india", (f) => /^(state|districts)-geom-\d+\.json$/.test(f));
// West Bengal districts (Darjeeling) come from the West Bengal fetch.
await readRaw(RAW_WB, "osm", (f) => /^districts-geom-\d+\.json$/.test(f));
const stateIndex = JSON.parse(await readFile(path.join(RAW_INDIA, "index-states.json"), "utf8")) as { elements: Array<{ id: number; tags?: Record<string, string> }> };
const indiaManifest = JSON.parse(await readFile(path.join(RAW_INDIA, "manifest.json"), "utf8")) as Array<{ fetchedAt: string }>;
const retrievedAt = indiaManifest.map((m) => m.fetchedAt).sort().at(-1)!;

function polygonsOf(id: number, what: string): GeoPolygon[] {
  const r = relations.get(id);
  if (!r) throw new Error(`${what}: OpenStreetMap relation ${id} is not in the fetched data. Run node scripts/globe/fetch-india-osm.mts.`);
  const g = relationToGeometry(r);
  if (g.polygons.length === 0) throw new Error(`${what}: relation ${id} has no closed outline.`);
  if (g.openPieces > 0) console.log(`  note: ${what} (relation ${id}) has ${g.openPieces} unclosed piece(s) in OpenStreetMap; the closed outline is drawn.`);
  return g.polygons;
}

// ------------------------------------------------------------------ encode --
interface Encoded {
  shape: BoundaryShape;
  summary: { bbox: [number, number, number, number]; anchor: [number, number] | null; vertices: number };
  decoded: ReturnType<typeof decodeGeometry>;
}
function encode(featureId: string, polygons: GeoPolygon[], tolerance: number): Encoded {
  const encoded = encodeShape(polygons, tolerance);
  if (!encoded) throw new Error(`The outline of ${featureId} collapsed when simplified.`);
  // The summary is computed with the browser's own decoder (shapes.ts), so layer-merge.ts accepts it.
  const decoded = decodeGeometry({ d: encoded.d, bbox: [0, 0, 0, 0], anchor: null, vertices: 0 });
  const points = decoded.flatMap((p) => p.outer);
  const lngs = points.map((p) => p[0]);
  const lats = points.map((p) => p[1]);
  const round = (n: number) => Math.round(n * 1e5) / 1e5;
  const anchor = layerToLngLat(encoded.anchor[0], encoded.anchor[1]);
  return {
    shape: { featureId, d: encoded.d, bbox: encoded.bbox, anchor: encoded.anchor },
    summary: {
      bbox: [round(Math.min(...lngs)), round(Math.min(...lats)), round(Math.max(...lngs)), round(Math.max(...lats))],
      anchor: [round(anchor.lng), round(anchor.lat)],
      vertices: decoded.reduce((n, p) => n + p.outer.length + p.holes.reduce((m, h) => m + h.length, 0), 0),
    },
    decoded,
  };
}

// ------------------------------------------------------------------ states --
interface OutState {
  sheetState: string;
  id: string;
  name: string;
  relationId: number;
  encoded: Encoded;
}
const states: OutState[] = [];
for (const [sheetState, rule] of Object.entries(CUSTOMERS_CONFIG.states)) {
  const hit = stateIndex.elements.filter((e) => rule.iso.includes(e.tags?.["ISO3166-2"] ?? ""));
  if (hit.length !== 1) throw new Error(`State ${sheetState}: expected one relation with ISO3166-2 in ${rule.iso}, found ${hit.length}.`);
  const iso = hit[0].tags!["ISO3166-2"];
  const id = `IS-${iso.slice(3)}`;
  states.push({ sheetState, id, name: rule.name, relationId: hit[0].id, encoded: encode(id, polygonsOf(hit[0].id, rule.name), STATE_TOLERANCE) });
}
const stateBySheet = new Map(states.map((s) => [s.sheetState, s]));

// --------------------------------------------------------------- districts --
interface OutDistrict {
  id: string;
  name: string;
  lgdCode: number;
  stateId: string;
  relationId: number;
  sheetNames: string[];
  encoded: Encoded;
}
const districts = new Map<number, OutDistrict>();
for (const [key, rule] of Object.entries(CUSTOMERS_CONFIG.districts)) {
  const [sheetState] = key.split("|");
  const state = stateBySheet.get(sheetState);
  if (!state) throw new Error(`District rule ${key}: its state is not in CUSTOMERS_CONFIG.states.`);
  const existing = districts.get(rule.osmRelation);
  if (existing) {
    if (existing.stateId !== state.id || existing.name !== rule.district) throw new Error(`District rule ${key} points at relation ${rule.osmRelation}, already used as ${existing.name} in ${existing.stateId}.`);
    existing.sheetNames.push(key);
    continue;
  }
  const r = relations.get(rule.osmRelation);
  const lgdCode = Number(r?.tags?.["ref:LGD:district"]);
  if (!r || !Number.isInteger(lgdCode) || lgdCode <= 0) throw new Error(`District rule ${key}: relation ${rule.osmRelation} has no LGD district code.`);
  const id = `ID-${lgdCode}`;
  const encoded = encode(id, polygonsOf(rule.osmRelation, `${rule.district} (${state.name})`), DISTRICT_TOLERANCE);
  // Its label point must lie inside its state, or the browser's join (layer-merge.ts) would refuse it.
  const [lng, lat] = encoded.summary.anchor!;
  if (!pointInPolygons(lng, lat, state.encoded.decoded)) throw new Error(`${rule.district}: its label point is not inside ${state.name}'s outline.`);
  districts.set(rule.osmRelation, { id, name: rule.district, lgdCode, stateId: state.id, relationId: rule.osmRelation, sheetNames: [key], encoded });
}
const ids = new Set<string>();
for (const d of districts.values()) {
  if (ids.has(d.id)) throw new Error(`Duplicate district ID ${d.id}`);
  ids.add(d.id);
}

// ------------------------------------------------------------------- output --
const outBlocks = [...districts.values()]
  .sort((a, b) => a.stateId.localeCompare(b.stateId) || a.name.localeCompare(b.name))
  .map((d) => ({
    id: d.id,
    name: d.name,
    lgdCode: d.lgdCode,
    districtId: d.stateId,
    state: "represented" as const,
    reason: `A district with customers in the customer list (${d.sheetNames.map((k) => k.split("|")[1]).join(" + ")}).`,
    contested: false,
    staff: 0,
    fieldStaff: 0,
    roleCounts: { ASM: 0, PRIMARY: 0, SECONDARY: 0, DSO: 0 },
    vacancies: 0,
    rowIds: [] as string[],
    geometry: d.encoded.summary,
    noGeometryReason: null,
  }));
const outDistricts = states
  .map((s) => {
    const mine = outBlocks.filter((b) => b.districtId === s.id);
    return {
      id: s.id,
      name: s.name,
      lgdCode: 0,
      state: "represented" as const,
      reason: `${mine.length} ${mine.length === 1 ? "district" : "districts"} with customers.`,
      blockCount: mine.length,
      staff: 0,
      vacancies: 0,
      representedBlockCount: mine.length,
      drawnBlockCount: mine.length,
      geometry: s.encoded.summary,
      noGeometryReason: null,
    };
  })
  .sort((a, b) => a.name.localeCompare(b.name));

const shapes: BoundaryShape[] = [...states.map((s) => s.encoded.shape), ...[...districts.values()].map((d) => d.encoded.shape)];
const layer = {
  meta: {
    datasetId: DATASET_ID,
    kind: INDIA_LAYER_KIND,
    title: "State and district outlines for the customer list (OpenStreetMap, community-sourced)",
    source: "OpenStreetMap via the public Overpass API (admin_level 4 and 5 boundary relations)",
    licence: "Open Database Licence (ODbL) 1.0",
    attribution: "© OpenStreetMap contributors",
    snapshots: [...snapshots].sort(),
    retrievedAt,
    projection: "Spherical Mercator, scaled by 1e4 to integers; y points down",
    simplificationDegrees: { states: STATE_TOLERANCE, districts: DISTRICT_TOLERANCE },
    status: STATUS,
    counts: { shapes: shapes.length, states: states.length, districts: districts.size },
  },
  viewBox: unionViewBox(shapes.map((s) => s.bbox)),
  shapes,
};
const layerBytes = Buffer.from(JSON.stringify(layer), "utf8");

const boxes = outDistricts.map((d) => d.geometry.bbox);
const bbox: [number, number, number, number] = [
  Math.min(...boxes.map((b) => b[0])),
  Math.min(...boxes.map((b) => b[1])),
  Math.max(...boxes.map((b) => b[2])),
  Math.max(...boxes.map((b) => b[3])),
];
const manifest = {
  meta: {
    schema: 2,
    generatedAt: new Date().toISOString(),
    inputs: {
      ...Object.fromEntries(Object.entries(rawSha).map(([file, sha]) => [file, { sha256: sha }])),
      [INDIA_LAYER_FILE]: { sha256: createHash("sha256").update(layerBytes).digest("hex"), datasetId: DATASET_ID, kind: INDIA_LAYER_KIND, shapes: shapes.length },
    },
    crs: "Bounding boxes and anchors are WGS84 degrees. Outline path data (served separately) is in the layer's planar coordinates.",
    layerSource: layer.meta.source,
    licence: layer.meta.licence,
    attribution: layer.meta.attribution,
    snapshots: layer.meta.snapshots,
    status: STATUS,
    colourRule: { district: "a state named in the customer list", block: "a district with at least one customer" },
    counts: {
      districts: outDistricts.length,
      districtsDrawn: outDistricts.length,
      districtsRepresented: outDistricts.length,
      blocks: outBlocks.length,
      blocksDrawn: outBlocks.length,
      blocksRepresented: outBlocks.length,
      blocksRepresentedAndDrawn: outBlocks.length,
      blocksNoRepresentativeConfirmed: 0,
      blocksUnresolved: 0,
      blocksContested: 0,
      shapesRejected: 0,
      parentFailures: 0,
      duplicateShapes: 0,
    },
  },
  state: {
    id: "IN",
    name: "India",
    bbox,
    centre: [Math.round(((bbox[0] + bbox[2]) / 2) * 1e5) / 1e5, Math.round(((bbox[1] + bbox[3]) / 2) * 1e5) / 1e5],
    basis: "Union of the bounding boxes of the states in the customer list.",
  },
  districts: outDistricts,
  blocks: outBlocks,
  rejected: [],
  /** Sheet "STATE|DISTRICT" → the district ID it is drawn as, for build-customers.mts. Not sent to the page. */
  sheetKeys: Object.fromEntries([...districts.values()].flatMap((d) => d.sheetNames.map((k) => [k, d.id]))),
};

console.log(`India map: ${states.length} states, ${districts.size} districts, ${shapes.length} outlines.`);
for (const s of outDistricts) console.log(`  ${s.name.padEnd(16)} ${String(s.blockCount).padStart(3)} districts  ${s.geometry.vertices} points`);
console.log(`Points: states ${states.reduce((n, s) => n + s.encoded.summary.vertices, 0)}, districts ${[...districts.values()].reduce((n, d) => n + d.encoded.summary.vertices, 0)}.`);
if (!CHECK_ONLY) {
  await writeFile(path.join(GENERATED, INDIA_LAYER_FILE), layerBytes);
  await writeFile(path.join(GENERATED, "india-overlay.json"), JSON.stringify(manifest));
  console.log(`wrote data/generated/${INDIA_LAYER_FILE} (${layerBytes.length} bytes) and data/generated/india-overlay.json`);
}
