/**
 * One visual definition for the map: colours, hatch patterns, the three layers
 * and their legends. The SVG patterns and the legend swatches are generated from
 * the same specs, so a swatch can never drift from what the map draws.
 *
 * Rules the palette follows:
 *   - A light, cool geographic canvas (the globe's blue-white family); white block strokes and slate district outlines keep every boundary
 *     readable, and dark labels carry a light halo. Blue is the selection, teal is "allocated", amber is conflicting
 *     data, and orange is reserved for representative pins, so none of them means anything else.
 *   - Colour is never the only cue: every state that is not plainly "has data"
 *     also has a pattern, and every pattern has a text label in the legend.
 *   - Two different things look different. A block whose allocation is missing
 *     (hatched diagonally, grey) is not the same as an area with no outline at
 *     all (dotted, no outline). Neither is ever drawn as "unallocated".
 */

import { NOT_IN_SHEET } from "../globe/staffing.ts";
import { BAND_RANGE, BAND_WORDS, STAFF_BANDS, type StaffBand } from "./people.ts";

/** The selection (primary blue), the representative pin (orange) and the faint teal lift around the state. */
export const SELECTED = "#2563EB";
export const MARKER = "#EA580C";
export const TEAL = "#0F8B78";

export const MAP_COLOR = {
  /** Cool blue-white, the same family as the globe's stage, so the two maps read as one app. */
  canvas: "#e8f0f9",
  /** Orientation only, and off until asked for. Quiet even when on, so the outlines stay the first thing the eye finds. */
  graticule: "rgba(71, 95, 130, 0.2)",
  graticuleText: "#5f7390",
  /** Cool paper steps, cycled over districts so neighbours read as separate regions without colour. */
  districtTints: ["#f5f8fc", "#eef3fa", "#f7f9fd", "#f1f5fb"],
  districtContext: "#eef3f9",
  /** Thin, muted slate: boundaries stay visible and understated. */
  districtLine: "#9fb1c8",
  districtLineStrong: "#475a78",
  blockFill: "#fbfcfe",
  /** Block outlines on the boundaries layer, where the fill is almost white. */
  blockLine: "#cad6e5",
  /** Block outlines on a status fill (allocation, data quality): white, so each block reads as its own cell. */
  blockLineOnFill: "#ffffff",
  ink: "#172b4d",
  inkSoft: "#4a5b74",
  /** The light halo behind every name and dot. */
  halo: "#f7faff",
  leader: "#8394ab",
  selectedCasing: "#ffffff",
  selected: SELECTED,
  selectedGlow: "rgba(37, 99, 235, 0.07)",
} as const;

/** A soft light falling on the sheet, like the globe's stage. CSS only: no image and no request. */
export const MAP_BACKDROP = "radial-gradient(ellipse at 50% 42%, #f8fbff 0%, #eaf1fa 58%, #dce7f4 100%)";

/** Pin colours. Orange marks a representative; the white ring and core keep it legible on every fill. */
export const PIN_COLOR = {
  body: MARKER,
  bodyHover: "#f06a1f",
  ring: "#ffffff",
  core: "#ffffff",
  glow: "rgba(234, 88, 12, 0.3)",
  /** The selected marker: a dark outline around the same orange body. */
  selectedRing: "#1c2433",
  /** Territory pins whose ASM names disagree, or blocks claimed by several rows, get an amber ring, not a new colour. */
  contested: "#d97706",
} as const;

/**
 * A group of pins is neutral slate, never orange: orange means one representative, so a count on a badge cannot be
 * read as a person. The badge is also a different shape (a stacked card, not a teardrop).
 */
export const CLUSTER_COLOR = {
  face: "#ffffff",
  back: "#eef3f9",
  backEdge: "#c5d2e1",
  edge: "#64748b",
  edgeActive: "#1c2433",
  ink: "#1c2433",
  glow: "rgba(28, 36, 51, 0.28)",
} as const;

// ------------------------------------------------------------- patterns ----

export interface PatternSpec {
  id: string;
  kind: "diagonal" | "cross" | "vertical" | "dots";
  base: string;
  ink: string;
  /** Pattern tile size in screen pixels. */
  size: number;
  /** Stroke width, or dot radius, in screen pixels. */
  weight: number;
}

export const PATTERNS = {
  missing: { id: "pat-missing", kind: "diagonal", base: "#e9eef5", ink: "#a6b4c7", size: 6, weight: 1.2 },
  conflicting: { id: "pat-conflicting", kind: "cross", base: "#fbefd9", ink: "#d99a3a", size: 7, weight: 1.2 },
  variant: { id: "pat-variant", kind: "vertical", base: "#f6f0d6", ink: "#b99a35", size: 6, weight: 1.2 },
  gap: { id: "pat-gap", kind: "dots", base: "#f3f6fa", ink: "#b5c2d3", size: 8, weight: 1 },
} as const satisfies Record<string, PatternSpec>;

export const patternUrl = (spec: PatternSpec): string => `url(#${spec.id})`;

/** CSS background that mirrors a pattern, for legend swatches. */
export function patternSwatch(spec: PatternSpec): string {
  const { base, ink, kind, weight } = spec;
  switch (kind) {
    case "diagonal":
      return `repeating-linear-gradient(45deg,${base} 0 3px,${ink} 3px ${3 + weight}px)`;
    case "cross":
      return `repeating-linear-gradient(45deg,${base} 0 3px,${ink} 3px ${3 + weight}px),repeating-linear-gradient(-45deg,transparent 0 3px,${ink} 3px ${3 + weight}px)`;
    case "vertical":
      return `repeating-linear-gradient(90deg,${base} 0 3px,${ink} 3px ${3 + weight}px)`;
    case "dots":
      return `radial-gradient(circle at 50% 50%,${ink} 0 ${weight}px,transparent ${weight + 0.5}px) 0 0/5px 5px,${base}`;
  }
}

// ----------------------------------------------------------------- fills ----

// --------------------------------------------------------------- legends ----

export interface LegendItem {
  key: string;
  label: string;
  /** CSS `background` for the swatch. */
  swatch: string;
  /** Extra words for the tooltip. */
  title?: string;
}

const GAP_ITEM: LegendItem = {
  key: "gap",
  label: "No outline on the map",
  swatch: patternSwatch(PATTERNS.gap),
  title: "Part of the district with no outline in the data. It is missing geography, not an empty area: its people are still listed.",
};

/**
 * A place's fill: the Globe's colour for its number of people (features/globe/staffing.ts), slightly see-through so the
 * names on it stay readable. A place with nobody listed is the Globe's grey.
 */
export function placeFill(band: StaffBand | null): string {
  return `${band ? band.colour : NOT_IN_SHEET}c7`;
}

/** The key: the Globe's four colours with the same words, then the places the map cannot draw. */
export function legendItems(): LegendItem[] {
  return [
    ...STAFF_BANDS.map((band) => ({
      key: band.key,
      label: `${BAND_WORDS[band.key]} · ${BAND_RANGE[band.key]}`,
      swatch: placeFill(band),
      title: `Places where ${BAND_RANGE[band.key]} work, the same colour as on the Globe.`,
    })),
    GAP_ITEM,
  ];
}

/** Stable tint for a district, so it keeps its shade across renders and layers. */
export function districtTint(lgdCode: number): string {
  const tints = MAP_COLOR.districtTints;
  return tints[Math.abs(Math.trunc(lgdCode)) % tints.length];
}
