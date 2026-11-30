/**
 * The globe's customer lookup: a same-origin POST to the route handler at `/api/globe/customers`
 * (src/app/api/globe/customers/route.ts) for ONE state's customers (`{ districtId: "IS-BR" }`; in the India map a state
 * plays the part of a district), or the India-wide NB notes (`{ districtId: "IN" }`). The URL is a literal and the body
 * is always `{ districtId }`. The response is checked against the page's customer counts (customer-payload.ts).
 */

import { BlockRowsRequestError } from "../block-rows-client";
import { parseCustomerPayload } from "./customer-payload";
import type { CustomerManifest, CustomerPayload } from "./customer-types";

const CUSTOMERS_URL = "/api/globe/customers";

export async function fetchCustomers(districtId: string, manifest: CustomerManifest, signal: AbortSignal): Promise<CustomerPayload> {
  const response = await fetch(CUSTOMERS_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ districtId }),
    signal,
    cache: "no-store",
  });
  if (!response.ok) throw new BlockRowsRequestError(response.status, null);
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    if (signal.aborted) throw error;
    throw new BlockRowsRequestError(null, null);
  }
  const payload = parseCustomerPayload(body, districtId, manifest);
  if (!payload) throw new BlockRowsRequestError(null, null);
  return payload;
}
