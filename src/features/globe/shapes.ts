/**
 * Turns an overlay outline into polygons in longitude / latitude, and answers "is this point inside it".
 *
 * The coordinate conversion is not re-implemented here: it is `decodePath` (features/geo/layer.ts) and
 * `layerToLngLat` (features/geo/projection.ts), the same reviewed and tested functions the 2D map uses. The
 * Python builder converts independently as a cross-check (tests/unit/globe-overlay.test.mts compares them).
 */

import { decodePath } from "../geo/layer.ts";
import { layerToLngLat } from "../geo/projection.ts";
import type { BBox, OverlayGeometry } from "./types.ts";

export type LngLat = readonly [number, number];
export interface Polygon {
  outer: LngLat[];
  holes: LngLat[][];
}

function inRing(x: number, y: number, ring: readonly LngLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Groups decoded rings into polygons. A ring nested inside an odd number of others is a hole of the smallest
 * ring that contains it; every other ring is an outline. This does not depend on winding order.
 */
export function toPolygons(rings: readonly (readonly LngLat[])[]): Polygon[] {
  const areas = rings.map((ring) => {
    let sum = 0;
    for (let i = 0; i < ring.length; i++) {
      const [x0, y0] = ring[i];
      const [x1, y1] = ring[(i + 1) % ring.length];
      sum += x0 * y1 - x1 * y0;
    }
    return Math.abs(sum / 2);
  });
  const containers = rings.map((ring, index) => {
    const [px, py] = ring[0];
    const inside: number[] = [];
    rings.forEach((other, otherIndex) => {
      if (otherIndex !== index && areas[otherIndex] > areas[index] && inRing(px, py, other)) inside.push(otherIndex);
    });
    return inside;
  });
  const polygons = new Map<number, Polygon>();
  rings.forEach((ring, index) => {
    if (containers[index].length % 2 === 0) polygons.set(index, { outer: [...ring], holes: [] });
  });
  rings.forEach((ring, index) => {
    if (containers[index].length % 2 === 1) {
      const parent = containers[index].reduce((a, b) => (areas[a] < areas[b] ? a : b));
      polygons.get(parent)?.holes.push([...ring]);
    }
  });
  return [...polygons.values()];
}

export function decodeGeometry(geometry: OverlayGeometry): Polygon[] {
  const rings = decodePath(geometry.d).map((ring) =>
    ring.map(([x, y]): LngLat => {
      const { lng, lat } = layerToLngLat(x, y);
      return [lng, lat];
    }),
  );
  return toPolygons(rings);
}

export function pointInPolygons(lng: number, lat: number, polygons: readonly Polygon[]): boolean {
  return polygons.some((p) => inRing(lng, lat, p.outer) && !p.holes.some((hole) => inRing(lng, lat, hole)));
}

export function inBox(lng: number, lat: number, box: BBox): boolean {
  return lng >= box[0] && lng <= box[2] && lat >= box[1] && lat <= box[3];
}

/** Grid points sampled over a shape when spreading pins inside it. */
const SPREAD_SAMPLES = 1600;
/**
 * A point counts as clear of the outline when it is at least this share of the deepest point's distance from it. Kept
 * low so long, thin blocks still offer their whole length, not just a small core around the middle.
 */
const SPREAD_DEPTH = 0.25;
/**
 * A pin's name card (with the marker under it) is about twice as wide as tall. Two cards miss each other when they are
 * a card's width apart side by side OR a card's height apart one above the other, so a vertical gap counts double.
 */
const SPREAD_VERTICAL = 2;

function segmentDistance2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length2 = dx * dx + dy * dy;
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length2));
  const x = ax + t * dx - px;
  const y = ay + t * dy - py;
  return x * x + y * y;
}

/**
 * `count` points for map pins, every one inside the polygons (never in a neighbouring shape) and clear of the outline,
 * spread apart from each other and from `avoid` (the place's name label) as far as the shape allows. Points are
 * chosen in order, so the first item gets the roomiest spot. Deterministic: the same shape gives the same points.
 */
export function spreadInside(polygons: readonly Polygon[], box: BBox, count: number, avoid: LngLat | null = null): LngLat[] {
  if (count <= 0) return [];
  const [w, s, e, n] = box;
  // Work in a local plane where a degree of longitude is shortened to its true length at this latitude.
  const k = Math.cos((((s + n) / 2) * Math.PI) / 180);
  const width = (e - w) * k;
  const height = n - s;
  const fallback: LngLat = avoid ?? [(w + e) / 2, (s + n) / 2];
  if (!(width > 0 && height > 0)) return Array.from({ length: count }, () => fallback);

  const edges: number[][] = [];
  for (const polygon of polygons) {
    for (const ring of [polygon.outer, ...polygon.holes]) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        edges.push([a[0] * k, a[1], b[0] * k, b[1]]);
      }
    }
  }

  const step = Math.sqrt((width * height) / SPREAD_SAMPLES);
  const cols = Math.max(1, Math.round(width / step));
  const rows = Math.max(1, Math.round(height / step));
  const candidates: Array<{ lng: number; lat: number; x: number; y: number; depth: number }> = [];
  for (let r = 0; r < rows; r++) {
    const lat = s + ((r + 0.5) / rows) * height;
    for (let c = 0; c < cols; c++) {
      const lng = w + ((c + 0.5) / cols) * (e - w);
      if (!pointInPolygons(lng, lat, polygons)) continue;
      const x = lng * k;
      let nearest = Infinity;
      for (const [ax, ay, bx, by] of edges) nearest = Math.min(nearest, segmentDistance2(x, lat, ax, ay, bx, by));
      candidates.push({ lng, lat, x, y: lat, depth: Math.sqrt(nearest) });
    }
  }
  if (candidates.length === 0) return Array.from({ length: count }, () => fallback);

  const deepest = Math.max(...candidates.map((p) => p.depth));
  const roomy = candidates.filter((p) => p.depth >= deepest * SPREAD_DEPTH);
  const pool = roomy.length >= count ? roomy : candidates;
  // How far apart two cards are: the larger of the side-by-side and the (doubled) one-above-the-other distance, so
  // cards that clear each other either way count as apart.
  const gap = (ax: number, ay: number, bx: number, by: number) => Math.max(Math.abs(ax - bx), Math.abs(ay - by) * SPREAD_VERTICAL);
  const avoidAt = avoid && pointInPolygons(avoid[0], avoid[1], polygons) ? [avoid[0] * k, avoid[1]] : null;

  // Farthest-point spreading: each pin takes the clear spot farthest from the pins already placed and from the label.
  const chosen: Array<(typeof pool)[number]> = [];
  for (let i = 0; i < count; i++) {
    let best = pool[0];
    let bestRoom = -Infinity;
    for (const p of pool) {
      let room = Infinity;
      for (const q of chosen) room = Math.min(room, gap(p.x, p.y, q.x, q.y));
      // The block's name is a short line of text, smaller than a card: it needs half the room.
      if (avoidAt) room = Math.min(room, 2 * gap(p.x, p.y, avoidAt[0], avoidAt[1]));
      // No pin placed and no label: start from the point farthest from the outline.
      if (room === Infinity) room = p.depth;
      // Rooms within half a grid step are a tie; the deeper point (further from the outline) wins it.
      if (room > bestRoom + step / 2 || (Math.abs(room - bestRoom) <= step / 2 && p.depth > best.depth)) {
        best = p;
        bestRoom = Math.max(room, bestRoom);
      }
    }
    chosen.push(best);
  }
  return chosen.map((p): LngLat => [p.lng, p.lat]);
}
