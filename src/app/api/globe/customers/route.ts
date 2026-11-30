import { connection } from "next/server";
import { handleLookupRequest } from "@/features/globe/block-rows-route.server";
import { CUSTOMER_SCOPE_PATTERN } from "@/features/globe/lenses/customer-payload";
import { customersAvailable, getCustomerLookup } from "@/features/globe/lenses/customers.server";

/**
 * POST /api/globe/customers: the customers (firm, owner, phone, type, ERP and parent IDs, sales team) of one selected
 * state of the India map, `{ "districtId": "IS-BR" }`, or the India-wide NB notes, `{ "districtId": "IN" }`. Fetched on
 * demand so the /globe page carries no customer names. Same validation, limits and headers as /api/globe/dealers
 * (block-rows-route.server.ts). Dynamic and never cached.
 */
async function respond(request: Request) {
  await connection();
  return handleLookupRequest(request, {
    key: "districtId",
    pattern: CUSTOMER_SCOPE_PATTERN,
    field: "data",
    available: await customersAvailable(),
    lookup: (id) => getCustomerLookup(id),
  });
}

export const POST = respond;
export const GET = respond;
export const PUT = respond;
export const PATCH = respond;
export const DELETE = respond;
export const OPTIONS = respond;
