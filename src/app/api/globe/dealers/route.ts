import { connection } from "next/server";
import { handleLookupRequest } from "@/features/globe/block-rows-route.server";
import { NETWORK_SCOPE_PATTERN } from "@/features/globe/lenses/network-payload";
import { getNetworkLookup, networkAvailable } from "@/features/globe/lenses/network.server";

/**
 * POST /api/globe/dealers: the dealers (names, Apr–Oct volume, primary-sales name and how it links to the team) of one
 * selected district, `{ "districtId": "GD-…" }`, or the state's primary-sales summary and every dealer whose block is
 * still to confirm, `{ "districtId": "WB" }`. Fetched on demand so the /globe page carries no dealer names. Same
 * validation, limits and headers as /api/globe/district-team (block-rows-route.server.ts). Dynamic and never cached.
 */
async function respond(request: Request) {
  await connection();
  return handleLookupRequest(request, {
    key: "districtId",
    pattern: NETWORK_SCOPE_PATTERN,
    field: "data",
    available: await networkAvailable("dealers"),
    lookup: (id) => getNetworkLookup("dealers", id),
  });
}

export const POST = respond;
export const GET = respond;
export const PUT = respond;
export const PATCH = respond;
export const DELETE = respond;
export const OPTIONS = respond;
