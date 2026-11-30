/**
 * A network lens on the map (dealers, ...): where there are none, and where there are many. Pure.
 *
 *   Blocks     coloured by how many entities are in the place. None is the gap to fill (red).
 *   Districts  coloured by coverage: the share of its places with at least one entity. An average would hide gaps:
 *              Darjeeling has 21 dealers, 20 of them in Siliguri, and 8 of its 10 places with none.
 *
 * The same four validated colours as the sales lens (warm = short, cool = well served; adjacent CVD ΔE ≥ 18), so red
 * means "act here" in every lens. Always shown with a text label.
 */

import { NOT_IN_SHEET, type FeaturePaint } from "../staffing.ts";
import type { GlobeManifest, ManifestBlock } from "../types";
import type { NetworkManifest } from "./network-types";

export interface CountBand {
  key: "none" | "one" | "some" | "many";
  /** Entities per place, from (inclusive). */
  from: number;
  word: string;
  hint: string;
  colour: string;
}

export const COUNT_BANDS: readonly CountBand[] = [
  { key: "none", from: 0, word: "Gap · add one", hint: "none yet", colour: "#c62828" },
  { key: "one", from: 1, word: "Thin", hint: "1", colour: "#eb8c3f" },
  { key: "some", from: 2, word: "Served", hint: "2–3", colour: "#5598e7" },
  { key: "many", from: 4, word: "Dense", hint: "4 or more", colour: "#184f95" },
];

export interface CoverageBand {
  key: "low" | "part" | "most" | "full";
  /** Share of places with at least one entity, from (inclusive), 0..1. */
  from: number;
  label: string;
  colour: string;
}

export const COVERAGE_BANDS: readonly CoverageBand[] = [
  { key: "low", from: 0, label: "under 40%", colour: "#c62828" },
  { key: "part", from: 0.4, label: "40–59%", colour: "#eb8c3f" },
  { key: "most", from: 0.6, label: "60–79%", colour: "#5598e7" },
  { key: "full", from: 0.8, label: "80% or more", colour: "#184f95" },
];

export function countBand(count: number): CountBand {
  let band = COUNT_BANDS[0];
  for (const b of COUNT_BANDS) if (count >= b.from) band = b;
  return band;
}

export function coverageBand(share: number): CoverageBand {
  let band = COVERAGE_BANDS[0];
  for (const b of COVERAGE_BANDS) if (share >= b.from) band = b;
  return band;
}

/** Place ID → count, for every place and town with at least one entity. */
export function countsByPlace(network: NetworkManifest): Map<string, { count: number; volume: number | null }> {
  const out = new Map<string, { count: number; volume: number | null }>();
  for (const p of network.places) out.set(p.id, { count: p.count, volume: p.volume });
  for (const t of network.towns) out.set(t.id, { count: t.count, volume: t.volume });
  return out;
}

export interface NetworkFilter {
  band: CountBand["key"] | null;
  districtId: string | null;
}
export const NO_NETWORK_FILTER: NetworkFilter = { band: null, districtId: null };

export function networkPaint(view: GlobeManifest, network: NetworkManifest, filter: NetworkFilter = NO_NETWORK_FILTER): Map<string, FeaturePaint> {
  const counts = countsByPlace(network);
  const paint = new Map<string, FeaturePaint>();
  const active = filter.band !== null || filter.districtId !== null;
  for (const block of view.blocks) {
    const band = countBand(counts.get(block.id)?.count ?? 0);
    const hit = !active || ((!filter.band || band.key === filter.band) && (!filter.districtId || block.districtId === filter.districtId));
    paint.set(`block:${block.id}`, hit ? { fill: band.colour, fillOpacity: 0.72, edgeScale: 1, muted: false } : { fill: NOT_IN_SHEET, fillOpacity: 0.12, edgeScale: 0.4, muted: true });
  }
  for (const district of network.districts) {
    paint.set(
      `district:${district.id}`,
      district.places === 0 ? { fill: NOT_IN_SHEET, fillOpacity: 0.35, edgeScale: 1, muted: false } : { fill: coverageBand(district.covered / district.places).colour, fillOpacity: 0.62, edgeScale: 1, muted: false },
    );
  }
  return paint;
}

/**
 * The places this lens lists: the shared map's places, plus its towns (no outline, never drawn) so they can be searched,
 * selected and listed like any place. A town carries no sales figures (all zero) and no outline.
 */
export function withTowns(view: GlobeManifest, network: NetworkManifest | null): GlobeManifest {
  if (!network || network.towns.length === 0) return view;
  const towns: ManifestBlock[] = network.towns.map((t) => ({
    id: t.id,
    name: t.name,
    lgdCode: 0,
    districtId: t.districtId,
    state: "unresolved",
    reason: `A town in the ${network.lens} list: ${t.note}.`,
    contested: false,
    staff: 0,
    fieldStaff: 0,
    roleCounts: { ASM: 0, PRIMARY: 0, SECONDARY: 0, DSO: 0 },
    vacancies: 0,
    rowIds: [],
    geometry: null,
    noGeometryReason: `No outline: ${t.note}.`,
  }));
  return { ...view, blocks: [...view.blocks, ...towns] };
}

export const isTown = (id: string) => id.startsWith("GT-");

export function formatVolume(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  return v >= 100 ? Math.round(v).toLocaleString("en-IN") : v.toLocaleString("en-IN", { maximumFractionDigits: 1 });
}

export const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");
