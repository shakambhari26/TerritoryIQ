/**
 * The customer lens on its map of India: darker means more customers. Pure.
 *
 *   States     (the India map's "districts")  coloured by how many customers the state has.
 *   Districts  (the India map's "blocks")     coloured by how many customers the district has.
 *
 * Only places with at least one customer are drawn (the agreed scope), so there is no "none" colour: every band is a
 * real count. The same validated colours as the other lenses, from warm (few) to deep blue (many), always with a label.
 */

import type { FeaturePaint } from "../staffing.ts";
import type { CustomerManifest } from "./customer-types";

export interface CustomerBand {
  key: string;
  from: number;
  label: string;
  colour: string;
}

export const DISTRICT_BANDS: readonly CustomerBand[] = [
  { key: "one", from: 1, label: "1", colour: "#eb8c3f" },
  { key: "few", from: 2, label: "2–4", colour: "#8fb8ea" },
  { key: "some", from: 5, label: "5–14", colour: "#5598e7" },
  { key: "many", from: 15, label: "15 or more", colour: "#184f95" },
];

export const STATE_BANDS: readonly CustomerBand[] = [
  { key: "one", from: 1, label: "1–9", colour: "#eb8c3f" },
  { key: "few", from: 10, label: "10–29", colour: "#8fb8ea" },
  { key: "some", from: 30, label: "30–99", colour: "#5598e7" },
  { key: "many", from: 100, label: "100 or more", colour: "#184f95" },
];

export function bandOf(bands: readonly CustomerBand[], count: number): CustomerBand {
  let band = bands[0];
  for (const b of bands) if (count >= b.from) band = b;
  return band;
}

export interface CustomerFilter {
  band: string | null;
}
export const NO_CUSTOMER_FILTER: CustomerFilter = { band: null };

export function customerPaint(manifest: CustomerManifest, filter: CustomerFilter = NO_CUSTOMER_FILTER): Map<string, FeaturePaint> {
  const paint = new Map<string, FeaturePaint>();
  for (const place of manifest.places) {
    const band = bandOf(DISTRICT_BANDS, place.count);
    const hit = filter.band === null || filter.band === band.key;
    paint.set(`block:${place.id}`, hit ? { fill: band.colour, fillOpacity: 0.74, edgeScale: 1, muted: false } : { fill: "#94a3b8", fillOpacity: 0.12, edgeScale: 0.4, muted: true });
  }
  for (const state of manifest.states) {
    paint.set(`district:${state.id}`, { fill: bandOf(STATE_BANDS, state.count).colour, fillOpacity: 0.55, edgeScale: 1, muted: false });
  }
  return paint;
}

/** "16 dealers · 1 distributor" from a per-type count, largest first. */
export function typeLine(types: Record<string, number>): string {
  return Object.entries(types)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([type, n]) => `${n.toLocaleString("en-IN")} ${n === 1 ? type.toLowerCase() : `${type.toLowerCase()}s`}`)
    .join(" · ");
}
