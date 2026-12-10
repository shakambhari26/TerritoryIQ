import { connection } from "next/server";
import { handleLookupRequest } from "@/features/globe/block-rows-route.server";
import { NETWORK_SCOPE_PATTERN } from "@/features/globe/lenses/network-payload";
import { getNetworkLookup, networkAvailable } from "@/features/globe/lenses/network.server";

/**
 * POST /api/globe/retailers: the retailers (firm names, Apr–Nov tonnes lifted, the dealer each buys from) of one
 * selected district, `{ "districtId": "GD-…" }`, or every retailer whose block is still to confirm, `{ "districtId":
 * "WB" }`. Fetched on demand so the /globe page carries no retailer names; no phone number or owner's name is ever in
 * the built file. Same validation, limits and headers as /api/globe/dealers. Dynamic and never cached.
 */
async function respond(request: Request) {
  await connection();
  return handleLookupRequest(request, {
    key: "districtId",
    pattern: NETWORK_SCOPE_PATTERN,
    field: "data",
    available: await networkAvailable("retailers"),
    lookup: (id) => getNetworkLookup("retailers", id),
  });
}

export const POST = respond;
export const GET = respond;
export const PUT = respond;
export const PATCH = respond;
export const DELETE = respond;
export const OPTIONS = respond;
