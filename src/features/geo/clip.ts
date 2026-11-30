/**
 * Intersection and difference of polygons (Greiner–Hormann), for cutting a town's outline out of the block outline
 * that contains it. Pure; coordinates are [lon, lat].
 *
 * Both inputs are real outlines (e.g. a town and its block from OpenStreetMap): the result only ever uses their own
 * vertices and the points where their edges cross, so no edge is invented. Degenerate input (a vertex exactly on the
 * other outline, or overlapping edges) is refused with an error rather than guessed at, so a build that hits it fails
 * loudly.
 */

import { pointInRing, ringArea, type Point, type Polygon, type Ring } from "./geometry.ts";

const EPS = 1e-12;

interface Node {
  p: Point;
  inter: boolean;
  /** For an intersection: the index of the same point in the other ring's node list. */
  other: number;
  /** For an intersection: moving forward along this ring, the boundary enters the other ring here. */
  entering: boolean;
  visited: boolean;
}

/** A ring without its closing duplicate point. */
function open(ring: Ring): Point[] {
  const out = ring.slice();
  while (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
  if (out.length < 3) throw new Error("clip: a ring needs at least three points");
  return out;
}

interface Crossing {
  a: number;
  alphaA: number;
  b: number;
  alphaB: number;
  p: Point;
}

function crossings(a: Point[], b: Point[]): Crossing[] {
  const out: Crossing[] = [];
  for (let i = 0; i < a.length; i++) {
    const p1 = a[i];
    const p2 = a[(i + 1) % a.length];
    const minX = Math.min(p1[0], p2[0]);
    const maxX = Math.max(p1[0], p2[0]);
    const minY = Math.min(p1[1], p2[1]);
    const maxY = Math.max(p1[1], p2[1]);
    for (let j = 0; j < b.length; j++) {
      const q1 = b[j];
      const q2 = b[(j + 1) % b.length];
      if (Math.max(q1[0], q2[0]) < minX || Math.min(q1[0], q2[0]) > maxX || Math.max(q1[1], q2[1]) < minY || Math.min(q1[1], q2[1]) > maxY) continue;
      const rx = p2[0] - p1[0];
      const ry = p2[1] - p1[1];
      const sx = q2[0] - q1[0];
      const sy = q2[1] - q1[1];
      const denom = rx * sy - ry * sx;
      const qpx = q1[0] - p1[0];
      const qpy = q1[1] - p1[1];
      if (Math.abs(denom) < EPS) {
        // Parallel. Collinear and overlapping edges are degenerate.
        if (Math.abs(qpx * ry - qpy * rx) < EPS) throw new Error("clip: the two outlines share an edge segment");
        continue;
      }
      const t = (qpx * sy - qpy * sx) / denom;
      const u = (qpx * ry - qpy * rx) / denom;
      if (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS) continue;
      if (t < EPS || t > 1 - EPS || u < EPS || u > 1 - EPS) throw new Error("clip: a vertex of one outline lies on the other outline");
      out.push({ a: i, alphaA: t, b: j, alphaB: u, p: [p1[0] + t * rx, p1[1] + t * ry] });
    }
  }
  return out;
}

/** The ring's vertices with the crossings inserted in order along each edge; `slot` maps a crossing to its node. */
function nodeList(ring: Point[], list: Crossing[], edge: (c: Crossing) => number, alpha: (c: Crossing) => number) {
  const nodes: Node[] = [];
  const slot = new Map<Crossing, number>();
  const byEdge = new Map<number, Crossing[]>();
  for (const c of list) byEdge.set(edge(c), [...(byEdge.get(edge(c)) ?? []), c]);
  for (let i = 0; i < ring.length; i++) {
    nodes.push({ p: ring[i], inter: false, other: -1, entering: false, visited: false });
    for (const c of (byEdge.get(i) ?? []).sort((x, y) => alpha(x) - alpha(y))) {
      slot.set(c, nodes.length);
      nodes.push({ p: c.p, inter: true, other: -1, entering: false, visited: false });
    }
  }
  return { nodes, slot };
}

function markEntering(nodes: Node[], other: Point[]): void {
  let inside = pointInRing(nodes[0].p, other);
  for (const node of nodes) {
    if (!node.inter) continue;
    node.entering = !inside;
    inside = !inside;
  }
}

/**
 * The traversal. `forwardA(entering)` / `forwardB(entering)` say which way to walk each ring from a crossing:
 * intersection walks both forward on entering; A minus B walks A forward on leaving B and B forward on entering A.
 */
function traverse(a: Point[], b: Point[], forwardA: (entering: boolean) => boolean, forwardB: (entering: boolean) => boolean): Ring[] | null {
  const list = crossings(a, b);
  if (list.length === 0) return null;
  if (list.length % 2 !== 0) throw new Error("clip: the outlines cross an odd number of times");
  const A = nodeList(a, list, (c) => c.a, (c) => c.alphaA);
  const B = nodeList(b, list, (c) => c.b, (c) => c.alphaB);
  for (const c of list) {
    A.nodes[A.slot.get(c)!].other = B.slot.get(c)!;
    B.nodes[B.slot.get(c)!].other = A.slot.get(c)!;
  }
  markEntering(A.nodes, b);
  markEntering(B.nodes, a);

  const rings: Ring[] = [];
  for (let start = 0; start < A.nodes.length; start++) {
    const first = A.nodes[start];
    if (!first.inter || first.visited) continue;
    const ring: Point[] = [first.p];
    let onA = true;
    let index = start;
    for (let guard = 0; ; guard++) {
      if (guard > (A.nodes.length + B.nodes.length) * 2) throw new Error("clip: traversal did not close");
      const nodes = onA ? A.nodes : B.nodes;
      const node = nodes[index];
      node.visited = true;
      (onA ? B.nodes : A.nodes)[node.other].visited = true;
      const step = (onA ? forwardA : forwardB)(node.entering) ? 1 : -1;
      let i = index;
      for (;;) {
        i = (i + step + nodes.length) % nodes.length;
        if (nodes[i].inter) break;
        ring.push(nodes[i].p);
      }
      const reached = nodes[i];
      reached.visited = true;
      (onA ? B.nodes : A.nodes)[reached.other].visited = true;
      // Back at the crossing this ring started from (seen from either ring): closed.
      if ((onA && i === start) || (!onA && reached.other === start)) break;
      ring.push(reached.p);
      index = reached.other;
      onA = !onA;
    }
    if (ring.length >= 3 && Math.abs(ringArea(ring)) > EPS) rings.push([...ring, ring[0]]);
  }
  return rings;
}

const close = (ring: Point[]): Ring => [...ring, ring[0]];

/** The parts of `subject` that lie inside `clip`. Holes are not supported (the caller checks). */
export function intersectRings(subject: Ring, clip: Ring): Ring[] {
  const a = open(subject);
  const b = open(clip);
  const rings = traverse(a, b, (entering) => entering, (entering) => entering);
  if (rings) return rings;
  if (pointInRing(a[0], b)) return [close(a)];
  if (pointInRing(b[0], a)) return [close(b)];
  return [];
}

/** `subject` with `cut` taken out: polygons, since a cut fully inside the subject leaves a hole. */
export function subtractRing(subject: Polygon, cut: Ring): Polygon[] {
  const a = open(subject.outer);
  const b = open(cut);
  for (const hole of subject.holes) {
    if (crossings(open(hole), b).length > 0) throw new Error("clip: the cut crosses a hole of the subject");
  }
  const rings = traverse(a, b, (entering) => !entering, (entering) => entering);
  if (!rings) {
    if (pointInRing(a[0], b)) return [];
    if (pointInRing(b[0], a)) return [{ outer: close(a), holes: [...subject.holes, close(b)] }];
    return [{ outer: subject.outer, holes: subject.holes }];
  }
  // Each surviving hole goes with the piece that contains it; a hole inside the cut is gone with it.
  return rings.map((outer) => ({
    outer,
    holes: subject.holes.filter((hole) => !pointInRing(hole[0], b) && pointInRing(hole[0], outer)),
  }));
}
