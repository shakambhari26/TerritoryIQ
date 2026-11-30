/**
 * Domain types for the territory prototype.
 *
 * Four things are kept apart and never merged by a join on a label:
 *   1. the company's sales territories and the workbook rows that list blocks
 *      under them (`SalesTerritory`, `TerritoryUnit`);
 *   2. official geographic units from the Local Government Directory
 *      (`GeoFeature`);
 *   3. the explicit, reviewable link between the two (`CrosswalkEntry`);
 *   4. boundary geometry from an external source (see `BoundaryLayer`).
 *
 * The workbook's `DISTRICT` column is a sales-territory label (B-23). It is
 * carried on `SalesTerritory.label` and is never an input to geographic
 * matching.
 */

// ---------------------------------------------------------------- staffing --

export type StaffRole = "ASM" | "PRIMARY" | "SECONDARY" | "DSO";

export const STAFF_ROLES: readonly StaffRole[] = [
  "ASM",
  "PRIMARY",
  "SECONDARY",
  "DSO",
];

/** Slots per role in the workbook layout (columns C to N). */
export const ROLE_CAPACITY: Readonly<Record<StaffRole, number>> = {
  ASM: 1,
  PRIMARY: 3,
  SECONDARY: 5,
  DSO: 3,
};

export const ROLE_LABEL: Readonly<Record<StaffRole, string>> = {
  ASM: "ASM",
  PRIMARY: "Primary",
  SECONDARY: "Secondary",
  DSO: "DSO",
};

/**
 * `named`: a person is listed. `vacant`: the workbook (or a local change)
 * says `Vacant`. A blank slot is not stored; blank never means vacant.
 */
export type SlotStatus = "named" | "vacant";

export interface StaffSlot {
  role: StaffRole;
  /** 1-based position within the role. */
  slot: number;
  status: SlotStatus;
  /** Trimmed names. Two for an ASM cell written `A / B`; empty when vacant. */
  names: string[];
}

export type UnitFlag =
  /** The ASM cell names two people separated by `/` (meaning undecided, B-21). */
  | "asm-two-names"
  /** The block label contains an en dash. */
  | "label-en-dash"
  /** The block label contains a non-breaking space. */
  | "label-nbsp"
  /** One or more slot cells hold only whitespace (treated as blank). */
  | "whitespace-only-cells";

/**
 * A manager the team sheet lists over a place (GM, DGM, AGM, Consultant, …: see MANAGER_ROLES in
 * features/globe/staffing.ts). Shown, never counted in a headcount, so kept apart from `slots`.
 */
export interface ManagerSlot {
  /** A manager role key, e.g. `GM`. */
  role: string;
  /** 1-based position within the role (GM 1, GM 2). */
  slot: number;
  status: SlotStatus;
  names: string[];
}

export interface TerritoryUnit {
  /** Internal ID, e.g. `TU-001`. Stable across re-reads of the same workbook. */
  id: string;
  /** Workbook row number. */
  sourceRow: number;
  salesTerritoryId: string;
  /** Block or area label exactly as written (not trimmed or normalised). */
  blockLabel: string;
  /** Non-blank slots of the working team (ASM, Primary, Secondary, DSO). Absent slots are blank. */
  slots: StaffSlot[];
  /** Managers listed for this row (team sheets with designations only). */
  managers?: ManagerSlot[];
  flags: UnitFlag[];
}

export interface SalesTerritory {
  /** Internal ID, e.g. `ST-01`. */
  id: string;
  /** The workbook `DISTRICT` label, verbatim. Context only; see B-23. */
  label: string;
  unitIds: string[];
}

// --------------------------------------------------------------- geography --

export type GeoKind = "district" | "block";

export interface GeoFeature {
  /** Internal ID: `GD-<LGD district code>` or `GB-<LGD block code>`. */
  id: string;
  kind: GeoKind;
  /** Official LGD code. */
  lgdCode: number;
  /** Official name exactly as the LGD report prints it. */
  name: string;
  /** Parent district feature for a block; null for a district. */
  districtId: string | null;
  /** Number of village rows the LGD block report lists (blocks only). */
  villageRows: number | null;
  /** Link to a boundary source feature, if one was justified. */
  boundary: BoundaryLink | null;
  /** Why no boundary is available, when `boundary` is null. */
  boundaryGap: string | null;
}

export interface BoundaryLink {
  source: "osm";
  /** OpenStreetMap relation ID, when the source records one (the globe's validated outlines do not). */
  relationId: number | null;
  /** Name carried by the source feature. */
  sourceName: string;
  /** How the source feature was tied to the official unit. */
  basis: "lgd-district-code" | "name-and-district-containment" | "globe-validated-outline";
}

export type MatchTier = "T1" | "T2" | "T3" | "T4";

