/**
 * The customer lens's built file, data/generated/customer-list.json, as scripts/globe/build-customers.mts writes it. It
 * holds every firm, owner and phone, so it is read only on the server (customers.server.ts). SERVER ONLY, types only.
 */

import type { CustomerEntity, CustomerNote } from "./customer-types.ts";

export interface BuiltCustomers {
  meta: {
    schema: 1;
    lens: "customers";
    generatedAt: string;
    /** Read by the "Data sources" card (sources.server.ts). */
    source: { kind: "built-in"; from: string; at: string; fileName: string; verify: string };
    sheet: { fileName: string; sha256: string; rows: number };
    counts: { total: number; states: number; districts: number; notes: number };
    /** The India map and dealer build this was made against, to notice a stale build. */
    builtAgainst: { indiaMap: string; dealers: string | null; dealerPeriod: string | null };
  };
  placements: Array<{ placeId: string; stateId: string; rule: string; note: string | null; customers: CustomerEntity[] }>;
  notes: CustomerNote[];
}
