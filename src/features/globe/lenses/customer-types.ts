/**
 * The customer lens (CUSTOMER LIST.xlsx, dealers and distributors across India) as the page and its lookup route see it.
 *
 *   CustomerManifest   page props: counts per state and district, by customer type. No firm, owner or phone, like the
 *                      other lenses. Built field by field on the server (customers-projection.server.ts).
 *   CustomerPayload    one state's customers, or the India-wide NB notes, fetched on demand from POST
 *                      /api/globe/customers and checked against the manifest's counts before anything is shown.
 *
 * Places: the customer lens has its own map of India (india-overlay.json). In it a "district" of the globe's shape is a
 * STATE (IS-BR) and a "block" is a DISTRICT (ID-212), so the renderer draws it unchanged. Types only.
 */

/** The sales team the sheet names for a customer, each as written (null when the cell is blank). */
export interface CustomerTeam {
  stateHead: string | null;
  rsmAsm: string | null;
  soAso: string | null;
  meSe: string | null;
}

export interface CustomerEntity {
  /** `CU-<sheet row>`: one per sheet row, so a firm listed twice is two customers. */
  id: string;
  sourceRow: number;
  erpId: string;
  parentId: string;
  /** The firm name exactly as written (outer spaces trimmed). */
  firm: string;
  /** The sheet's "Customer Name": the owner or contact person. */
  owner: string;
  phone: string;
  /** "Dealer" or "Distributor", exactly as written. */
  type: string;
  sheetDistrict: string;
  /** The sheet's "Customer Block": usually a town or locality. */
  sheetBlock: string;
  team: CustomerTeam;
  /** The same firm in the West Bengal dealer list (same name, same district): that dealer's sales. */
  dealerSales: { dealerName: string; volume: number; period: string } | null;
  /** True when this row is in the NB box (a name in both lists, or twice in this list). */
  inNotes: boolean;
}

export interface CustomerCounts {
  count: number;
  /** Customers per type as written ("Dealer", "Distributor"). */
  types: Record<string, number>;
}

export interface CustomerManifest {
  lens: "customers";
  meta: {
    generatedAt: string;
    fileName: string;
    counts: { total: number; states: number; districts: number; notes: number };
    types: Record<string, number>;
  };
  /** Every state of the India map with its customers. */
  states: Array<CustomerCounts & { id: string; districts: number }>;
  /** Every district of the India map with its customers (at least one each). */
  places: Array<CustomerCounts & { id: string; stateId: string }>;
}

/** One firm in an NB note. */
export interface NoteCustomer {
  id: string;
  firm: string;
  type: string;
  state: string;
  district: string;
  /** Its place on the India map, to fly there. */
  placeId: string;
}

export interface NoteDealer {
  id: string;
  name: string;
  district: string;
  block: string;
  volume: number | null;
}

export interface CustomerNote {
  /** A name in the customer list and the West Bengal dealer list, or a name the customer list holds more than once. */
  kind: "both-lists" | "repeated";
  /** The same name (firm-name.ts) or a reviewed similar name (customers.config.ts similarNames). */
  match: "same-name" | "similar-name";
  /** Same name and same district: very likely one firm; its dealer sales are shown on the customer. */
  sameDistrict: boolean;
  customers: NoteCustomer[];
  dealers: NoteDealer[];
}

export interface CustomerStatePayload {
  scope: "state";
  stateId: string;
  /** Every district of the state that has customers, each with all of them. */
  places: Array<{ placeId: string; customers: CustomerEntity[] }>;
}

export interface CustomerIndiaPayload {
  scope: "india";
  /** The dealer list's period for the sales figures ("Apr–Nov"), or null. */
  dealerPeriod: string | null;
  notes: CustomerNote[];
}

export type CustomerPayload = CustomerStatePayload | CustomerIndiaPayload;