export interface FeatureCandidate {
  featureId: string;
  tier: MatchTier;
  /** Similarity score for T4 candidates, otherwise null. */
  score: number | null;
}

/**
 * How far a workbook row's block label is linked to official geography.
 *   provisional: exactly one exact-name candidate block, unreviewed;
 *   ambiguous:   several exact-name candidates, or a district-type match;
 *   weak:        only structural or spelling-variant candidates;
 *   none:        no candidate at any tier.
 */
export type LinkStatus = "provisional" | "ambiguous" | "weak" | "none";

export type ReviewStatus = "open" | "confirmed" | "held" | "excluded";

export interface CrosswalkEntry {
  unitId: string;
  status: LinkStatus;
  /** The one official feature the row is linked to; set only when `provisional`. */
  featureId: string | null;
  /** Every plausible candidate, none selected unless `featureId` is set. */
  candidates: FeatureCandidate[];
  /** Plain-language justification, or the reason there is no link. */
  reason: string;
}

// ----------------------------------------------------------- allocation ----

/**
 * The four allocation states kept distinct (requester preference, B-28).
 * Missing data never becomes `confirmed_unallocated`.
 */
export type AllocationState =
  | "allocated"
  | "confirmed_unallocated"
  | "missing"
  | "conflicting";

export const ALLOCATION_STATES: readonly AllocationState[] = [
  "allocated",
  "confirmed_unallocated",
  "missing",
  "conflicting",
];

export const ALLOCATION_STATE_LABEL: Readonly<Record<AllocationState, string>> =
  {
    allocated: "Allocated",
    confirmed_unallocated: "Confirmed unallocated",
    missing: "Missing / unverified",
    conflicting: "Conflicting data",
  };

// -------------------------------------------------------------- dataset ----

export interface SourceFileRecord {
  file: string;
  sha256: string;
  bytes: number;
}

export interface DatasetMeta {
  generatedAt: string;
  workbook: SourceFileRecord & { dataRows: number };
  lgdDistricts: SourceFileRecord & { reportGenerated: string };
  lgdBlocks: SourceFileRecord & { reportGenerated: string; villageRows: number };
  /**
   * Where the rows and places came from. `globe-team`: the team in force on the Globe (the area-mapping build with the
   * newest saved team version applied), so the Workspace and Overview show exactly what the Globe shows. Rows that share
   * a place are combined there, as on the Globe, and are not a conflict.
   */
  source?: GlobeTeamSource;
  /** How the crosswalk was produced, so counts can be reproduced. */
  matching: {
    protocol: string;
    exactTierRows: number;
    provisionalRows: number;
    ambiguousRows: number;
    weakRows: number;
    noneRows: number;
  };
}

export interface GlobeTeamSource {
  kind: "globe-team";
  /** The saved team version in force; 0 = as built from the area-mapping sheet. */
  teamVersion: number;
  /** When that version was saved (null for the sheet as built). */
  teamSavedAt: string | null;
  /** What that version changed, in words (null for the sheet as built). */
  teamSummary: string | null;
  /** When the area-mapping build ran. */
  builtAt: string;
  /** Rows in the sheet, and how many of them are placed on the map. */
  sheetRows: number;
  placedRows: number;
}

export interface TerritoryDataset {
  meta: DatasetMeta;
  salesTerritories: SalesTerritory[];
  units: TerritoryUnit[];
  features: GeoFeature[];
  crosswalk: CrosswalkEntry[];
}

// ------------------------------------------------------------- boundary ----

export interface BoundaryShape {
  /** `GeoFeature.id` this shape draws. */
  featureId: string;
  /** SVG path data in the layer's planar coordinates. */
  d: string;
  /** Bounding box [minX, minY, maxX, maxY] in the same coordinates. */
  bbox: [number, number, number, number];
  /**
   * Label position [x, y, r]: a point inside the drawn shape and the radius of the largest circle around it
   * that fits. It positions text only. Optional so a layer built before it existed still loads; the map then
   * falls back to the middle of the bounding box.
   */
  anchor?: [number, number, number];
}

export interface BoundaryLayerMeta {
  datasetId: string;
  title: string;
  source: string;
  licence: string;
  attribution: string;
  /** Overpass `timestamp_osm_base` values of the extracts, ISO 8601. */
  snapshots: string[];
  retrievedAt: string;
  /** SHA-256 of each raw extract, by file name. */
  rawSha256: Record<string, string>;
  projection: string;
  simplificationDegrees: number;
  status: string;
}

export interface BoundaryLayer {
  meta: BoundaryLayerMeta;
  /** [minX, minY, width, height] of everything the layer draws. */
  viewBox: [number, number, number, number];
  shapes: BoundaryShape[];
}

// -------------------------------------------------------------- selection --

export type Selection =
  | { kind: "unit"; id: string }
  | { kind: "feature"; id: string }
  | { kind: "territory"; id: string }
  | null;
