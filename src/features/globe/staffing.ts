/**
 * Staffing on the globe: how many people work in a place, as a colour, so management can see where to hire.
 *
 * One scale for every level. A block is coloured by the number of distinct people working in it; a district by the
 * average of its blocks (so a district with many blocks is not "well staffed" just because it is big). Pure.
 */

import type { GlobeManifest, ManifestBlock, ManifestDistrict } from "./types";

/** How one outline is painted (the renderer's FeaturePaint, declared here so this module does not import the renderer). */
export interface FeaturePaint {
  fill: string;
  fillOpacity: number;
  edgeScale: number;
  muted: boolean;
}

export interface StaffBand {
  key: "low" | "few" | "good" | "many";
  /** People per block, from (inclusive). */
  from: number;
  label: string;
  colour: string;
}

/** Lowest first. A value belongs to the last band whose `from` it reaches. */
export const STAFF_BANDS: readonly StaffBand[] = [
  // Warm = short of people, cool = well staffed; stepped in lightness too. Validated colour-blind safe with the dataviz
  // validator (adjacent CVD ΔE ≥ 18); always shown with a text label.
  { key: "low", from: 0, label: "1–2 people · hire here", colour: "#c62828" },
  { key: "few", from: 2.5, label: "3 people", colour: "#eb8c3f" },
  { key: "good", from: 3.5, label: "4 people", colour: "#5598e7" },
  { key: "many", from: 4.5, label: "5 or more people", colour: "#184f95" },
];

/** Grey for a district the sheet does not list. */
export const NOT_IN_SHEET = "#8796b0";

export function bandFor(peoplePerBlock: number): StaffBand {
  let band = STAFF_BANDS[0];
  for (const candidate of STAFF_BANDS) if (peoplePerBlock >= candidate.from) band = candidate;
  return band;
}

/** Average people per block in a district, or null when the sheet lists no block there. */
export function districtAverage(district: ManifestDistrict, blocks: readonly ManifestBlock[]): number | null {
  const mine = blocks.filter((b) => b.districtId === district.id);
  return mine.length ? mine.reduce((n, b) => n + b.staff, 0) / mine.length : null;
}

/**
 * The working team of a place: the people counted in its headcount and colour. Team edits on the Globe are for these.
 */
export const WORK_ROLES = ["ASM", "PRIMARY", "SECONDARY", "DSO"] as const;
/**
 * Managers the team sheet lists over a place (most senior first). They are shown with their title wherever people are
 * listed, but they are NOT counted in a place's headcount or colour: they oversee whole districts, and counting them
 * would hide where field staff are short (user's decision, 2026-11-25).
 */
export const MANAGER_ROLES = [
  "CONSULTANT",
  "GM",
  "SR_DGM",
  "DGM",
  "AGM",
  "SR_MANAGER",
  "SR_ASM",
  "MANAGER_PRIMARY",
  "DY_MANAGER_PRIMARY",
  "MANAGER_SECONDARY",
  "DY_MANAGER_SECONDARY",
] as const;
export type ManagerRole = (typeof MANAGER_ROLES)[number];
export const isManager = (role: string): boolean => (MANAGER_ROLES as readonly string[]).includes(role);
/** Counted in the headcount: a named person in a working role (not a manager, not a vacant post). */
export const isWorkRole = (role: string): boolean => (WORK_ROLES as readonly string[]).includes(role);

