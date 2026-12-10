/**
 * The browser's check of a network lens lookup (POST /api/globe/dealers). The response is not trusted: it must have
 * exactly the expected shape, be about the district (or state) that was asked for, and hold exactly as many entities
 * per place, and as many "to confirm", as the page's manifest says. Anything else is refused and shown as an error.
 * Pure; shared by the client fetch and the tests.
 */

import { ROLE_ORDER } from "../staffing.ts";
import type { HeldEntity, NetworkEntity, NetworkManifest, NetworkPayload, NetworkPerson, TeamLink } from "./network-types";

/** A district ID, or the state ID "WB" for the state-wide summary. */
export const NETWORK_SCOPE_PATTERN = /^(?:GD-[0-9]{1,9}|WB)$/;

const LINKS: readonly TeamLink[] = ["here", "elsewhere", "not-in-team"];
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const exact = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));
const isText = (v: unknown, max = 200): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const isVolume = (v: unknown) => v === null || (typeof v === "number" && Number.isFinite(v));
/** Null, or one finite number per month column of the manifest. */
const isMonthly = (v: unknown, months: number) => v === null || (Array.isArray(v) && months > 0 && v.length === months && v.every((x) => typeof x === "number" && Number.isFinite(x)));

function entityOk(v: unknown, months: number): v is NetworkEntity {
  if (!isObject(v) || !exact(v, ["id", "name", "type", "volume", "monthly", "employee", "parent", "sheetBlock"])) return false;
  if (!isText(v.id, 32) || !isText(v.name) || !isText(v.type, 40) || !isVolume(v.volume) || !isMonthly(v.monthly, months) || !isText(v.sheetBlock)) return false;
  if (v.parent !== null && !isText(v.parent)) return false;
  if (v.employee === null) return true;
  return isObject(v.employee) && exact(v.employee, ["name", "link"]) && isText(v.employee.name) && LINKS.includes(v.employee.link as TeamLink);
}

function heldOk(v: unknown, districtId: string | null, months: number): v is HeldEntity {
  if (!isObject(v) || !exact(v, ["id", "name", "type", "volume", "monthly", "employee", "parent", "sheetBlock", "districtId", "reason"])) return false;
  const { districtId: d, reason, ...rest } = v;
  return entityOk(rest, months) && typeof d === "string" && NETWORK_SCOPE_PATTERN.test(d) && (districtId === null || d === districtId) && isText(reason, 400);
}

function personOk(v: unknown, months: number): v is NetworkPerson {
  if (!isObject(v) || !exact(v, ["name", "inTeam", "roles", "count", "volume", "monthly", "outside", "districtIds"])) return false;
  return (
    isText(v.name) &&
    typeof v.inTeam === "boolean" &&
    Array.isArray(v.roles) &&
    // A team role the app knows (the working roles and the managers' posts: staffing.ts ROLE_ORDER), nothing else.
    v.roles.every((r) => typeof r === "string" && (ROLE_ORDER as readonly string[]).includes(r)) &&
    Number.isInteger(v.count) &&
    isVolume(v.volume) &&
    isMonthly(v.monthly, months) &&
    Number.isInteger(v.outside) &&
    Array.isArray(v.districtIds) &&
    v.districtIds.every((d) => typeof d === "string" && NETWORK_SCOPE_PATTERN.test(d))
  );
}

/** The validated payload for `scopeId`, or null. `manifest` is the lens manifest the page was given. */
export function parseNetworkPayload(value: unknown, scopeId: string, manifest: NetworkManifest, stateId: string): NetworkPayload | null {
  if (!isObject(value) || !exact(value, ["districtId", "data"]) || value.districtId !== scopeId || !isObject(value.data)) return null;
  const data = value.data;
  const months = manifest.meta.months.length;
  if (scopeId === stateId) {
    if (!exact(data, ["scope", "people", "toConfirm"]) || data.scope !== "state") return null;
    if (!Array.isArray(data.people) || !data.people.every((p) => personOk(p, months))) return null;
    if (!Array.isArray(data.toConfirm) || !data.toConfirm.every((h) => heldOk(h, null, months)) || data.toConfirm.length !== manifest.meta.counts.toConfirm) return null;
    return data as unknown as NetworkPayload;
  }
  if (!exact(data, ["scope", "districtId", "places", "toConfirm", "people"]) || data.scope !== "district" || data.districtId !== scopeId) return null;
  const district = manifest.districts.find((d) => d.id === scopeId);
  if (!district) return null;
  // Every place with entities in this district, each with exactly its count; nothing else.
  const expected = new Map<string, number>();
  const districtPlaceIds = new Set(manifest.towns.filter((t) => t.districtId === scopeId).map((t) => t.id));
  for (const t of manifest.towns) if (t.districtId === scopeId) expected.set(t.id, t.count);
  if (!Array.isArray(data.places) || !Array.isArray(data.toConfirm) || !Array.isArray(data.people)) return null;
  let total = 0;
  const seen = new Set<string>();
  for (const place of data.places) {
    if (!isObject(place) || !exact(place, ["placeId", "entities"]) || typeof place.placeId !== "string" || !Array.isArray(place.entities)) return null;
    if (seen.has(place.placeId)) return null;
    seen.add(place.placeId);
    if (!place.entities.every((e) => entityOk(e, months))) return null;
    const want = expected.get(place.placeId) ?? manifest.places.find((p) => p.id === place.placeId)?.count;
    if (want === undefined || want !== place.entities.length) return null;
    if (districtPlaceIds.has(place.placeId)) districtPlaceIds.delete(place.placeId);
    total += place.entities.length;
  }
  if (districtPlaceIds.size > 0) return null;
  if (!data.toConfirm.every((h) => heldOk(h, scopeId, months)) || data.toConfirm.length !== district.toConfirm) return null;
  if (total + data.toConfirm.length !== district.count) return null;
  if (!data.people.every((p) => personOk(p, months))) return null;
  return data as unknown as NetworkPayload;
}
