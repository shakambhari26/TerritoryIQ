/**
 * The Workspace and the Overview show the same team as the Globe. This turns the globe's team in force (the area-mapping
 * build with the newest saved team version applied: features/globe/team-data.server.ts) into the territory dataset the
 * Workspace's map, lists and search are built on:
 *
 *   places     the globe's districts and places (blocks, and the town areas the sheet lists), with the globe's IDs
 *   rows       each sheet row the globe placed, linked to the one place the globe put it on
 *   people     the globe's people, slot by slot, names as the globe cleaned them; managers (GM, DGM, AGM, ...) apart,
 *              in `managers`, so they are listed but never counted (features/globe/staffing.ts MANAGER_ROLES)
 *   outlines   a place has one when the globe has a validated outline for it (/geo/globe-boundaries.json draws it)
 *
 * Nothing is matched again here: where a row sits is the globe's decision, so the two pages can never disagree. Pure,
 * and it holds names, so it is a server module (only dataset.server.ts imports it; the Workspace page is the one page
 * that sends names to the browser).
 */

import type { ServerManifest, ServerRecord } from "../globe/server-types.ts";
import {
  STAFF_ROLES,
  type CrosswalkEntry,
  type ManagerSlot,
  type GeoFeature,
  type SalesTerritory,
  type StaffRole,
  type StaffSlot,
  type TerritoryDataset,
  type TerritoryUnit,
} from "./types.ts";

export interface TeamVersionInfo {
  id: number;
  createdAt: string;
  summary: string;
}

/** The team sheet the globe was built from, as its build recorded it (the input of kind "area-mapping-sheet"). */
const sheetFileOf = (server: ServerManifest) => Object.entries(server.meta.inputs).find(([, input]) => input.kind === "area-mapping-sheet")?.[0] ?? "Team sheet";
const isRole = (role: string): role is StaffRole => (STAFF_ROLES as readonly string[]).includes(role);

/**
 * A row's sheet row number: as the build recorded it, or for older saved versions TU-123 = sheet row 124 (a sheet whose
 * header is row 1). A row added in the app (TU-M-…) has no sheet row: 0.
 */
export function sheetRowOf(unitId: string, recorded?: number): number {
  if (typeof recorded === "number" && recorded > 0) return recorded;
  const match = /^TU-(\d+)$/.exec(unitId);
  return match ? Number(match[1]) + 1 : 0;
}

/** The row's managers, one slot per role and position. */
function managersOf(record: ServerRecord): ManagerSlot[] {
  const bySlot = new Map<string, ManagerSlot>();
  for (const person of record.people) {
    // Every role that is not a working role (ASM, Primary, Secondary, DSO) is a manager's.
    if (isRole(person.role)) continue;
    const key = `${person.role}:${person.slot}`;
    const slot = bySlot.get(key) ?? { role: person.role, slot: person.slot, status: "vacant" as const, names: [] };
    if (!person.vacant && person.name) {
      slot.status = "named";
      if (!slot.names.includes(person.name)) slot.names.push(person.name);
    }
    bySlot.set(key, slot);
  }
  // Sheet order; people.ts orders managers by seniority for display.
  return [...bySlot.values()];
}

/** One slot per role and position, as the Workspace lists them; an ASM cell with two names keeps both. */
function slotsOf(record: ServerRecord): StaffSlot[] {
  const bySlot = new Map<string, StaffSlot>();
  for (const person of record.people) {
    if (!isRole(person.role)) continue;
    const key = `${person.role}:${person.slot}`;
    const slot = bySlot.get(key) ?? { role: person.role, slot: person.slot, status: "vacant" as const, names: [] };
    if (!person.vacant && person.name) {
      slot.status = "named";
      if (!slot.names.includes(person.name)) slot.names.push(person.name);
    }
    bySlot.set(key, slot);
  }
  return [...bySlot.values()].sort((a, b) => STAFF_ROLES.indexOf(a.role) - STAFF_ROLES.indexOf(b.role) || a.slot - b.slot);
}

