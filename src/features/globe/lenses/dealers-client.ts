/**
 * The globe's dealer lookup: a same-origin POST to the route handler at `/api/globe/dealers`
 * (src/app/api/globe/dealers/route.ts) for ONE district's dealers, or the state-wide summary (`{ districtId: "WB" }`).
 * The URL is a literal and the body is always `{ districtId }`; nothing here accepts a URL, a host or a path from
 * anywhere else. The response is checked against the page's dealer counts (network-payload.ts) before anything shows.
 */

import { BlockRowsRequestError } from "../block-rows-client";
import { parseNetworkPayload } from "./network-payload";
import type { NetworkManifest, NetworkPayload } from "./network-types";

const DEALERS_URL = "/api/globe/dealers";

export async function fetchDealers(districtId: string, manifest: NetworkManifest, stateId: string, signal: AbortSignal): Promise<NetworkPayload> {
  const response = await fetch(DEALERS_URL, {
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
  const payload = parseNetworkPayload(body, districtId, manifest, stateId);
  if (!payload) throw new BlockRowsRequestError(null, null);
  return payload;
}
