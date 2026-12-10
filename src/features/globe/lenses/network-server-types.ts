/**
 * A network lens's built file, data/generated/<lens>.json, as scripts/globe/build-network.mts writes it. It holds every
 * dealer's name and primary-sales name, so it is read only on the server (network.server.ts), which hands the page
 * counts (NetworkManifest) and one district's names on request. SERVER ONLY, types only: import it with `import type`.
 */

import type { LensId } from "./registry.ts";

export interface BuiltEntity {
  id: string;
  sourceRow: number;
  name: string;
  status: string | null;
  fy: string | null;
  /** The period's sales: the sum of `monthly`; null when the sheet has no sales columns. */
  volume: number | null;
  /** Sales per month, in the order of meta.sheet.months; null when the sheet has no month columns. */
  monthly: number[] | null;
  /** The cleaned name, matched to the team sheet's spelling where an alias says so; null when none was given. */
  employee: string | null;
  sheetDistrict: string;
  sheetBlock: string;
  /** "Dealer", "Distributor", ... when the sheet has a type column; absent means the lens's default type. */
  type?: string;
  /** The business this row buys from (a retailer's dealer), cleaned; absent when the lens has no such column. */
  parent?: string | null;
}

export interface BuiltPlacement {
  /** A place of the shared map (sales manifest block ID) or a town of this lens (`GT-n`). */
  placeId: string;
  districtId: string;
  rule: "automatic" | "spelling" | "locality" | "moved" | "municipal" | "town";
  note: string | null;
  entities: BuiltEntity[];
}

export interface BuiltHeld {
  districtId: string;
  reason: string;
  entities: BuiltEntity[];
}

export interface BuiltNetwork {
  meta: {
    schema: 2;
    lens: LensId;
    generatedAt: string;
    /** Read by the "Data sources" card (sources.server.ts). */
    source: { kind: "built-in"; from: string; at: string; fileName: string; verify: string };
    /** `months`: the sheet's month columns in order ("Apr", "May", ...); `period` spans them ("Apr–Oct"). */
    sheet: { fileName: string; sha256: string; rows: number; period: string | null; months: string[]; fy: string[]; statuses: Record<string, number> };
    counts: { total: number; onPlaces: number; inTowns: number; toConfirm: number };
    /** The place IDs of the sales build this was placed against, to notice a stale build. */
    placesBuiltAgainst: { generatedAt: string; places: number };
  };
  towns: Array<{ id: string; name: string; districtId: string; note: string }>;
  placements: BuiltPlacement[];
  toConfirm: BuiltHeld[];
}
