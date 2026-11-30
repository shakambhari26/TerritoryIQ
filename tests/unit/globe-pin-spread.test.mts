import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { mergeLayer } from "../../src/features/globe/layer-merge.ts";
import { projectManifest } from "../../src/features/globe/overlay-projection.server.ts";
import type { ServerManifest } from "../../src/features/globe/server-types.ts";
import { decodeGeometry, type LngLat, pointInPolygons, type Polygon, spreadInside } from "../../src/features/globe/shapes.ts";

/**
 * A selected block's person pins must stand inside that block's own outline. They used to sit on a ring around the
 * label point sized from the bounding box, which dropped pins into the neighbouring block wherever the outline curved in.
 */

/** A "U": two arms joined at the bottom, with a deep notch between them that belongs to the neighbour. */
const U: Polygon = {
  outer: [
    [88, 26],
    [89, 26],
    [89, 27],
    [88.7, 27],
    [88.7, 26.3],
    [88.3, 26.3],
    [88.3, 27],
    [88, 27],
  ],
  holes: [],
};
const U_BOX = [88, 26, 89, 27] as const;

const apart = (a: LngLat, b: LngLat) => Math.hypot(a[0] - b[0], a[1] - b[1]);

describe("pins spread inside a block's outline", () => {
  it("never puts a pin in the notch of a concave block, where the old ring put them", () => {
    for (let count = 1; count <= 12; count++) {
      const spots = spreadInside([U], U_BOX, count, [88.5, 26.15]);
      assert.equal(spots.length, count);
      for (const [lng, lat] of spots) assert.ok(pointInPolygons(lng, lat, [U]), `${count} pins: ${lng},${lat} is outside the block`);
    }
  });

  it("keeps pins apart and off the outline", () => {
    const spots = spreadInside([U], U_BOX, 4);
    for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) assert.ok(apart(spots[i], spots[j]) > 0.1, "pins spread out");
    for (const [lng, lat] of spots) {
      // Each arm is 0.3 wide and the base 0.3 tall: a pin well inside is at least ~0.05 from every side.
      for (const [dx, dy] of [[0.04, 0], [-0.04, 0], [0, 0.04], [0, -0.04]]) assert.ok(pointInPolygons(lng + dx, lat + dy, [U]), `${lng},${lat} hugs the outline`);
    }
  });

  it("does not cover the block's name label when there is room elsewhere", () => {
    const label: LngLat = [88.5, 26.15];
    for (const spot of spreadInside([U], U_BOX, 3, label)) assert.ok(apart(spot, label) > 0.1);
  });

  it("gives the same spots for the same block every time", () => {
    assert.deepEqual(spreadInside([U], U_BOX, 5), spreadInside([U], U_BOX, 5));
  });

  it("respects holes", () => {
    const square: Polygon = { outer: [[0, 0], [1, 0], [1, 1], [0, 1]], holes: [[[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]]] };
    for (const [lng, lat] of spreadInside([square], [0, 0, 1, 1], 6)) assert.ok(pointInPolygons(lng, lat, [square]));
  });
});

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const overlayPath = join(ROOT, "data", "generated", "globe-overlay.json");
const layerPath = join(ROOT, "data", "generated", "globe-boundaries.json");
const ready = existsSync(overlayPath) && existsSync(layerPath);

describe("pins on every real block outline", { skip: ready ? false : "run npm run data:build-globe first" }, () => {
  it("stands every pin inside its own block, spread across it (the old ring put a pin outside 8 blocks, and bunched Kalchini's)", () => {
    const merged = mergeLayer(projectManifest(JSON.parse(readFileSync(overlayPath, "utf8")) as ServerManifest), JSON.parse(readFileSync(layerPath, "utf8")) as unknown);
    assert.ok(merged.ok, merged.ok ? "" : merged.reason);
    let checked = 0;
    for (const block of merged.overlay.blocks) {
      if (!block.geometry) continue;
      const polygons = decodeGeometry(block.geometry);
      const [w, s, e, n] = block.geometry.bbox;
      const k = Math.cos((((s + n) / 2) * Math.PI) / 180);
      const spots = spreadInside(polygons, block.geometry.bbox, 4, block.geometry.anchor);
      for (const [lng, lat] of spots) assert.ok(pointInPolygons(lng, lat, polygons), `${block.name}: pin at ${lng},${lat} is outside the block`);
      // Name cards are about twice as wide as tall: apart means far enough side by side, or half that one above another.
      // A selected block fills the view, so a fifth of its size is comfortably more than a card's width.
      const size = Math.max((e - w) * k, n - s);
      for (let i = 0; i < spots.length; i++) {
        for (let j = i + 1; j < spots.length; j++) {
          const gap = Math.max(Math.abs(spots[i][0] - spots[j][0]) * k, 2 * Math.abs(spots[i][1] - spots[j][1]));
          assert.ok(gap > size * 0.2, `${block.name}: pins ${i} and ${j} are bunched together`);
        }
      }
      checked++;
    }
    assert.ok(checked > 300, `checked ${checked} blocks`);
  });
});
