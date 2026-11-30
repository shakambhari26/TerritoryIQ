/**
 * Builds the globe from the team sheet: one map unit per place the sheet names, each carrying every sheet row that lists
 * it, with its working team (ASM, PRIMARY, SECONDARY, DSO) and its managers (GM, DGM, AGM, Consultant, ...). Managers
 * are listed but not counted in any headcount. Nothing else feeds the globe: no visits, customers or inferred links.
 *
 *   node scripts/globe/build-area-map.mts           # writes data/generated/globe-overlay.json and globe-boundaries.json
 *   node scripts/globe/build-area-map.mts --check   # resolve and report, write nothing
 *
 * Inputs (read-only, offline)
 *   data-source/<team sheet>.xlsx       the team sheet named in scripts/lib/sources.ts (hash-checked there):
 *                                       District_Person_Designation_Block_Mapping.xlsx since 2026-11-25
 *   data/raw/osm/*-geom-*.json          OpenStreetMap district (admin 5) and block (admin 6) relations
 *   data/generated/dataset.json         official LGD district / block codes, used only to label units with their code
 *   src/features/globe/area-mapping.config.ts  how each sheet row lands on the map (reviewed rules; see that file)
 *
 * A team sheet with designations also carries a "Person wise Mapping" and a "District wise Mapping" sheet. They are
 * summaries of the block sheet, so the build checks them against it and prints every difference (it does not fail on
 * them: the block sheet is what the globe shows).
 *
 * Every sheet row must resolve to exactly one of: an OpenStreetMap block outline (automatic name match inside the
 * row's district, or an explicit alias), an area without an outline (placed in its district, never given an invented
 * shape), or "outside West Bengal". The build fails on any row that resolves to nothing, or to more than one outline.
 *
 * Output keeps the format the app already validates (src/features/globe/types.ts, server-types.ts): a manifest with
 * outline summaries and each unit's sheet rows (names stay server-side), and the globe's own outline file whose
 * SHA-256 the manifest records. Each outline summary is computed with the browser's own decoder, so the browser's
 * join (layer-merge.ts) accepts exactly what was built here.
 */

import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { ALIASES, AREAS_WITHOUT_OUTLINE, MOVED_BY_OUTLINE, OUTSIDE_STATE, TERRITORY_DISTRICT, TOWN_OUTLINES } from "../../src/features/globe/area-mapping.config.ts";
import { intersectRings, subtractRing } from "../../src/features/geo/clip.ts";
import { isManager, isWorkRole } from "../../src/features/globe/staffing.ts";
import { buildCanonical, matchKey, placeName, tidyName } from "../../src/features/globe/roster/sheet-clean.ts";
import { districtOfBlock, osmName, relationToGeometry, type OsmRelation } from "../../src/features/geo/osm.ts";
import type { Polygon as GeoPolygon } from "../../src/features/geo/geometry.ts";
import { encodeShape, unionViewBox } from "../../src/features/geo/layer.ts";
import { layerToLngLat } from "../../src/features/geo/projection.ts";
import { decodeGeometry } from "../../src/features/globe/shapes.ts";
import { GLOBE_LAYER_FILE, GLOBE_LAYER_KIND } from "../../src/features/globe/layer-identity.ts";
import type { BoundaryShape } from "../../src/features/territory/types.ts";
import { checkSources, ROOT, sourcePath, SOURCES } from "../lib/sources.ts";
import { readWorkbook } from "../lib/workbook.ts";

const CHECK_ONLY = process.argv.includes("--check");
const GENERATED = path.join(ROOT, "data", "generated");
const RAW_OSM = path.join(ROOT, "data", "raw", "osm");
/** Douglas-Peucker tolerance in degrees (about 65 m), the same as the workspace layer. */
const TOLERANCE_DEGREES = 0.0006;
const STATUS =
  "Provisional outlines from OpenStreetMap (community-sourced, simplified, not official boundaries). Who works where comes only from the team sheet.";

// ------------------------------------------------------------------ sources --
const checks = await checkSources();
if (checks.some((c) => !c.ok)) {
  console.error("A source file does not match its recorded hash. Run `npm run data:verify`. Nothing was built.");
  process.exit(1);
}
const workbookSpec = SOURCES.find((s) => s.key === "workbook")!;
const workbookPath = sourcePath(workbookSpec);
const workbookSha = checks.find((c) => c.spec.key === "workbook")!.actual!;
const sheet = await readWorkbook(workbookPath);
const territoryLabel = new Map(sheet.salesTerritories.map((t) => [t.id, t.label]));

const dataset = JSON.parse(await readFile(path.join(GENERATED, "dataset.json"), "utf8")) as {
  features: Array<{ id: string; kind: "district" | "block"; lgdCode: number; name: string; districtId: string | null; boundary: { relationId?: number } | null }>;
};
const lgdDistrictByName = new Map(dataset.features.filter((f) => f.kind === "district").map((f) => [f.name, f]));
const lgdBlockByRelation = new Map(
  dataset.features.filter((f) => f.kind === "block" && f.boundary?.relationId).map((f) => [f.boundary!.relationId!, f]),
);
const lgdBlocks = dataset.features.filter((f) => f.kind === "block");

