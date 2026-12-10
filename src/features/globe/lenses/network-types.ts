/**
 * A network lens (dealers today; retailers, masons, engineers later) as the page and the lookup route see it.
 *
 *   NetworkManifest   page props: counts and volumes per place and district. No dealer or employee names, like the
 *                     sales manifest. Built field by field on the server (network.server.ts).
 *   NetworkPayload    one district's (or the whole state's) names, fetched on demand from POST /api/globe/dealers when a
 *                     district is opened, and checked against the manifest's counts before anything is shown.
 *
 * Types only; safe for client and server. The built file with every name is network-server-types.ts (server only).
 */

import type { LensId, NetworkLensId } from "./registry";

/** Counts for one place of the shared map. Places with no entity are omitted (count 0). */
export interface NetworkPlace {
  id: string;
  count: number;
  /** The period's sales for the entities here, or null when the sheet has no sales columns. */
  volume: number | null;
  /** The same, per month (meta.months order), or null. */
  monthly: number[] | null;
}

/** A place only this lens has: a municipal town with no outline on the map. Listed in its district, never drawn. */
export interface NetworkTown extends NetworkPlace {
  name: string;
  districtId: string;
  note: string;
}

export interface NetworkDistrict {
  id: string;
  /** Entities in the district: on its places, in its towns, and those whose block is still to confirm. */
  count: number;
  volume: number | null;
  monthly: number[] | null;
  /** Places of the shared map in this district, and how many have at least one entity. Towns are not counted here. */
  places: number;
  covered: number;
  /** Entities whose block is still to confirm (counted in the district, not on any place). */
  toConfirm: number;
}

export interface NetworkManifest {
  lens: LensId;
  meta: {
    generatedAt: string;
    /** The months the sales cover ("Apr–Oct"), or null. When a month is picked on the page, that month ("Jun"). */
    period: string | null;
    /** The sheet's month columns in order ("Apr", "May", ...); every `monthly` array follows this order. */
    months: string[];
    /** Financial years in the sheet, e.g. ["2026-27"]. */
    fy: string[];
    fileName: string;
    /** Entities per partner type ("Dealer", "Distributor", ...). */
    types: Record<string, number>;
    counts: {
      total: number;
      onPlaces: number;
      inTowns: number;
      toConfirm: number;
      /** Places of the shared map, and how many have at least one entity. */
      places: number;
      covered: number;
    };
    volume: number | null;
    monthly: number[] | null;
    /** How the sheet's primary-sales names link to the team in force: counts of entities. */
    employees: { inTeam: number; notInTeam: number; notGiven: number; people: number; peopleNotInTeam: number };
  };
  places: NetworkPlace[];
  towns: NetworkTown[];
  districts: NetworkDistrict[];
}

/** How an entity's primary-sales name relates to the team in force (the sales lens). */
export type TeamLink = "here" | "elsewhere" | "not-in-team";

export interface NetworkEntity {
  id: string;
  name: string;
  /** "Dealer", "Distributor", ...: the sheet's type, or the lens's default when the sheet has none. */
  type: string;
  volume: number | null;
  monthly: number[] | null;
  employee: { name: string; link: TeamLink } | null;
  /** The business it buys from (a retailer's dealer), or null when the lens has none. */
  parent: string | null;
  /** The block exactly as the sheet writes it (shown when it differs from the place name). */
  sheetBlock: string;
}

export interface HeldEntity extends NetworkEntity {
  districtId: string;
  reason: string;
}

/** One primary-sales person and the entities the sheet gives them. */
export interface NetworkPerson {
  name: string;
  inTeam: boolean;
  /** Their roles in the team sheet (ASM, PRIMARY, ...), empty when not in the team. */
  roles: string[];
  count: number;
  volume: number | null;
  monthly: number[] | null;
  /** Of `count`, entities in places where the team sheet does not list this person. */
  outside: number;
  /** District IDs their entities are in. */
  districtIds: string[];
}

export interface NetworkDistrictPayload {
  scope: "district";
  districtId: string;
  /** Every place (and town) of the district that has entities, in no particular order. */
  places: Array<{ placeId: string; entities: NetworkEntity[] }>;
  toConfirm: HeldEntity[];
  people: NetworkPerson[];
}

export interface NetworkStatePayload {
  scope: "state";
  people: NetworkPerson[];
  toConfirm: HeldEntity[];
}

export type NetworkPayload = NetworkDistrictPayload | NetworkStatePayload;

/** Each West Bengal network lens's counts, as the page passes them; a lens that has not been built is null or absent. */
export type Networks = Partial<Record<NetworkLensId, NetworkManifest | null>>;
