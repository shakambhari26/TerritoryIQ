/**
 * The month filter of a network lens. The sheet gives each entity's sales per month; the page shows the whole period
 * (Apr–Oct) or one month. Picking a month swaps every `volume` for that month's figure and `period` for the month's
 * name, so every panel (details, insights, pins) reads the same fields either way. Counts never change: a month filter
 * changes the sales shown, not which entities there are. Pure; client and server safe.
 */

import type { Lookup } from "../components/TeamSection";
import type { NetworkManifest, NetworkPayload } from "./network-types";

/** An index into `meta.months`, or null for the whole period. */
export type MonthPick = number | null;

/** The figure for `month` (null = the whole period). */
function pick<T extends { volume: number | null; monthly: number[] | null }>(x: T, month: MonthPick): T {
  if (month === null || !x.monthly) return x;
  return { ...x, volume: x.monthly[month] ?? 0 };
}

/** A month that exists in this manifest, or null. */
export function validMonth(network: NetworkManifest | null, month: MonthPick): MonthPick {
  return network && month !== null && Number.isInteger(month) && month >= 0 && month < network.meta.months.length ? month : null;
}

export function networkForMonth(network: NetworkManifest, month: MonthPick): NetworkManifest {
  if (month === null || !network.meta.monthly) return network;
  return {
    ...network,
    meta: { ...pick(network.meta, month), period: network.meta.months[month] ?? network.meta.period },
    places: network.places.map((p) => pick(p, month)),
    towns: network.towns.map((t) => pick(t, month)),
    districts: network.districts.map((d) => pick(d, month)),
  };
}

export function payloadForMonth(payload: NetworkPayload, month: MonthPick): NetworkPayload {
  if (month === null) return payload;
  const people = payload.people.map((p) => pick(p, month));
  const toConfirm = payload.toConfirm.map((e) => pick(e, month));
  if (payload.scope === "state") return { ...payload, people, toConfirm };
  return { ...payload, people, toConfirm, places: payload.places.map((p) => ({ ...p, entities: p.entities.map((e) => pick(e, month)) })) };
}

export function lookupForMonth(lookup: Lookup<NetworkPayload>, month: MonthPick): Lookup<NetworkPayload> {
  return lookup.state === "ready" && month !== null ? { state: "ready", data: payloadForMonth(lookup.data, month) } : lookup;
}
