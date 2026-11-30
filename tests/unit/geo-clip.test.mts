import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { intersectRings, subtractRing } from "../../src/features/geo/clip.ts";
import { ringArea, type Point, type Ring } from "../../src/features/geo/geometry.ts";

const square = (x0: number, y0: number, x1: number, y1: number): Ring => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const area = (rings: Ring[]) => rings.reduce((n, r) => n + Math.abs(ringArea(r)), 0);
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`);
const reverse = (ring: Ring): Ring => ring.slice().reverse();

describe("polygon clipping (town cut out of its block)", () => {
  it("intersects two overlapping squares, in either winding", () => {
    for (const a of [square(0, 0, 4, 4), reverse(square(0, 0, 4, 4))]) {
      for (const b of [square(2, 1, 6, 3), reverse(square(2, 1, 6, 3))]) {
        const parts = intersectRings(a, b);
        assert.equal(parts.length, 1);
        near(area(parts), 4); // 2 x 2
        for (const p of parts[0]) assert.ok(p[0] >= 2 - 1e-9 && p[0] <= 4 + 1e-9 && p[1] >= 1 - 1e-9 && p[1] <= 3 + 1e-9);
      }
    }
  });

  it("subtracts so the two pieces tile the original exactly", () => {
    const block = square(0, 0, 4, 4);
    const town = square(2, 1, 6, 3);
    const inside = intersectRings(town, block);
    const rest = subtractRing({ outer: block, holes: [] }, town);
    near(area(inside) + area(rest.map((p) => p.outer)), 16);
    near(area(rest.map((p) => p.outer)), 12);
  });

  it("a cut through the middle splits the subject in two", () => {
    const rest = subtractRing({ outer: square(0, 0, 4, 4), holes: [] }, square(1.5, -1, 2.5, 5));
    assert.equal(rest.length, 2);
    near(area(rest.map((p) => p.outer)), 12);
  });

  it("a cut fully inside leaves a hole; one fully outside changes nothing; a covering cut leaves nothing", () => {
    const inside = subtractRing({ outer: square(0, 0, 4, 4), holes: [] }, square(1, 1, 2, 2));
    assert.equal(inside.length, 1);
    assert.equal(inside[0].holes.length, 1);
    assert.deepEqual(subtractRing({ outer: square(0, 0, 4, 4), holes: [] }, square(5, 5, 6, 6)), [{ outer: square(0, 0, 4, 4), holes: [] }]);
    assert.deepEqual(subtractRing({ outer: square(1, 1, 2, 2), holes: [] }, square(0, 0, 4, 4)), []);
    assert.deepEqual(intersectRings(square(5, 5, 6, 6), square(0, 0, 4, 4)), []);
    near(area(intersectRings(square(1, 1, 2, 2), square(0, 0, 4, 4))), 1);
  });

  it("a non-convex subject gives every separate piece", () => {
    // A U shape cut by a bar across both arms: two pieces.
    const u: Ring = [[0, 0], [5, 0], [5, 5], [4, 5], [4, 1], [1, 1], [1, 5], [0, 5], [0, 0]];
    const parts = intersectRings(u, square(-1, 3, 6, 4));
    assert.equal(parts.length, 2);
    near(area(parts), 2);
  });

  it("refuses degenerate input instead of guessing", () => {
    const touching: Point[] = [[4, 1], [6, 1], [6, 3], [4, 3], [4, 1]]; // shares the edge x = 4
    assert.throws(() => intersectRings(square(0, 0, 4, 4), touching), /share an edge|lies on the other outline/);
  });
});