// ---------------------------------------------------------------- geometry --
const relations: OsmRelation[] = [];
/** Closed OpenStreetMap ways (town outlines, places-geom-*.json), by way ID. */
const townWays = new Map<number, GeoPolygon["outer"]>();
const snapshots = new Set<string>();
const rawFiles = (await readdir(RAW_OSM)).filter((f) => /-geom-\d+\.json$/.test(f)).sort();
const rawSha: Record<string, string> = {};
for (const file of rawFiles) {
  const bytes = await readFile(path.join(RAW_OSM, file));
  rawSha[file] = createHash("sha256").update(bytes).digest("hex");
  const json = JSON.parse(bytes.toString("utf8")) as {
    elements: Array<OsmRelation & { type?: string; geometry?: Array<{ lat: number; lon: number }> }>;
    osm3s?: { timestamp_osm_base?: string };
  };
  if (json.osm3s?.timestamp_osm_base) snapshots.add(json.osm3s.timestamp_osm_base);
  for (const element of json.elements) {
    if (element.type === "way") {
      const ring = (element.geometry ?? []).map((g): [number, number] => [g.lon, g.lat]);
      const closed = ring.length >= 4 && ring[0][0] === ring.at(-1)![0] && ring[0][1] === ring.at(-1)![1];
      if (!closed) throw new Error(`OpenStreetMap way ${element.id} (${file}) is not a closed outline.`);
      townWays.set(element.id, ring);
    } else relations.push(element);
  }
}
const osmManifest = JSON.parse(await readFile(path.join(RAW_OSM, "manifest.json"), "utf8")) as Array<{ fetchedAt: string }>;
const retrievedAt = osmManifest.map((m) => m.fetchedAt).sort().at(-1)!;

interface OsmDistrict {
  code: number;
  name: string;
  relationId: number;
  polygons: GeoPolygon[];
}
const districts: OsmDistrict[] = [];
for (const r of relations) {
  if (r.tags?.admin_level !== "5") continue;
  const code = Number(r.tags["ref:LGD:district"]);
  const lgd = [...lgdDistrictByName.values()].find((d) => d.lgdCode === code);
  if (!lgd) continue;
  const g = relationToGeometry(r);
  if (g.openPieces > 0 || g.polygons.length === 0) throw new Error(`District outline for ${lgd.name} is incomplete in the OSM extract.`);
  districts.push({ code, name: lgd.name, relationId: r.id, polygons: g.polygons });
}
const districtByName = new Map(districts.map((d) => [d.name, d]));
const districtByCode = new Map(districts.map((d) => [d.code, d]));

interface OsmBlock {
  relationId: number;
  name: string;
  districtCode: number;
  polygons: GeoPolygon[];
  complete: boolean;
}
const osmBlocks: OsmBlock[] = [];
for (const r of relations) {
  if (r.tags?.admin_level !== "6") continue;
  const name = osmName(r);
  if (!name) continue;
  const g = relationToGeometry(r);
  if (g.polygons.length === 0) continue;
  const code = districtOfBlock(g.polygons, districts);
  if (code === null) continue;
  osmBlocks.push({ relationId: r.id, name, districtCode: code, polygons: g.polygons, complete: g.openPieces === 0 });
}


// ------------------------------------------------------------- resolve rows --
type Resolution =
  | { kind: "outline"; block: OsmBlock; rule: "automatic" | "alias"; note: string | null }
  | { kind: "area"; key: string; name: string; district: OsmDistrict; note: string; town: boolean }
  | { kind: "outside"; note: string };

const problems: string[] = [];
const resolutions = new Map<string, Resolution>();
const usedRules = new Set<string>();