export function datasetFromGlobe(server: ServerManifest, version: TeamVersionInfo | null): TerritoryDataset {
  const features: GeoFeature[] = [];
  for (const district of server.districts) {
    features.push({
      id: district.id,
      kind: "district",
      lgdCode: district.lgdCode,
      name: district.name,
      districtId: null,
      villageRows: null,
      boundary: district.geometry ? { source: "osm", relationId: null, sourceName: district.name, basis: "globe-validated-outline" } : null,
      boundaryGap: district.geometry ? null : "The Globe has no outline for this district.",
    });
  }
  for (const block of server.blocks) {
    features.push({
      id: block.id,
      kind: "block",
      lgdCode: block.lgdCode,
      name: block.name,
      districtId: block.districtId,
      villageRows: null,
      boundary: block.geometry ? { source: "osm", relationId: null, sourceName: block.name, basis: "globe-validated-outline" } : null,
      boundaryGap: block.geometry ? null : (block.noGeometryReason ?? "The Globe has no outline for this place."),
    });
  }

  // Rows in sheet order, each on the place the globe put it on; rows added on the Globe (no sheet row) come last.
  const order = (record: ServerRecord) => sheetRowOf(record.unitId, record.sourceRow) || Number.MAX_SAFE_INTEGER;
  const placed = server.blocks
    .flatMap((block) => block.records.map((record) => ({ block, record })))
    .sort((a, b) => order(a.record) - order(b.record) || a.record.unitId.localeCompare(b.record.unitId));

  // Sales territories (the sheet's DISTRICT column), numbered in the order the sheet first lists them.
  const territoryByLabel = new Map<string, SalesTerritory>();
  const units: TerritoryUnit[] = [];
  const crosswalk: CrosswalkEntry[] = [];
  for (const { block, record } of placed) {
    const label = record.territory.trim() || "Not given in the sheet";
    let territory = territoryByLabel.get(label);
    if (!territory) {
      territory = { id: `ST-${String(territoryByLabel.size + 1).padStart(2, "0")}`, label, unitIds: [] };
      territoryByLabel.set(label, territory);
    }
    territory.unitIds.push(record.unitId);
    units.push({
      id: record.unitId,
      sourceRow: sheetRowOf(record.unitId, record.sourceRow),
      salesTerritoryId: territory.id,
      blockLabel: record.blockLabel.trim() || block.name,
      slots: slotsOf(record),
      managers: managersOf(record),
      flags: [],
    });
    crosswalk.push({
      unitId: record.unitId,
      status: "provisional",
      featureId: block.id,
      candidates: [{ featureId: block.id, tier: "T1", score: null }],
      reason: block.reason,
    });
  }

  const sheet = server.meta.sheet;
  const sheetFile = sheetFileOf(server);
  const sheetSha = server.meta.inputs[sheetFile]?.sha256 ?? "";
  const protocol = "Placed on the map by the Globe (scripts/globe/build-area-map.mts), with the team changes saved on the Globe applied.";
  return {
    meta: {
      generatedAt: server.meta.generatedAt,
      source: {
        kind: "globe-team",
        teamVersion: version?.id ?? 0,
        teamSavedAt: version?.createdAt ?? null,
        teamSummary: version?.summary ?? null,
        builtAt: server.meta.generatedAt,
        sheetRows: sheet?.rows ?? units.length,
        placedRows: units.length,
      },
      workbook: { file: sheetFile, sha256: sheetSha, bytes: 0, dataRows: sheet?.rows ?? units.length },
      // The globe's places come with the globe build; these two records say so instead of naming the older LGD reports.
      lgdDistricts: { file: "Globe places (area-mapping build)", sha256: sheetSha, bytes: 0, reportGenerated: server.meta.generatedAt.slice(0, 10) },
      lgdBlocks: { file: "Globe places (area-mapping build)", sha256: sheetSha, bytes: 0, reportGenerated: server.meta.generatedAt.slice(0, 10), villageRows: 0 },
      matching: { protocol, exactTierRows: units.length, provisionalRows: units.length, ambiguousRows: 0, weakRows: 0, noneRows: 0 },
    },
    salesTerritories: [...territoryByLabel.values()],
    units,
    features,
    crosswalk,
  };
}