/** Every role, with its full name. */
export const ROLE_NAME: Record<string, string> = {
  ASM: "Area Sales Manager",
  PRIMARY: "Primary Sales Officer",
  SECONDARY: "Secondary Sales Officer",
  DSO: "Distributor Sales Officer",
  CONSULTANT: "Consultant / Advisor",
  GM: "General Manager (GM)",
  SR_DGM: "Senior DGM",
  DGM: "Deputy General Manager (DGM)",
  AGM: "Assistant General Manager (AGM)",
  SR_MANAGER: "Senior Manager",
  SR_ASM: "Senior Area Sales Manager",
  // These four posts are written exactly as the team sheet's column headers write them (user's request, 2026-11-25).
  MANAGER_PRIMARY: "Manager-Primary",
  DY_MANAGER_PRIMARY: "Deputy Manager-Primary",
  MANAGER_SECONDARY: "Manager-Secondary",
  DY_MANAGER_SECONDARY: "Dy Manager-Secondary",
};
/** Display order: the working team first, then its managers. */
export const ROLE_ORDER = [...WORK_ROLES, ...MANAGER_ROLES] as const;
/** The heading managers are listed under. */
export const MANAGERS_HEADING = "Managers";
/**
 * Pin and icon colour per role; a role is always also written next to its colour (pins carry the title).
 *
 * The four working roles are the validated categorical slots. Each manager title has its own hue too (user's request,
 * 2026-11-25). Fifteen hues cannot all be told apart at once, so the manager hues were searched (dataviz validator,
 * light mode) for the combinations that really appear together on the map, the four working roles plus one district's
 * managers: every such pair clears the normal-vision floor (worst ΔE 15.2, DSO/DGM), and across the whole map the
 * managers are as far apart as the pool allowed (closest DGM/Sr. ASM, ΔE 7.2, never in the same district). A Deputy
 * Manager shares their Manager's colour (the title tells them apart). Re-run that check if a district gets a new mix.
 */
export const ROLE_COLOUR: Record<string, string> = {
  ASM: "#2a78d6",
  PRIMARY: "#008300",
  SECONDARY: "#e87ba4",
  DSO: "#eda100",
  CONSULTANT: "#00acc1",
  GM: "#0f9b8e",
  SR_DGM: "#7cb342",
  DGM: "#c0702a",
  AGM: "#a8327a",
  SR_MANAGER: "#d81b60",
  SR_ASM: "#9c6b00",
  MANAGER_PRIMARY: "#ab47bc",
  DY_MANAGER_PRIMARY: "#ab47bc",
  MANAGER_SECONDARY: "#d84315",
  DY_MANAGER_SECONDARY: "#d84315",
};

/** The map key's manager lines: one per colour (a Deputy Manager is listed with their Manager). */
export const MANAGER_KEY: ReadonlyArray<{ role: string; label: string }> = [
  { role: "CONSULTANT", label: "Consultant" },
  { role: "GM", label: "GM" },
  { role: "SR_DGM", label: "Sr. DGM" },
  { role: "DGM", label: "DGM" },
  { role: "AGM", label: "AGM" },
  { role: "SR_MANAGER", label: "Sr. Manager" },
  { role: "SR_ASM", label: "Sr. ASM" },
  { role: "MANAGER_PRIMARY", label: "Manager-Primary" },
  { role: "MANAGER_SECONDARY", label: "Manager-Secondary" },
];

/** The filter under the map: a headcount band (or "ASM only": no field staff), and optionally one district. */
export interface StaffFilter {
  band: StaffBand["key"] | "asm-only" | null;
  districtId: string | null;
}
export const NO_FILTER: StaffFilter = { band: null, districtId: null };
export const filterActive = (f: StaffFilter) => f.band !== null || f.districtId !== null;

export function matchesFilter(block: ManifestBlock, filter: StaffFilter): boolean {
  if (filter.districtId && block.districtId !== filter.districtId) return false;
  if (filter.band === "asm-only") return block.fieldStaff === 0;
  if (filter.band) return bandFor(block.staff).key === filter.band;
  return true;
}

/** Map paint: every block by its headcount, every district by its average. With a filter, other blocks fade out. */
export function staffPaint(manifest: GlobeManifest, filter: StaffFilter = NO_FILTER): Map<string, FeaturePaint> {
  const paint = new Map<string, FeaturePaint>();
  const active = filterActive(filter);
  for (const block of manifest.blocks) {
    const hit = !active || matchesFilter(block, filter);
    paint.set(`block:${block.id}`, hit ? { fill: bandFor(block.staff).colour, fillOpacity: 0.72, edgeScale: 1, muted: false } : { fill: NOT_IN_SHEET, fillOpacity: 0.12, edgeScale: 0.4, muted: true });
  }
  for (const district of manifest.districts) {
    const average = districtAverage(district, manifest.blocks);
    paint.set(`district:${district.id}`, {
      fill: average === null ? NOT_IN_SHEET : bandFor(average).colour,
      fillOpacity: average === null ? 0.35 : 0.62,
      edgeScale: 1,
      muted: false,
    });
  }
  return paint;
}