for (const unit of sheet.units) {
  const territory = territoryLabel.get(unit.salesTerritoryId)!;
  const label = unit.blockLabel.trim();
  const ruleKey = `${territory}|${label}`;
  const where = `row ${unit.sourceRow} (${ruleKey})`;
  const ruleCount = [ALIASES[ruleKey], AREAS_WITHOUT_OUTLINE[ruleKey], TOWN_OUTLINES[ruleKey], OUTSIDE_STATE[ruleKey]].filter(Boolean).length;
  if (ruleCount > 1) {
    problems.push(`${where}: more than one rule in area-mapping.config.ts`);
    continue;
  }
  if (OUTSIDE_STATE[ruleKey]) {
    usedRules.add(ruleKey);
    resolutions.set(unit.id, { kind: "outside", note: OUTSIDE_STATE[ruleKey] });
    continue;
  }
  const area = AREAS_WITHOUT_OUTLINE[ruleKey] ?? TOWN_OUTLINES[ruleKey];
  if (area) {
    usedRules.add(ruleKey);
    const district = districtByName.get(area.district);
    if (!district) problems.push(`${where}: unknown district "${area.district}"`);
    else resolutions.set(unit.id, { kind: "area", key: area.key, name: area.name, district, note: area.note, town: !!TOWN_OUTLINES[ruleKey] });
    continue;
  }
  const alias = ALIASES[ruleKey];
  const districtName = alias?.district ?? TERRITORY_DISTRICT[territory];
  const district = districtName ? districtByName.get(districtName) : undefined;
  if (!district) {
    problems.push(`${where}: no district for territory "${territory}"`);
    continue;
  }
  const wanted = matchKey(alias?.osm ?? label);
  const candidates = osmBlocks.filter((b) => b.districtCode === district.code && matchKey(b.name) === wanted);
  if (alias) usedRules.add(ruleKey);
  if (candidates.length !== 1) {
    problems.push(`${where}: ${candidates.length === 0 ? "no" : candidates.length} outline(s) named "${alias?.osm ?? label}" in ${district.name}`);
    continue;
  }
  if (!candidates[0].complete) {
    problems.push(`${where}: the outline of ${candidates[0].name} is incomplete in the OSM extract`);
    continue;
  }
  resolutions.set(unit.id, { kind: "outline", block: candidates[0], rule: alias ? "alias" : "automatic", note: alias?.note ?? null });
}
// GUARDRAIL: every row stays in the district its own DISTRICT column names, unless its block's real outline is in
// another district AND the row is listed in MOVED_BY_OUTLINE. An area without an outline never changes district.
for (const unit of sheet.units) {
  const res = resolutions.get(unit.id);
  if (!res || res.kind === "outside") continue;
  const territory = territoryLabel.get(unit.salesTerritoryId)!;
  const ruleKey = `${territory}|${unit.blockLabel.trim()}`;
  const sheetDistrict = TERRITORY_DISTRICT[territory];
  const shownDistrict = res.kind === "area" ? res.district.name : districtByCode.get(res.block.districtCode)?.name;
  const moved = shownDistrict !== sheetDistrict;
  const allowed = MOVED_BY_OUTLINE.includes(ruleKey);
  if (moved && res.kind === "area") problems.push(`row ${unit.sourceRow} (${ruleKey}): has no outline but is shown in ${shownDistrict}, not the sheet's ${sheetDistrict}`);
  else if (moved && !allowed) problems.push(`row ${unit.sourceRow} (${ruleKey}): shown in ${shownDistrict}, not the sheet's ${sheetDistrict}; list it in MOVED_BY_OUTLINE only if its outline really lies there`);
  else if (!moved && allowed) problems.push(`row ${unit.sourceRow} (${ruleKey}): listed in MOVED_BY_OUTLINE but not moved`);
}
for (const key of MOVED_BY_OUTLINE) if (!sheet.units.some((u) => `${territoryLabel.get(u.salesTerritoryId)}|${u.blockLabel.trim()}` === key)) problems.push(`MOVED_BY_OUTLINE "${key}" matches no sheet row`);
for (const key of [...Object.keys(ALIASES), ...Object.keys(AREAS_WITHOUT_OUTLINE), ...Object.keys(TOWN_OUTLINES), ...Object.keys(OUTSIDE_STATE)]) {
  if (!usedRules.has(key)) problems.push(`area-mapping.config.ts rule "${key}" matches no sheet row`);
}

