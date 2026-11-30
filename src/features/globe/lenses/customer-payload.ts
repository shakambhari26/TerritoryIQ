/**
 * The browser's check of a customer lookup (POST /api/globe/customers). The response is not trusted: it must have
 * exactly the expected shape, be about the state (or India) that was asked for, and hold exactly as many customers per
 * district as the page's manifest says, every district of the state included. Anything else is refused and shown as
 * an error. Pure; shared by the client fetch and the tests.
 */

import type { CustomerEntity, CustomerManifest, CustomerNote, CustomerPayload, NoteCustomer, NoteDealer } from "./customer-types";

/** A state of the India map (`IS-BR`), or "IN" for the India-wide NB notes. */
export const CUSTOMER_SCOPE_PATTERN = /^(?:IS-[A-Z]{2}|IN)$/;
const PLACE_PATTERN = /^ID-[0-9]{1,9}$/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const exact = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));
const isText = (v: unknown, max = 200): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
/** Text the sheet may leave blank (an empty string). */
const isCell = (v: unknown, max = 200): v is string => typeof v === "string" && v.length <= max;
const isOptional = (v: unknown) => v === null || isText(v);
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function entityOk(v: unknown): v is CustomerEntity {
  if (!isObject(v) || !exact(v, ["id", "sourceRow", "erpId", "parentId", "firm", "owner", "phone", "type", "sheetDistrict", "sheetBlock", "team", "dealerSales", "inNotes"])) return false;
  if (!isText(v.id, 32) || !Number.isInteger(v.sourceRow) || !isText(v.erpId, 40) || !isCell(v.parentId, 40) || !isText(v.firm) || !isCell(v.owner) || !isCell(v.phone, 40)) return false;
  if (!isText(v.type, 40) || !isText(v.sheetDistrict) || !isCell(v.sheetBlock) || typeof v.inNotes !== "boolean") return false;
  const t = v.team;
  if (!isObject(t) || !exact(t, ["stateHead", "rsmAsm", "soAso", "meSe"]) || ![t.stateHead, t.rsmAsm, t.soAso, t.meSe].every(isOptional)) return false;
  if (v.dealerSales === null) return true;
  const s = v.dealerSales;
  return isObject(s) && exact(s, ["dealerName", "volume", "period"]) && isText(s.dealerName) && isNumber(s.volume) && isText(s.period, 40);
}

function noteCustomerOk(v: unknown): v is NoteCustomer {
  return isObject(v) && exact(v, ["id", "firm", "type", "state", "district", "placeId"]) && isText(v.id, 32) && isText(v.firm) && isText(v.type, 40) && isText(v.state) && isText(v.district) && typeof v.placeId === "string" && PLACE_PATTERN.test(v.placeId);
}

function noteDealerOk(v: unknown): v is NoteDealer {
  return isObject(v) && exact(v, ["id", "name", "district", "block", "volume"]) && isText(v.id, 32) && isText(v.name) && isText(v.district) && isText(v.block) && (v.volume === null || isNumber(v.volume));
}

function noteOk(v: unknown): v is CustomerNote {
  if (!isObject(v) || !exact(v, ["kind", "match", "sameDistrict", "customers", "dealers"])) return false;
  if ((v.kind !== "both-lists" && v.kind !== "repeated") || (v.match !== "same-name" && v.match !== "similar-name") || typeof v.sameDistrict !== "boolean") return false;
  if (!Array.isArray(v.customers) || v.customers.length === 0 || !v.customers.every(noteCustomerOk)) return false;
  if (!Array.isArray(v.dealers) || !v.dealers.every(noteDealerOk)) return false;
  // "Both lists" needs a dealer; "repeated" is two or more customers and no dealer.
  return v.kind === "both-lists" ? v.dealers.length > 0 : v.dealers.length === 0 && v.customers.length >= 2;
}

/** The validated payload for `scopeId`, or null. `manifest` is the customer manifest the page was given. */
export function parseCustomerPayload(value: unknown, scopeId: string, manifest: CustomerManifest): CustomerPayload | null {
  if (!isObject(value) || !exact(value, ["districtId", "data"]) || value.districtId !== scopeId || !isObject(value.data)) return null;
  const data = value.data;
  if (scopeId === "IN") {
    if (!exact(data, ["scope", "dealerPeriod", "notes"]) || data.scope !== "india") return null;
    if (data.dealerPeriod !== null && !isText(data.dealerPeriod, 40)) return null;
    if (!Array.isArray(data.notes) || data.notes.length !== manifest.meta.counts.notes || !data.notes.every(noteOk)) return null;
    return data as unknown as CustomerPayload;
  }
  if (!exact(data, ["scope", "stateId", "places"]) || data.scope !== "state" || data.stateId !== scopeId || !Array.isArray(data.places)) return null;
  const expected = new Map(manifest.places.filter((p) => p.stateId === scopeId).map((p) => [p.id, p.count]));
  const seen = new Set<string>();
  for (const place of data.places) {
    if (!isObject(place) || !exact(place, ["placeId", "customers"]) || typeof place.placeId !== "string" || !Array.isArray(place.customers)) return null;
    if (seen.has(place.placeId) || expected.get(place.placeId) !== place.customers.length) return null;
    if (!place.customers.every(entityOk)) return null;
    seen.add(place.placeId);
  }
  // Every district of the state with customers, and nothing else.
  if (seen.size !== expected.size) return null;
  const ids = data.places.flatMap((p) => (p as { customers: CustomerEntity[] }).customers.map((c) => c.id));
  if (new Set(ids).size !== ids.length) return null;
  return data as unknown as CustomerPayload;
}
