/**
 * Who works where, counted exactly as the Globe counts it (features/globe/roster/roster.server.ts applyRoster and
 * components/TeamInsights.tsx), so every number on the Workspace and the Overview matches the Globe:
 *
 *   people        distinct names (case-insensitive) listed in a place, vacant markers excluded
 *   field staff   the same, without the ASM
 *   vacant        "Vacant" markers in the sheet
 *   managers      GM, DGM, AGM, Consultant, ... listed over a place: shown with their title, never counted
 *   colour        the Globe's band for the number of people (features/globe/staffing.ts), one scale everywhere;
 *                 a district takes the band of its places' average
 *
 * Pure. It works on names but returns counts and names grouped by role only for the place asked about.
 */

import { bandFor, MANAGER_ROLES, STAFF_BANDS, type StaffBand } from "../globe/staffing.ts";
import { STAFF_ROLES, type StaffRole, type TerritoryDataset } from "./types.ts";

export type BandKey = StaffBand["key"];

export interface PlacePeople {
  people: number;
  fieldStaff: number;
  vacancies: number;
  band: StaffBand;
  /** Names by role, in the sheet's role order. */
  byRole: Record<StaffRole, string[]>;
  /** Vacant markers by role. */
  vacantByRole: Record<StaffRole, number>;
  /** Managers over this place, most senior first, each once with their role keys (not counted anywhere). */
  managers: Array<{ name: string; roles: string[] }>;
  /** Sheet rows placed here. */
  unitIds: string[];
}

export interface DistrictPeople {
  places: number;
  /** Distinct people working anywhere in the district. */
  people: number;
  /** Average people per place, or null when the sheet lists no place there. */
  average: number | null;
  band: StaffBand | null;
  vacancies: number;
  /** Places with 1–2 people (the "hire here" band). */
  hireHere: number;
  noFieldStaff: number;
  /** Its places by colour band. */
  byBand: Record<BandKey, number>;
}

export interface PeopleSummary {
  people: number;
  places: number;
  /** Average field staff per place (ASM not counted), as the Globe shows it. */
  fieldStaffPerPlace: number;
  noFieldStaff: number;
  vacancies: number;
  byBand: Record<BandKey, number>;
}

export interface TeamPeople {
  byPlace: ReadonlyMap<string, PlacePeople>;
  byDistrict: ReadonlyMap<string, DistrictPeople>;
  summary: PeopleSummary;
}

const key = (name: string) => name.replace(/\s+/g, " ").trim().toLowerCase();
const emptyRoles = <T,>(make: () => T) => Object.fromEntries(STAFF_ROLES.map((r) => [r, make()])) as Record<StaffRole, T>;

export function teamPeople(dataset: TerritoryDataset): TeamPeople {
  const placeOf = new Map(dataset.crosswalk.map((c) => [c.unitId, c.featureId]));
  const work = new Map<string, { all: Set<string>; field: Set<string>; vacancies: number; byRole: Record<StaffRole, string[]>; vacantByRole: Record<StaffRole, number>; managers: Map<string, { name: string; roles: string[] }>; unitIds: string[] }>();
  const everyone = new Set<string>();
  for (const unit of dataset.units) {
    const placeId = placeOf.get(unit.id);
    if (!placeId) continue;
    let w = work.get(placeId);
    if (!w) {
      w = { all: new Set(), field: new Set(), vacancies: 0, byRole: emptyRoles(() => [] as string[]), vacantByRole: emptyRoles(() => 0), managers: new Map(), unitIds: [] };
      work.set(placeId, w);
    }
    w.unitIds.push(unit.id);
    for (const slot of unit.managers ?? []) {
      for (const name of slot.status === "named" ? slot.names : []) {
        const k = key(name);
        if (!k) continue;
        const m = w.managers.get(k) ?? { name, roles: [] };
        if (!m.roles.includes(slot.role)) m.roles.push(slot.role);
        w.managers.set(k, m);
      }
    }
    for (const slot of unit.slots) {
      if (slot.status === "vacant") {
        w.vacancies++;
        w.vacantByRole[slot.role]++;
        continue;
      }
      for (const name of slot.names) {
        const k = key(name);
        if (!k) continue;
        everyone.add(k);
        if (!w.byRole[slot.role].some((n) => key(n) === k)) w.byRole[slot.role].push(name);
        w.all.add(k);
        if (slot.role !== "ASM") w.field.add(k);
      }
    }
  }

  const byPlace = new Map<string, PlacePeople>();
  const byBand = Object.fromEntries(STAFF_BANDS.map((b) => [b.key, 0])) as Record<BandKey, number>;
  let fieldTotal = 0;
  let noFieldStaff = 0;
  let vacancies = 0;
  const seniority = (role: string) => (MANAGER_ROLES as readonly string[]).indexOf(role);
  const rank = (roles: string[]) => Math.min(...roles.map(seniority));
  for (const [placeId, w] of work) {
    const band = bandFor(w.all.size);
    byPlace.set(placeId, {
      people: w.all.size,
      fieldStaff: w.field.size,
      vacancies: w.vacancies,
      band,
      byRole: w.byRole,
      vacantByRole: w.vacantByRole,
      managers: [...w.managers.values()]
        .map((m) => ({ name: m.name, roles: [...m.roles].sort((a, b) => seniority(a) - seniority(b)) }))
        .sort((a, b) => rank(a.roles) - rank(b.roles) || a.name.localeCompare(b.name)),
      unitIds: w.unitIds,
    });
    byBand[band.key]++;
    fieldTotal += w.field.size;
    if (w.field.size === 0) noFieldStaff++;
    vacancies += w.vacancies;
  }

  const byDistrict = new Map<string, DistrictPeople>();
  for (const district of dataset.features.filter((f) => f.kind === "district")) {
    const placeIds = dataset.features.filter((f) => f.kind === "block" && f.districtId === district.id && byPlace.has(f.id)).map((f) => f.id);
    const places = placeIds.map((id) => byPlace.get(id)!);
    const names = new Set<string>();
    for (const id of placeIds) for (const role of STAFF_ROLES) for (const n of byPlace.get(id)!.byRole[role]) names.add(key(n));
    const average = places.length ? places.reduce((n, p) => n + p.people, 0) / places.length : null;
    byDistrict.set(district.id, {
      places: places.length,
      people: names.size,
      average,
      band: average === null ? null : bandFor(average),
      vacancies: places.reduce((n, p) => n + p.vacancies, 0),
      hireHere: places.filter((p) => p.band.key === "low").length,
      noFieldStaff: places.filter((p) => p.fieldStaff === 0).length,
      byBand: Object.fromEntries(STAFF_BANDS.map((b) => [b.key, places.filter((p) => p.band.key === b.key).length])) as Record<BandKey, number>,
    });
  }

  return {
    byPlace,
    byDistrict,
    summary: {
      people: everyone.size,
      places: byPlace.size,
      fieldStaffPerPlace: byPlace.size ? fieldTotal / byPlace.size : 0,
      noFieldStaff,
      vacancies,
      byBand,
    },
  };
}

/** Plain words for a band, as the Globe's key says them. */
export const BAND_WORDS: Record<BandKey, string> = {
  low: "Hire here",
  few: "Thin",
  good: "Healthy",
  many: "Strong",
};

/** How many people a band means, for the key and the lists. */
export const BAND_RANGE: Record<BandKey, string> = {
  low: "1–2 people",
  few: "3 people",
  good: "4 people",
  many: "5 or more people",
};

export { STAFF_BANDS, bandFor };
export type { StaffBand };