// Town outlines (TOWN_OUTLINES): the town's OpenStreetMap outline clipped to the block it lies in, and cut out of that
// block, so the two tile the map without overlapping. Both edges are real outlines; nothing is invented.
const townPolygons = new Map<string, GeoPolygon[]>();
const townCutNotes = new Map<number, string>();
for (const [ruleKey, town] of Object.entries(TOWN_OUTLINES)) {
  const ring = townWays.get(town.osmWay);
  const district = districtByName.get(town.district);
  const within = osmBlocks.filter((b) => b.districtCode === district?.code && matchKey(b.name) === matchKey(town.within));
  if (!ring) {
    problems.push(`${ruleKey}: OpenStreetMap way ${town.osmWay} is not in data/raw/osm (run npm run data:fetch-osm)`);
    continue;
  }
  if (within.length !== 1 || !within[0].complete) {
    problems.push(`${ruleKey}: ${within.length === 1 ? "an incomplete" : within.length === 0 ? "no" : within.length} outline(s) named "${town.within}" in ${town.district}`);
    continue;
  }
  const block = within[0];
  if (block.polygons.some((p) => p.holes.length > 0)) {
    problems.push(`${ruleKey}: ${block.name} has holes; cutting a town out of it is not supported`);
    continue;
  }
  const inside = block.polygons.flatMap((p) => intersectRings(ring, p.outer)).map((outer) => ({ outer, holes: [] }));
  if (inside.length === 0) {
    problems.push(`${ruleKey}: the town outline does not overlap ${block.name}`);
    continue;
  }
  townPolygons.set(town.key, inside);
  block.polygons = block.polygons.flatMap((p) => subtractRing(p, ring));
  townCutNotes.set(block.relationId, `${town.name} is cut out of this outline and shown as its own place`);
}
if (problems.length > 0) {
  console.error(`The sheet could not be mapped completely (${problems.length} problem(s)):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}

// ------------------------------------------------------------------- people --
/**
 * The sheet is typed by hand, so the same person can be written several ways. Names are cleaned in two passes:
 *   1. tidy: spacing collapsed, ALL-CAPS to title case, an accidentally doubled surname dropped ("Alam Alam");
 *   2. within one sales territory: a first name written alone ("Rakesh") becomes the one full name in that territory
 *      that starts with it ("Rakesh Sarkar"), and two spellings one letter apart ("Shibom" / "Shibam Dutta") become the
 *      more frequent one. Different territories are never merged, so namesakes stay separate people.
 * Every correction is printed by the build.
 */
const nameFixes = new Map<string, string>();
/** territory → tidy name → canonical name (sheet-clean.ts) */
const canonical = buildCanonical(
  sheet.units.flatMap((unit) => [...unit.slots, ...(unit.managers ?? [])].flatMap((slot) => slot.names.map((raw) => ({ territory: territoryLabel.get(unit.salesTerritoryId)!, raw })))),
);
function cleanName(raw: string, territory: string): string {
  const tidy = tidyName(raw);
  const name = canonical.get(territory)?.get(tidy) ?? tidy;
  const original = raw.replace(/\s+/g, " ").trim();
  if (name.toLowerCase() !== original.toLowerCase()) nameFixes.set(original, name);
  return name;
}

interface Person {
  role: string;
  slot: number;
  name: string | null;
  vacant: boolean;
}
function peopleOf(unit: (typeof sheet.units)[number], territory: string): Person[] {
  const out: Person[] = [];
  // The working team first, then the managers (role keys from MANAGER_ROLES), each slot as the sheet writes it.
  for (const slot of [...unit.slots, ...(unit.managers ?? [])]) {
    if (slot.status === "vacant") {
      out.push({ role: slot.role, slot: slot.slot, name: null, vacant: true });
      continue;
    }
    for (const raw of slot.names) {
      if (!raw.trim()) continue;
      out.push({ role: slot.role, slot: slot.slot, name: cleanName(raw, territory), vacant: false });
    }
  }
  return out;
}

// -------------------------------------------------------------------- units --
interface MapUnit {
  id: string;
  name: string;
  lgdCode: number;
  district: OsmDistrict;
  block: OsmBlock | null;
  /** For a town (TOWN_OUTLINES): its outline, clipped to its block. */
  townPolygons: GeoPolygon[] | null;
  noGeometryReason: string | null;
  /** For an area (AREAS_WITHOUT_OUTLINE or TOWN_OUTLINES): its key there. */
  areaKey: string | null;
  mappingNotes: string[];
  rows: Array<{ unitId: string; sourceRow: number; blockLabel: string; territory: string; people: Person[] }>;
}
const units = new Map<string, MapUnit>();
/** Each sheet row's cleaned people, for the cross-checks against the summary sheets. */
const peopleByUnit = new Map<string, Person[]>();
const outside: Array<{ sourceRow: number; territory: string; label: string; note: string }> = [];
const cleanLabel = (label: string) => label.replaceAll("–", "-").replace(/\s+/g, " ").trim();
let areaSeq = 0;
const areaIds = new Map<string, string>();

for (const unit of sheet.units) {
  const resolution = resolutions.get(unit.id)!;
  const territory = territoryLabel.get(unit.salesTerritoryId)!;
  if (resolution.kind === "outside") {
    outside.push({ sourceRow: unit.sourceRow, territory, label: unit.blockLabel, note: resolution.note });
    continue;
  }
  let key: string;
  let make: () => MapUnit;
  if (resolution.kind === "outline") {
    const lgd = lgdBlockByRelation.get(resolution.block.relationId) ?? lgdBlockFor(resolution.block);
    key = `osm:${resolution.block.relationId}`;
    make = () => ({
      id: lgd ? lgd.id : `GB-${resolution.block.relationId}`,
      name: "",
      lgdCode: lgd?.lgdCode ?? 0,
      district: districtByCode.get(resolution.block.districtCode)!,
      block: resolution.block,
      townPolygons: null,
      noGeometryReason: null,
      areaKey: null,
      mappingNotes: townCutNotes.has(resolution.block.relationId) ? [townCutNotes.get(resolution.block.relationId)!] : [],
      rows: [],
    });
  } else {
    key = `area:${resolution.key}`;
    if (!areaIds.has(key)) areaIds.set(key, `GU-${++areaSeq}`);
    const town = resolution.town ? townPolygons.get(resolution.key)! : null;
    make = () => ({
      id: areaIds.get(key)!,
      name: resolution.name,
      lgdCode: 0,
      district: resolution.district,
      block: null,
      townPolygons: town,
      noGeometryReason: town ? null : `No outline: ${resolution.note}.`,
      areaKey: resolution.key,
      mappingNotes: [],
      rows: [],
    });
  }
  const target = units.get(key) ?? make();
  units.set(key, target);
  // An area's note is already its "no outline" reason; an outline's mapping rule, or a town's, is a separate map note.
  const note = resolution.kind === "outline" ? resolution.note : resolution.town ? resolution.note : null;
  if (note && !target.mappingNotes.includes(note)) target.mappingNotes.push(note);
  target.rows.push({ unitId: unit.id, sourceRow: unit.sourceRow, blockLabel: cleanLabel(unit.blockLabel), territory, people: peopleOf(unit, territory) });
  peopleByUnit.set(unit.id, target.rows.at(-1)!.people);
}

/** The LGD block for an outline the workspace build did not link: same district and the same name key. */
function lgdBlockFor(block: OsmBlock) {
  const lgdDistrict = [...lgdDistrictByName.values()].find((d) => d.lgdCode === block.districtCode);
  const key = matchKey(block.name);
  const found = lgdBlocks.filter((f) => f.districtId === lgdDistrict?.id && matchKey(f.name) === key);
  return found.length === 1 ? found[0] : undefined;
}

// Names: an outline's name is the sheet's own label(s) for it, so the map speaks the sheet's language.
for (const unit of units.values()) {
  if (unit.block) {
    const labels = [...new Set(unit.rows.map((r) => r.blockLabel))];
    const merged = labels.filter((l, i) => labels.findIndex((m) => matchKey(m) === matchKey(l)) === i);
    unit.name = placeName(merged.join(" / "));
  } else {
    unit.name = placeName(unit.name);
  }
}
// IDs must be unique (an LGD code reused by two outlines would be a data error).
const seenIds = new Set<string>();
for (const unit of units.values()) {
  if (seenIds.has(unit.id)) throw new Error(`Duplicate unit ID ${unit.id}`);
  seenIds.add(unit.id);
}

// ------------------------------------------------------------------ encode --
interface Encoded {
  shape: BoundaryShape;
  summary: { bbox: [number, number, number, number]; anchor: [number, number] | null; vertices: number };
}
function encode(featureId: string, polygons: GeoPolygon[]): Encoded {
  const encoded = encodeShape(polygons, TOLERANCE_DEGREES);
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
  };
}

const districtFeature = (d: OsmDistrict) => lgdDistrictByName.get(d.name)!;
const encodedDistricts = new Map(districts.map((d) => [d.name, encode(districtFeature(d).id, d.polygons)]));
const encodedUnits = new Map<string, Encoded>();
for (const unit of units.values()) {
  const polygons = unit.block?.polygons ?? unit.townPolygons;
  if (polygons) encodedUnits.set(unit.id, encode(unit.id, polygons));
}

// ------------------------------------------------------------------- output --
const sortedUnits = [...units.values()].sort((a, b) => a.district.name.localeCompare(b.district.name) || a.name.localeCompare(b.name));
// Headcounts are the working team only (ASM, Primary, Secondary, DSO); managers are listed, never counted.
const namedCount = (rows: MapUnit["rows"]) => rows.reduce((n, r) => n + r.people.filter((p) => !p.vacant && isWorkRole(p.role)).length, 0);
const namesOf = (rows: MapUnit["rows"], keep: (role: string) => boolean) => new Set(rows.flatMap((r) => r.people.filter((p) => p.name && keep(p.role)).map((p) => p.name!.toLowerCase())));
const staffOf = (rows: MapUnit["rows"]) => namesOf(rows, isWorkRole).size;
const vacanciesOf = (rows: MapUnit["rows"]) => rows.reduce((n, r) => n + r.people.filter((p) => p.vacant && isWorkRole(p.role)).length, 0);

const outBlocks = sortedUnits.map((unit) => {
  const sheetRows = unit.rows.map((r) => `row ${r.sourceRow}`).join(", ");
  const reason =
    unit.rows.length === 1
      ? `From the team sheet (${sheetRows}).`
      : `From the team sheet: ${unit.rows.length} rows list this place (${sheetRows}); each is shown as its own team.`;
  return {
    id: unit.id,
    name: unit.name,
    lgdCode: unit.lgdCode,
    districtId: districtFeature(unit.district).id,
    state: namedCount(unit.rows) > 0 ? ("represented" as const) : ("unresolved" as const),
    reason: unit.mappingNotes.length ? `${reason} Map note: ${unit.mappingNotes.join("; ")}.` : reason,
    contested: false,
    // How an uploaded sheet finds this place again (src/features/globe/roster/sheet-import.server.ts). Server only.
    placement: {
      keys: [...new Set([...(unit.block ? [matchKey(unit.block.name)] : []), matchKey(unit.name), ...unit.rows.map((r) => matchKey(r.blockLabel))])],
      areaKey: unit.areaKey,
    },
    staff: staffOf(unit.rows),
    roleCounts: Object.fromEntries(
      ["ASM", "PRIMARY", "SECONDARY", "DSO"].map((role) => [role, new Set(unit.rows.flatMap((r) => r.people.filter((p) => p.name && p.role === role).map((p) => p.name!.toLowerCase()))).size]),
    ) as Record<"ASM" | "PRIMARY" | "SECONDARY" | "DSO", number>,
    fieldStaff: namesOf(unit.rows, (role) => isWorkRole(role) && role !== "ASM").size,
    vacancies: vacanciesOf(unit.rows),
    records: unit.rows.map((r) => ({
      unitId: r.unitId,
      sourceRow: r.sourceRow,
      blockLabel: r.blockLabel,
      territory: r.territory,
      people: r.people,
      namedPeople: r.people.filter((p) => !p.vacant).length,
    })),
    geometry: encodedUnits.get(unit.id)?.summary ?? null,
    noGeometryReason: unit.noGeometryReason,
  };
});

const outDistricts = districts
  .map((d) => {
    const mine = outBlocks.filter((b) => b.districtId === districtFeature(d).id);
    const represented = mine.filter((b) => b.state === "represented");
    const rows = mine.flatMap((b) => b.records);
    return {
      id: districtFeature(d).id,
      name: d.name,
      lgdCode: d.code,
      state: represented.length > 0 ? ("represented" as const) : ("unresolved" as const),
      reason: mine.length ? `${mine.length} ${mine.length === 1 ? "place" : "places"} from the team sheet.` : "The team sheet lists no place in this district.",
      blockCount: mine.length,
      staff: new Set(rows.flatMap((r) => r.people.filter((p) => p.name && isWorkRole(p.role)).map((p) => p.name!.toLowerCase()))).size,
      vacancies: rows.reduce((n, r) => n + r.people.filter((p) => p.vacant && isWorkRole(p.role)).length, 0),
      representedBlockCount: represented.length,
      drawnBlockCount: mine.filter((b) => b.geometry).length,
      geometry: encodedDistricts.get(d.name)!.summary,
      noGeometryReason: null,
    };
  })
  .sort((a, b) => a.name.localeCompare(b.name));

const shapes: BoundaryShape[] = [
  ...outDistricts.map((d) => encodedDistricts.get(d.name)!.shape),
  ...outBlocks.filter((b) => b.geometry).map((b) => encodedUnits.get(b.id)!.shape),
];
const DATASET_ID = "globe-area-mapping";
const globeLayer = {
  meta: {
    datasetId: DATASET_ID,
    kind: GLOBE_LAYER_KIND,
    title: "District and block outlines for the places in the team sheet (OpenStreetMap, community-sourced)",
    source: "OpenStreetMap via the public Overpass API (admin_level 5 and 6 boundary relations)",
    licence: "Open Database Licence (ODbL) 1.0",
    attribution: "© OpenStreetMap contributors",
    snapshots: [...snapshots].sort(),
    retrievedAt,
    projection: "Spherical Mercator, scaled by 1e4 to integers; y points down",
    simplificationDegrees: TOLERANCE_DEGREES,
    status: STATUS,
    counts: { shapes: shapes.length, districts: outDistricts.length, blocks: shapes.length - outDistricts.length },
  },
  viewBox: unionViewBox(shapes.map((s) => s.bbox)),
  shapes,
};
const layerBytes = Buffer.from(JSON.stringify(globeLayer), "utf8");

const boxes = outDistricts.map((d) => d.geometry.bbox);
const stateBbox: [number, number, number, number] = [
  Math.min(...boxes.map((b) => b[0])),
  Math.min(...boxes.map((b) => b[1])),
  Math.max(...boxes.map((b) => b[2])),
  Math.max(...boxes.map((b) => b[3])),
];
const people = new Set(outBlocks.flatMap((b) => b.records.flatMap((r) => r.people.filter((p) => p.name && isWorkRole(p.role)).map((p) => p.name!.toLowerCase()))));
const managers = new Set(outBlocks.flatMap((b) => b.records.flatMap((r) => r.people.filter((p) => p.name && isManager(p.role)).map((p) => p.name!.toLowerCase()))));
const counts = {
  districts: outDistricts.length,
  districtsDrawn: outDistricts.length,
  districtsRepresented: outDistricts.filter((d) => d.state === "represented").length,
  blocks: outBlocks.length,
  blocksDrawn: outBlocks.filter((b) => b.geometry).length,
  blocksRepresented: outBlocks.filter((b) => b.state === "represented").length,
  blocksRepresentedAndDrawn: outBlocks.filter((b) => b.state === "represented" && b.geometry).length,
  blocksNoRepresentativeConfirmed: 0,
  blocksUnresolved: outBlocks.filter((b) => b.state === "unresolved").length,
  blocksContested: 0,
  shapesRejected: 0,
  parentFailures: 0,
  duplicateShapes: 0,
};

/** How many field staff (not ASMs) cover 1, 2, 3, ... places: index = number of places, value = people. Counts only. */
function spreadOf(blocks: typeof outBlocks): number[] {
  const places = new Map<string, number>();
  for (const b of blocks) {
    const here = new Set(b.records.flatMap((r) => r.people.filter((p) => p.name && isWorkRole(p.role) && p.role !== "ASM").map((p) => p.name!.toLowerCase())));
    for (const name of here) places.set(name, (places.get(name) ?? 0) + 1);
  }
  const out: number[] = [];
  for (const n of places.values()) out[n] = (out[n] ?? 0) + 1;
  return Array.from(out, (v) => v ?? 0);
}

const manifest = {
  meta: {
    schema: 2,
    generatedAt: new Date().toISOString(),
    inputs: {
      [workbookSpec.file]: { sha256: workbookSha, kind: "area-mapping-sheet" },
      ...Object.fromEntries(Object.entries(rawSha).map(([file, sha]) => [`osm/${file}`, { sha256: sha }])),
      [GLOBE_LAYER_FILE]: { sha256: createHash("sha256").update(layerBytes).digest("hex"), datasetId: DATASET_ID, kind: GLOBE_LAYER_KIND, shapes: shapes.length },
    },
    crs: "Bounding boxes and anchors are WGS84 degrees. Outline path data (served separately) is in the layer's planar coordinates.",
    layerSource: globeLayer.meta.source,
    licence: globeLayer.meta.licence,
    attribution: globeLayer.meta.attribution,
    snapshots: globeLayer.meta.snapshots,
    status: STATUS,
    colourRule: {
      district: "blue: the team sheet lists at least one place in the district",
      block: "orange: a place from the team sheet, with its team",
    },
    counts,
    sheet: { rows: sheet.units.length, mappedRows: sheet.units.length - outside.length, staff: people.size, managers: managers.size, spread: spreadOf(outBlocks) },
  },
  state: {
    id: "WB",
    name: "West Bengal",
    bbox: stateBbox,
    centre: [Math.round(((stateBbox[0] + stateBbox[2]) / 2) * 1e5) / 1e5, Math.round(((stateBbox[1] + stateBbox[3]) / 2) * 1e5) / 1e5],
    basis: "Union of the district outline bounding boxes.",
  },
  districts: outDistricts,
  blocks: outBlocks,
  rejected: [],
};

// ------------------------------------------------------------------- report --
const byRule = { automatic: 0, alias: 0 };
for (const r of resolutions.values()) if (r.kind === "outline") byRule[r.rule]++;
console.log(`Sheet: ${workbookSpec.file} ("${sheet.sheetName}", ${sheet.layout} layout), ${sheet.units.length} rows, ${people.size} distinct people in the working team, ${managers.size} managers.`);
console.log(`  ${byRule.automatic} rows matched an outline by name, ${byRule.alias} by a reviewed alias,`);
console.log(
  `  ${[...resolutions.values()].filter((r) => r.kind === "area" && !r.town).length} rows are areas without an outline, ` +
    `${[...resolutions.values()].filter((r) => r.kind === "area" && r.town).length} towns drawn from their OpenStreetMap outline, ${outside.length} outside West Bengal.`,
);
console.log(`Map: ${counts.districts} districts, ${counts.blocks} places (${counts.blocksDrawn} with an outline, ${counts.blocks - counts.blocksDrawn} without).`);
for (const d of outDistricts) console.log(`  ${d.name.padEnd(20)} ${String(d.blockCount).padStart(3)} places, ${d.drawnBlockCount} drawn`);
const multi = outBlocks.filter((b) => b.records.length > 1);
if (multi.length) console.log(`Places listed by more than one sheet row: ${multi.map((b) => `${b.name} (${b.records.map((r) => r.territory).join(" + ")})`).join("; ")}`);
if (outside.length) console.log(`Not drawn (outside West Bengal): ${outside.map((o) => `row ${o.sourceRow} ${o.territory} / ${o.label}`).join("; ")}`);
console.log(`Name corrections (beyond capitalisation): ${[...nameFixes].filter(([a, b]) => a.toLowerCase() !== b.toLowerCase() && tidyName(a) !== b || a.split(" ").length !== b.split(" ").length).map(([a, b]) => `${a} -> ${b}`).join("; ") || "none"}`);
const renamed = sortedUnits.filter((u) => u.rows.some((r) => matchKey(r.blockLabel) !== matchKey(u.name)));
console.log(`Place name corrections: ${renamed.map((u) => `${[...new Set(u.rows.map((r) => r.blockLabel))].join(" + ")} -> ${u.name}`).join("; ")}`);
const staffBins = new Map<number, number>();
for (const b of outBlocks) staffBins.set(b.staff, (staffBins.get(b.staff) ?? 0) + 1);
console.log(`People per place: ${[...staffBins].sort((a, b) => a[0] - b[0]).map(([k, v]) => `${k}:${v}`).join(" ")}`);
console.log(`People per district: ${outDistricts.map((d) => `${d.name} ${d.staff}/${d.blockCount}`).join(", ")}`);
const unmatchedOutlines = osmBlocks.filter((b) => ![...units.values()].some((u) => u.block?.relationId === b.relationId) && districtByCode.has(b.districtCode));
console.log(`Map blocks the sheet does not list (drawn as district background only): ${unmatchedOutlines.map((b) => `${b.name} (${districtByCode.get(b.districtCode)!.name})`).join(", ") || "none"}`);

// ---------------------------------------------------------- cross-checks --
// The designation workbook's summary sheets against its block sheet. Printed, never fatal: the block sheet is the truth.
if (sheet.layout === "designation") {
  const notes: string[] = [];
  // Every row's people, outside West Bengal too (the summary sheets list those rows as well).
  const rowPeople = new Map(sheet.units.map((u) => [u.id, peopleByUnit.get(u.id) ?? peopleOf(u, territoryLabel.get(u.salesTerritoryId)!)]));
  // 1. Each row's own "No. of Team Members in Block" against its filled cells, as the sheet counts them: every name
  //    and every "Vacant", managers included, a person listed in two posts counted twice.
  for (const unit of sheet.units) {
    const declared = sheet.memberCounts[unit.id];
    if (declared === undefined) continue;
    const counted = rowPeople.get(unit.id)!.length;
    if (declared !== counted) notes.push(`row ${unit.sourceRow} ${territoryLabel.get(unit.salesTerritoryId)} / ${unit.blockLabel.trim()}: the sheet says ${declared} team members, the row has ${counted} filled posts`);
  }
  // 2. "Person wise Mapping": each person's blocks in a district against the blocks the block sheet lists them in.
  const blocksOf = new Map<string, Set<string>>();
  for (const unit of sheet.units) {
    const territory = territoryLabel.get(unit.salesTerritoryId)!;
    for (const p of rowPeople.get(unit.id)!) {
      if (!p.name) continue;
      const key = `${territory.toLowerCase()}|${p.name.toLowerCase()}`;
      blocksOf.set(key, (blocksOf.get(key) ?? new Set()).add(matchKey(unit.blockLabel)));
    }
  }
  const listed = new Map<string, Set<string>>();
  for (const row of sheet.personRows) {
    const name = cleanName(row.name, row.territory);
    const key = `${row.territory.trim().toLowerCase()}|${name.toLowerCase()}`;
    const want = listed.get(key) ?? new Set<string>();
    for (const b of row.blocks) want.add(matchKey(b));
    listed.set(key, want);
    if (row.blockCount && row.blockCount !== row.blocks.length) notes.push(`Person wise row ${row.sourceRow} (${row.name}): count ${row.blockCount}, ${row.blocks.length} blocks named`);
  }
  for (const [key, want] of listed) {
    const got = blocksOf.get(key) ?? new Set<string>();
    const missing = [...want].filter((b) => !got.has(b));
    const extra = [...got].filter((b) => !want.has(b));
    if (missing.length || extra.length) notes.push(`Person wise ${key}: ${missing.length ? `${missing.length} block(s) not in the block sheet` : ""}${missing.length && extra.length ? "; " : ""}${extra.length ? `${extra.length} block sheet block(s) not listed` : ""}`);
  }
  for (const key of blocksOf.keys()) if (sheet.personRows.length && !listed.has(key)) notes.push(`Person wise has no row for ${key}`);
  // 3. "District wise Mapping": blocks per district.
  for (const row of sheet.districtRows) {
    const t = sheet.salesTerritories.find((x) => x.label.trim().toLowerCase() === row.territory.trim().toLowerCase());
    if (!t) notes.push(`District wise row ${row.sourceRow}: "${row.territory}" is not in the block sheet`);
    else if (t.unitIds.length !== row.blocks) notes.push(`District wise ${row.territory}: ${row.blocks} blocks, the block sheet lists ${t.unitIds.length}`);
  }
  console.log(`Cross-checks against the summary sheets: ${notes.length ? `${notes.length} difference(s)` : "they agree with the block sheet"}.`);
  for (const n of notes) console.log(`  - ${n}`);
}

if (!CHECK_ONLY) {
  await writeFile(path.join(GENERATED, GLOBE_LAYER_FILE), layerBytes);
  await writeFile(path.join(GENERATED, "globe-overlay.json"), JSON.stringify(manifest));
  console.log(`wrote data/generated/${GLOBE_LAYER_FILE} (${layerBytes.length} bytes) and data/generated/globe-overlay.json`);
}
