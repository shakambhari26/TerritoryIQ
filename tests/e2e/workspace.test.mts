import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright-core";
import { checkPublicAssets, staffNames } from "../../scripts/verify-public-assets.mjs";
import { ROLE_NAME } from "../../src/features/globe/staffing.ts";
import { placeFill } from "../../src/features/territory/map-style.ts";
import { buildModel } from "../../src/features/territory/model.ts";
import { BAND_RANGE, BAND_WORDS, STAFF_BANDS, teamPeople } from "../../src/features/territory/people.ts";
import { STAFF_ROLES, type BoundaryLayer } from "../../src/features/territory/types.ts";
import { clickShape, dataset, globeLayer, hasBuild, launch, openPage, runAxe, skipReason, startServer, type Server } from "./harness.mts";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const LAYER_URL = "/geo/globe-boundaries.json";

/** A GET with an explicit Host header, which `fetch` does not allow, so the host check can be exercised. */
function get(baseUrl: string, urlPath: string, host?: string) {
  return new Promise<{ status: number; location: string | undefined; body: string }>((resolve, reject) => {
    const url = new URL(urlPath, baseUrl);
    const request = http.request(
      { hostname: url.hostname, port: url.port, path: `${url.pathname}${url.search}`, method: "GET", headers: host ? { Host: host } : {} },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => resolve({ status: response.statusCode ?? 0, location: response.headers.location, body: Buffer.concat(chunks).toString("utf8") }));
      },
    );
    request.on("error", reject);
    request.end();
  });
}

/** Waits (up to 4 s) for a selector to match exactly `n` elements; the list filters re-render asynchronously. */
async function expectCount(page: Page, selector: string, n: number) {
  await page.waitForFunction(([sel, want]) => document.querySelectorAll(sel as string).length === want, [selector, n] as const, { timeout: 4000 }).catch(() => {});
  assert.equal(await page.locator(selector).count(), n, `${selector} count`);
}

const flat = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * The Territory Workspace on the Globe's team: the Globe's places, outlines and people (dataset.server.ts reads the team
 * in force), coloured by people per place exactly as the Globe colours it. Every figure is worked out here from the
 * Globe build with the same functions (from-globe.server.ts, people.ts), never typed in, so the page and the Globe cannot
 * drift apart unnoticed. Assertions on names count or compare and never print a name.
 */
describe("territory workspace in a real browser", { skip: skipReason }, () => {
  let server: Server;
  let browser: Browser;
  let data: Awaited<ReturnType<typeof dataset>>;
  let layer: BoundaryLayer;
  let model: ReturnType<typeof buildModel>;
  let team: ReturnType<typeof teamPeople>;

  before(async () => {
    data = await dataset();
    layer = await globeLayer();
    model = buildModel(data);
    team = teamPeople(data);
    server = await startServer();
    browser = await launch();
  });
  after(async () => {
    await browser?.close();
    await server?.stop();
  });

  const places = () => data.features.filter((f) => f.kind === "block");
  const districtByName = (name: string) => data.features.find((f) => f.kind === "district" && f.name === name)!;
  const placeByName = (name: string, districtName?: string) =>
    data.features.find((f) => f.kind === "block" && f.name === name && (!districtName || f.districtId === districtByName(districtName).id))!;

  /** The biggest outlined place with exactly one sheet row, so it is easy to hit with the mouse and a click selects that row. */
  const bigSingleRowPlace = () => {
    const sizes = new Map(layer.shapes.map((s) => [s.featureId, (s.bbox[2] - s.bbox[0]) * (s.bbox[3] - s.bbox[1])]));
    return places()
      .filter((f) => f.boundary && sizes.has(f.id) && (model.claimants.get(f.id) ?? []).length === 1)
      .sort((a, b) => sizes.get(b.id)! - sizes.get(a.id)!)[0];
  };

  it("the Overview's district table opens that district in the Workspace", async () => {
    const { page, context, errors } = await openPage(browser);
    await page.goto(`${server.baseUrl}/`, { waitUntil: "networkidle" });
    const first = page.locator("[data-district-row]").first();
    const id = (await first.getAttribute("data-district-row"))!;
    assert.equal(model.featureById.get(id)?.kind, "district", "a row is a district of the Globe's build");
    await first.getByRole("link").click();
    await page.waitForURL(`**/workspace#feature=${id}`);
    await page.locator(`[data-testid="details-district"][data-feature-id="${id}"]`).waitFor({ timeout: 15_000 });
    await page.locator('[data-testid="geo-map"][data-level="district"]').waitFor();
    assert.deepEqual(errors, []);
    await context.close();
  });

  it("makes no request outside localhost", async () => {
    const { page, context, hosts } = await openPage(browser);
    await page.goto(`${server.baseUrl}/workspace`, { waitUntil: "networkidle" });
    await page.locator('[data-testid="map-svg"]').waitFor();
    assert.deepEqual([...hosts], [new URL(server.baseUrl).host]);
    await context.close();
  });

  it("shows the Globe's team: the same people, places and counts, and says where they come from", async () => {
    const { page, context, errors } = await openPage(browser);
    await page.goto(`${server.baseUrl}/workspace`, { waitUntil: "networkidle" });
    await page.locator('[data-testid="map-svg"]').waitFor();
    const s = team.summary;
    assert.equal(s.places, places().length, "every place the Globe lists has people counted");
    assert.match(await page.getByTestId("workspace-source").innerText(), /^Same team as the Globe · (changed|built) \d/);
    const kpi = async (id: string) => flat(await page.getByTestId(`map-kpi-${id}`).innerText());
    assert.match(await kpi("people"), new RegExp(`^People ${s.people} ${s.fieldStaffPerPlace.toFixed(1)} field staff per place$`, "i"));
    assert.match(await kpi("places"), new RegExp(`^Places covered ${s.places} ${model.summary.blocks.withBoundary} drawn on the map$`, "i"));
    assert.match(await kpi("hire"), new RegExp(`^Hire here first ${s.byBand.low} places with only 1–2 people$`, "i"));
    assert.match(await kpi("vacant"), new RegExp(`^Vacant positions ${s.vacancies} marked vacant in the sheet$`, "i"));
    // Before anything is done the strip is a hint; after the first interaction it is the state's summary.
    assert.match(await page.getByTestId("map-hint").innerText(), /^Red means few people: hire there\. Click a district/);
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
    assert.equal(
      flat(await page.getByTestId("map-summary").innerText()),
      `West Bengal: ${s.people} people in ${s.places} places. ${s.byBand.low} places have only 1–2 people (red): hire there first.`,
    );
    const empty = page.getByTestId("details-empty");
    assert.match(flat(await empty.getByTestId("details-source").innerText()), new RegExp(`The same team as the Globe: ${s.people} people in ${s.places} places`));
    const bands = await empty.locator("[data-band-count]").evaluateAll((els) => els.map((el) => [el.getAttribute("data-band-count"), Number(el.lastElementChild!.textContent)]));
    assert.deepEqual(Object.fromEntries(bands), s.byBand, "the panel's band bar counts the places as the Globe does");
    assert.equal(await empty.locator("ol > li").count(), 3, "a three-step guide");
    assert.deepEqual(errors, []);
    await context.close();
  });

  it("draws the Globe's outlines, one shape per outlined place and district, with the attribution and the coverage", async () => {
    const { page, context, errors } = await openPage(browser);
    await page.goto(`${server.baseUrl}/workspace`, { waitUntil: "networkidle" });
    await page.locator('[data-testid="map-svg"]').waitFor();
    const districts = data.features.filter((f) => f.kind === "district");
    assert.equal(await page.locator("path[data-fid]").count(), layer.shapes.length);
    assert.equal(await page.locator('path[data-fid^="GD-"]').count(), districts.length);
    assert.equal(await page.locator("path[data-band]").count(), places().filter((f) => f.boundary).length, "every outlined place, and only places, carry a colour band");
    assert.match(await page.locator('[data-testid="map-legend"]').innerText(), /OpenStreetMap contributors/);
    assert.match(await page.locator('[data-testid="map-legend"]').innerText(), /provisional/i, "the legend always says so, with the attribution");
    assert.match(await page.locator('[data-testid="map-provisional"]').innerText(), /Provisional boundaries/, "and the chip on the map is always there");
    // The full coverage wording is a disclosure: collapsed until asked for, and an accessible button opens it.
    const toggle = page.locator('[data-testid="map-about-toggle"]');
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    assert.equal(await page.locator('[data-testid="map-coverage"]').isVisible(), false, "collapsed by default");
    assert.equal(await toggle.getAttribute("aria-controls"), await page.locator('[data-testid="map-about"]').getAttribute("id"));
    await toggle.click();
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
    const coverage = flat(await page.locator('[data-testid="map-coverage"]').innerText());
    assert.match(coverage, /^Coverage is not complete\./);
    const drawn = places().filter((f) => f.boundary).length;
    const districtsDrawn = layer.shapes.filter((s) => s.featureId.startsWith("GD-")).length;
    assert.ok(coverage.includes(`${drawn} of ${places().length} places have provisional outlines, and ${districtsDrawn} of ${districts.length} districts`), coverage);
    assert.match(coverage, /show as dotted gaps, which are missing geography: their people are still listed/);
    assert.match(coverage, /No outline has been checked against an authoritative source/);
    assert.equal(/\bofficial (blocks?|places?|total)\b/i.test(coverage), false, "the place total is never called official");
    assert.deepEqual(errors, []);
    await context.close();
  });

  it("downloads no staff name in any script, style, font or image, nor in the outline file", async () => {
    const { page, context } = await openPage(browser);
    const assets: Array<{ url: string; body: Buffer }> = [];
    let layerBody: string | null = null;
    page.on("response", async (response) => {
      const type = response.request().resourceType();
      const url = response.url();
      try {
        if (new URL(url).pathname === LAYER_URL) layerBody = await response.text();
        else if (["script", "stylesheet", "font", "image", "media"].includes(type)) assets.push({ url, body: await response.body() });
      } catch {
        /* a response closed by navigation */
      }
    });
    await page.goto(`${server.baseUrl}/workspace`, { waitUntil: "networkidle" });
    await page.locator('[data-testid="map-svg"]').waitFor();
    const names = staffNames(data);
    assert.ok(names.length > 200, "the check needs the real names");
    assert.ok(assets.some((a) => a.url.endsWith(".js")), "the page's scripts were seen");
    for (const asset of assets) {
      const text = asset.body.toString("utf8");
      assert.equal(names.filter((name: string) => text.includes(name)).length, 0, `${asset.url} contains a staff name`);
    }
    assert.ok(layerBody !== null, "the outline file was fetched");
    assert.equal(names.filter((name: string) => (layerBody as unknown as string).includes(name)).length, 0, "the outline file contains a staff name");
    await context.close();
  });

  it("draws the Globe's outline route as provisional, attributed JSON, and the old Workspace route is gone", async () => {
    const response = await fetch(`${server.baseUrl}${LAYER_URL}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /^application\/json/);
    assert.match(response.headers.get("cache-control") ?? "", /no-store|no-cache|max-age=0/);
    const served = (await response.json()) as BoundaryLayer;
    assert.match(served.meta.status, /^Provisional/);
    assert.match(served.meta.attribution, /OpenStreetMap contributors/);
    assert.match(served.meta.licence, /ODbL/);
    assert.equal(served.shapes.length, layer.shapes.length);
    assert.deepEqual(new Set(served.shapes.map((s) => s.featureId)), new Set(layer.shapes.map((s) => s.featureId)));
    // Every shape is a place or a district of the Globe's build: the Workspace refuses a file with any other.
    const known = new Set(data.features.map((f) => f.id));
    assert.deepEqual(served.shapes.map((s) => s.featureId).filter((id) => !known.has(id)), []);
    const old = await fetch(`${server.baseUrl}/geo/boundaries.json`);
    assert.equal(old.status, 404, "the Workspace's older outline route was removed");
    assert.doesNotMatch(await old.text(), /"shapes"/);
  });

  it("answers only to a loopback Host header", async () => {
    for (const urlPath of ["/", "/workspace", LAYER_URL]) {
      for (const host of ["evil.example", "evil.example:3199", "192.168.1.20:3199", "localhost.evil.example"]) {
        const refused = await get(server.baseUrl, urlPath, host);
        assert.equal(refused.status, 403, `${urlPath} with Host ${host}`);
        assert.match(refused.body, /localhost-only prototype/);
        assert.doesNotMatch(refused.body, /<html|"shapes"|ASM/i, "a refused request receives no page or data");
      }
      const port = new URL(server.baseUrl).port;
      for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]) {
        assert.equal((await get(server.baseUrl, urlPath, host)).status, 200, `${urlPath} with Host ${host}`);
      }
    }
  });

  it("sends the retired Gate P0 map route to the workspace", async () => {
    for (const urlPath of ["/territory-map", "/territory-map/fixture-preview"]) {
      const moved = await get(server.baseUrl, urlPath);
      assert.equal(moved.status, 307, urlPath);
      assert.match(moved.location ?? "", /\/workspace$/);
    }
  });

  it("selects by clicking: a district opens, then a place inside it is selected by ID, kept in the URL, and Escape climbs one level at a time", async () => {
    const { page, context } = await openPage(browser);
    await page.goto(`${server.baseUrl}/workspace`, { waitUntil: "networkidle" });
    await page.locator('[data-testid="map-svg"]').waitFor();
    const place = bigSingleRowPlace();
    const unitId = model.claimants.get(place.id)![0];
    // At state level a click on a place opens its district; the place itself is not selected yet.
    await clickShape(page, place.districtId!);
    await page.locator('[data-testid="details-district"]').waitFor();
    assert.equal(new URL(page.url()).hash, `#feature=${place.districtId}`);
    assert.equal(await page.locator('[data-testid="geo-map"]').getAttribute("data-level"), "district");
    await clickShape(page, place.id);
    await page.locator(`[data-testid="details-feature"][data-feature-id="${place.id}"]`).waitFor();
    assert.equal(new URL(page.url()).hash, `#unit=${unitId}`, "a place with one sheet row selects that row");
    assert.match(await page.locator(`[data-testid="details-feature"] [data-unit-id="${unitId}"]`).innerText(), /picked/);
    assert.equal(await page.locator('[data-testid="geo-map"]').getAttribute("data-level"), "block");
    assert.ok((await page.locator('path[data-highlight="focus"]').count()) > 0, "the selected outline is emphasised");
    await page.locator('[data-testid="geo-map"]').focus();
    await page.keyboard.press("Escape");
    await page.locator('[data-testid="details-district"]').waitFor();
    assert.equal(new URL(page.url()).hash, `#feature=${place.districtId}`);
    await page.keyboard.press("Escape");
    await page.locator('[data-testid="details-empty"]').waitFor();
    assert.equal(new URL(page.url()).hash, "");
    await context.close();
  });

  it("restores a selection from a deep link: a sheet row shows its place, and an invented ID selects nothing", async () => {
    const { page, context } = await openPage(browser);
    const unit = data.units[0];
    const placeId = model.links.get(unit.id)!.featureId!;
    await page.goto(`${server.baseUrl}/workspace#unit=${unit.id}`, { waitUntil: "networkidle" });
    const details = page.locator('[data-testid="details-feature"]');
    await details.waitFor();
    assert.equal(await details.getAttribute("data-feature-id"), placeId, "the row's place, the one the Globe put it on");
    assert.match(await details.locator(`[data-unit-id="${unit.id}"]`).innerText(), new RegExp(`sheet row ${unit.sourceRow}\\b[\\s\\S]*picked`));
    for (const invented of ["NOT-AN-ID", "Nandakumar", "TU-99999", "GB-1"]) {
      await page.goto(`${server.baseUrl}/workspace#unit=${invented}`, { waitUntil: "networkidle" });
      await page.locator('[data-testid="details-empty"]').waitFor();
    }
    await context.close();
  });

  it("zooms, pans and fits with the buttons and the keyboard", async () => {
    const { page, context } = await openPage(browser);
    await page.goto(`${server.baseUrl}/workspace`, { waitUntil: "networkidle" });
    const layerNode = page.locator('[data-testid="map-layer"]');
    await layerNode.waitFor();
    const scale = async () => Number(await layerNode.getAttribute("data-scale"));
    const fit = await scale();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.waitForTimeout(400);
    const zoomedIn = await scale();
    assert.ok(zoomedIn > fit * 1.4, `zoom in: ${fit} -> ${zoomedIn}`);
    await page.getByRole("button", { name: "Zoom out" }).click();
    await page.waitForTimeout(400);
    assert.ok(Math.abs((await scale()) - fit) < fit * 0.05);
    await page.locator('[data-testid="geo-map"]').focus();
    await page.keyboard.press("+");
    await page.keyboard.press("+");
    await page.waitForTimeout(100);
    assert.ok((await scale()) > fit * 1.8);
    await page.keyboard.press("0");
    await page.waitForTimeout(500);
    assert.ok(Math.abs((await scale()) - fit) < fit * 0.02, "0 fits the whole map");
    // Drag pans without changing scale or selecting anything.
    const box = (await page.locator('[data-testid="geo-map"]').boundingBox())!;
    const before = await layerNode.evaluate((el) => (el as SVGElement).style.transform);
    await page.mouse.move(box.x + 100, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + 160, box.y + 340, { steps: 4 });
    await page.mouse.up();
    const after = await layerNode.evaluate((el) => (el as SVGElement).style.transform);
    assert.notEqual(before, after);
    assert.equal(Math.abs((await scale()) - fit) < fit * 0.001, true);
    await page.locator('[data-testid="details-empty"]').waitFor();
    // Fit view is disabled until there is a district or a place with an outline to fit.
    assert.equal(await page.getByRole("button", { name: "Fit view", exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole("button", { name: "Fit view", exact: true }).getAttribute("title"), "Nothing selected to fit");
    assert.equal(await page.locator('[data-testid="map-controls"] button').count(), 6, "zoom in and out, fit state, fit view, reset, grid");
    await context.close();
  });

  it("pans with the on-screen buttons: same step and direction as the arrow keys, no zoom, no selection", async () => {
    const { page, context } = await openPage(browser);
    await page.goto(`${server.baseUrl}/workspace`, { waitUntil: "networkidle" });
    const layerNode = page.locator('[data-testid="map-layer"]');
    await layerNode.waitFor();
    const view = async () => {
      const transform = await layerNode.evaluate((el) => (el as SVGElement).style.transform);
      const [, tx, ty, scale] = transform.match(/translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/)!.map(Number);
      return { tx, ty, scale };
    };
    const STEP = 60; // KEY_PAN in GeoMap.tsx
    const start = await view();

    // Each button moves the view by one key step, exactly as the matching arrow key does.
    const moves: [string, number, number][] = [
      ["Pan left", STEP, 0],
      ["Pan right", -STEP, 0],
      ["Pan up", 0, STEP],
      ["Pan down", 0, -STEP],
    ];
    for (const [name, dx, dy] of moves) {
      const before = await view();
      await page.getByRole("button", { name, exact: true }).click();
      const after = await view();
      assert.ok(Math.abs(after.tx - before.tx - dx) < 1e-6 && Math.abs(after.ty - before.ty - dy) < 1e-6, `${name}: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
      assert.equal(after.scale, before.scale, `${name} must not zoom`);
    }
    const back = await view();
    assert.ok(Math.abs(back.tx - start.tx) < 1e-6 && Math.abs(back.ty - start.ty) < 1e-6, "left+right and up+down cancel");

    // The arrow keys on the map agree with the buttons.
    await page.getByRole("button", { name: "Pan left", exact: true }).click();
    const afterButton = await view();
    await page.getByRole("button", { name: "Pan right", exact: true }).click();
    await page.locator('[data-testid="geo-map"]').focus();
    await page.keyboard.press("ArrowLeft");
    const afterKey = await view();
    assert.ok(Math.abs(afterKey.tx - afterButton.tx) < 1e-6 && Math.abs(afterKey.ty - afterButton.ty) < 1e-6, "ArrowLeft equals the Pan left button");

    // Pressing a pan button never selects or clears anything (the map clears the selection on a bare click).
    await page.locator('[data-testid="details-empty"]').waitFor();

    // All four are real buttons in the tab order, inside a labelled group.
    const group = page.getByRole("group", { name: "Pan map" });
    assert.equal(await group.getByRole("button").count(), 4);
    await group.getByRole("button", { name: "Pan up", exact: true }).focus();
    await page.keyboard.press("Enter");
    assert.equal((await view()).ty - afterKey.ty, STEP, "Enter on a focused pan button pans");
    await context.close();
  });

  it("moves the map to a selection made outside it, but never when a place on the map is clicked", async () => {
    const { page, context } = await openPage(browser);
    await page.goto(`${server.baseUrl}/workspace`, { waitUntil: "networkidle" });
    const layerNode = page.locator('[data-testid="map-layer"]');
    await layerNode.waitFor();
    await page.waitForTimeout(700); // the first view settles once the map has its final size
    const scale = async () => Number(await layerNode.getAttribute("data-scale"));
    const fit = await scale();

    // Opening a district fits it; clicking a place inside it selects without moving the view.
    const place = bigSingleRowPlace();
    await clickShape(page, place.districtId!);
    await page.waitForTimeout(600);
    const districtScale = await scale();
    assert.ok(districtScale > fit * 1.5, `district fit: ${fit} -> ${districtScale}`);
    await clickShape(page, place.id);
    await page.locator(`[data-testid="details-feature"][data-feature-id="${place.id}"]`).waitFor();
    await page.waitForTimeout(500);
    assert.ok(Math.abs((await scale()) - districtScale) < districtScale * 0.001, "a place click must not zoom");

    // A selection from the list zooms to the outline.
    const nandakumar = placeByName("Nandakumar");
    await page.getByTestId("area-list").getByRole("searchbox").fill("nandakumar");
    await page.locator(`[data-area-id="${nandakumar.id}"]`).click();
    await page.waitForTimeout(600);
    const revealed = await scale();
    assert.ok(revealed > fit * 5, `list selection: ${fit} -> ${revealed}`);

    // Fit view is available, and Fit entire state returns to the whole map.
    assert.equal(await page.getByRole("button", { name: "Fit view", exact: true }).isDisabled(), false);
    await page.getByRole("button", { name: "Fit entire state" }).click();
    await page.waitForTimeout(600);
    // The whole state again. Not the very same scale as at first: inside a district the toolbar has a second row (a
    // Back button and a longer breadcrumb), so the map is a little shorter and the fitted state a little smaller.
    const whole = await page.evaluate(() => {
      const map = document.querySelector('[data-testid="geo-map"]')!.getBoundingClientRect();
      const boxes = [...document.querySelectorAll('path[data-fid^="GD-"]')].map((p) => p.getBoundingClientRect());
      const top = Math.min(...boxes.map((b) => b.top));
      const bottom = Math.max(...boxes.map((b) => b.bottom));
      return { inside: top >= map.top - 1 && bottom <= map.bottom + 1, share: (bottom - top) / map.height };
    });
    assert.equal(whole.inside, true, "every district is on the map");
    assert.ok(whole.share > 0.85, `the state fills the map height (${whole.share.toFixed(2)})`);
    assert.ok((await scale()) < revealed / 5 && Math.abs((await scale()) - fit) < fit * 0.1, "and it is the overview scale, give or take the map's height");
    await page.getByRole("button", { name: "Fit view", exact: true }).click();
    await page.waitForTimeout(600);
    assert.ok(Math.abs((await scale()) - revealed) < revealed * 0.02, "Fit view returns to the selected place");
    await context.close();
  });

  it("opens a deep link already zoomed to the selected outline", async () => {
    const { page, context } = await openPage(browser);
    await page.goto(`${server.baseUrl}/workspace`, { waitUntil: "networkidle" });
    const layerNode = page.locator('[data-testid="map-layer"]');
    await layerNode.waitFor();
    const fit = Number(await layerNode.getAttribute("data-scale"));
    const unitId = team.byPlace.get(placeByName("Nandakumar").id)!.unitIds[0];
    await page.goto(`${server.baseUrl}/workspace#unit=${unitId}`, { waitUntil: "networkidle" });
    await layerNode.waitFor();
    await page.waitForTimeout(600);
    assert.ok(Number(await layerNode.getAttribute("data-scale")) > fit * 5);
    await context.close();
  });

  describe("geographic levels and labels", () => {
    const scaleOf = async (page: Page) => Number(await page.locator('[data-testid="map-layer"]').getAttribute("data-scale"));
    /** Lets the fly-to transition and the label fade finish. */
    const settle = (page: Page) => page.waitForTimeout(700);
    const crumbs = async (page: Page) => (await page.locator('[data-testid="map-breadcrumb"]').innerText()).replace(/\s+/g, " ");

    it("names all 23 districts at the overview, inside the map, over nothing else, and with the Globe's names", async () => {
      const { page, context, errors } = await openPage(browser, 1440, 900);
      await page.goto(`${server.baseUrl}/workspace`, { waitUntil: "networkidle" });
      await page.locator('[data-testid="map-labels"]').waitFor();
      await settle(page);
      const labels = await page.evaluate(() =>
        [...document.querySelectorAll('[data-label-kind="district"]')].map((g) => {
          const boxes = [...g.querySelectorAll("text")].map((t) => t.getBoundingClientRect());
          return {
            id: (g as HTMLElement).dataset.labelId!,
            text: [...g.querySelectorAll("text")].map((t) => t.textContent).join(" "),
            left: Math.min(...boxes.map((b) => b.left)),
            right: Math.max(...boxes.map((b) => b.right)),
            top: Math.min(...boxes.map((b) => b.top)),
            bottom: Math.max(...boxes.map((b) => b.bottom)),
          };
        }),
      );
      const districts = new Map(data.features.filter((f) => f.kind === "district").map((f) => [f.id, f.name]));
      assert.equal(districts.size, 23);
      assert.equal(labels.length, districts.size);
      for (const label of labels) assert.equal(label.text, districts.get(label.id));
      // The names stay inside the map and clear of one another and of the controls.
      const map = (await page.locator('[data-testid="geo-map"]').boundingBox())!;
      const controls = [(await page.locator('[data-testid="map-controls"]').boundingBox())!, (await page.locator('[data-testid="pan-controls"]').boundingBox())!];
      for (const [i, a] of labels.entries()) {
        assert.ok(a.left >= map.x && a.right <= map.x + map.width && a.top >= map.y && a.bottom <= map.y + map.height, `${a.text} is inside the map`);
        for (const c of controls) assert.ok(a.right < c.x || a.left > c.x + c.width || a.bottom < c.y || a.top > c.y + c.height, `${a.text} is clear of a control`);
        for (const b of labels.slice(i + 1)) assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, `${a.text} overlaps ${b.text}`);
      }
      assert.deepEqual(errors, []);
      await context.close();
    });

    it("drills from the state to a district to a place, with breadcrumbs and back at every level", async () => {
      const { page, context, errors } = await openPage(browser, 1440, 900);
      await page.goto(`${server.baseUrl}/workspace`, { waitUntil: "networkidle" });
      await page.locator('[data-testid="map-layer"]').waitFor();
      await settle(page);
      const stateScale = await scaleOf(page);
      assert.match(await page.locator('[data-testid="map-level"]').innerText(), /state overview/i);
      assert.equal(await page.locator('[data-testid="map-back"]').count(), 0);

      const bankura = districtByName("Bankura");
      await clickShape(page, bankura.id);
      await page.locator('[data-testid="details-district"]').waitFor();
      await settle(page);
      assert.equal(new URL(page.url()).hash, `#feature=${bankura.id}`);
      assert.match(await page.locator('[data-testid="map-level"]').innerText(), /district view/i);
      assert.match(await crumbs(page), /West Bengal › Bankura/);
      assert.ok((await scaleOf(page)) > stateScale * 2, "the district is fitted");
      // Exactly the district's outlined places are drawn, and no place of any other district.
      const drawnPlaces = await page.locator("path[data-band]").evaluateAll((els) => els.map((el) => el.getAttribute("data-fid")!));
      const placesOfBankura = places().filter((f) => f.districtId === bankura.id);
      const expected = placesOfBankura.filter((f) => f.boundary).map((f) => f.id);
      assert.deepEqual([...drawnPlaces].sort(), [...expected].sort());
      // Place names inside the district: a test of their own below.
      const d = team.byDistrict.get(bankura.id)!;
      const coverage = flat(await page.locator('[data-testid="map-district-coverage"]').innerText());
      assert.ok(coverage.startsWith(`Bankura: ${d.places} places, ${d.average!.toFixed(1)} people per place. ${d.people} different people work here. ${d.hireHere} places have only 1–2 people.`), coverage);
      const withoutOutline = placesOfBankura.length - expected.length;
      assert.equal(/dotted gap/.test(coverage), withoutOutline > 0, "the dotted-gap sentence appears exactly when a place has no outline");

      // Wheel zoom scales this view and does not change the geographic level or the selection.
      const districtScale = await scaleOf(page);
      const box = (await page.locator('[data-testid="geo-map"]').boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, -400);
      await page.waitForTimeout(300);
      assert.ok((await scaleOf(page)) > districtScale * 1.2);
      assert.equal(await page.locator('[data-testid="geo-map"]').getAttribute("data-level"), "district");
      assert.equal(new URL(page.url()).hash, `#feature=${bankura.id}`);
      // Reset returns to the district's own extent.
      await page.getByRole("button", { name: "Reset view" }).click();
      await settle(page);
      assert.ok(Math.abs((await scaleOf(page)) - districtScale) < districtScale * 0.02);

      // A place inside the district.
      const place = placesOfBankura.find((f) => f.boundary && (model.claimants.get(f.id) ?? []).length === 1)!;
      await clickShape(page, place.id);
      await page.locator(`[data-testid="details-feature"][data-feature-id="${place.id}"]`).waitFor();
      assert.equal(await page.locator('[data-testid="geo-map"]').getAttribute("data-level"), "block");
      assert.match(await crumbs(page), new RegExp(`West Bengal › Bankura › ${place.name}`));
      assert.equal(await page.locator('path[data-highlight="focus"]').getAttribute("data-highlight"), "focus");
      assert.ok((await page.locator('[data-label-kind="block"]').count()) > 0);

      // Back up, one level at a time.
      await page.locator('[data-testid="map-back"]').click();
      await page.locator('[data-testid="details-district"]').waitFor();
      assert.equal(new URL(page.url()).hash, `#feature=${bankura.id}`);
      await page.locator('[data-testid="map-back"]').click();
      await page.locator('[data-testid="details-empty"]').waitFor();
      await settle(page);
      assert.ok(Math.abs((await scaleOf(page)) - stateScale) < stateScale * 0.02, "back to the state returns to the state fit");
      assert.equal(await page.locator('[data-testid="geo-map"]').getAttribute("data-level"), "state");
      assert.deepEqual(errors, []);
      await context.close();
    });

    it("names the places inside an open district, with the representative pins shown as they are by default", async () => {
      // The pins are on by default, and a place name keeps clear of a pin. On the Globe's team every outlined place in
      // Bankura has a named person, so every place has a pin at its own label point; the names must still be readable.
      const { page, context } = await openPage(browser, 1440, 900);
      const bankura = districtByName("Bankura");
      await page.goto(`${server.baseUrl}/workspace#feature=${bankura.id}`, { waitUntil: "networkidle" });
      await page.locator('[data-testid="map-labels"]').waitFor();
      await settle(page);
      assert.equal(await page.locator('[data-testid="pins-toggle"]').getAttribute("aria-pressed"), "true", "the pins are shown");
      const named = await page.locator('[data-label-kind="block"]').count();
      // With the pins hidden the same view names most places: the geometry leaves room for them.
      await page.locator('[data-testid="pins-toggle"]').click();
      await settle(page);
      const bare = await page.locator('[data-label-kind="block"]').count();
      assert.ok(bare > 0, `${bare} place names in Bankura with the pins hidden`);
      assert.ok(named > 0, `place names show inside the district with the pins shown (${named} named; ${bare} with the pins hidden)`);
      await context.close();
    });

    it("keeps a control press from changing the level or the selection", async () => {
      const { page, context } = await openPage(browser, 1440, 900);
      const bankura = districtByName("Bankura");
      await page.goto(`${server.baseUrl}/workspace#feature=${bankura.id}`, { waitUntil: "networkidle" });
      await page.locator('[data-testid="map-layer"]').waitFor();
      await settle(page);
      await page.getByRole("button", { name: "Zoom in" }).click();
      await page.getByRole("button", { name: "Pan left", exact: true }).click();
      assert.equal(new URL(page.url()).hash, `#feature=${bankura.id}`);
      assert.equal(await page.locator('[data-testid="geo-map"]').getAttribute("data-level"), "district");
      await context.close();
    });

    it("tells two places of the same name apart: search lists both with their district and selects the right one", async () => {
      const { page, context } = await openPage(browser, 1440, 900);
      await page.goto(`${server.baseUrl}/workspace`, { waitUntil: "networkidle" });
      await page.locator('[data-testid="map-layer"]').waitFor();
      const search = page.locator('[data-testid="map-search"] input[type="search"]');
      assert.equal(await search.getAttribute("placeholder"), "District or place…");
      const twins = places().filter((f) => f.name === "Sankrail");
      assert.equal(twins.length, 2, "the Globe lists two places called Sankrail");
      await search.fill("sankrail");
      const options = page.locator('[data-testid="map-search-results"] [role="option"]');
      await options.first().waitFor();
      assert.equal(await options.count(), 2);
      const text = await options.allInnerTexts();
      assert.ok(text.some((t) => /Howrah district/.test(t)) && text.some((t) => /Jhargram district/.test(t)), text.join(" | "));
      const jhargramSankrail = placeByName("Sankrail", "Jhargram");
      await options.filter({ hasText: "Jhargram district" }).click();
      await page.waitForTimeout(400);
      const hash = new URL(page.url()).hash;
      const picked = hash.startsWith("#unit=") ? model.links.get(decodeURIComponent(hash.slice(6)))!.featureId : decodeURIComponent(hash.replace("#feature=", ""));
      assert.equal(picked, jhargramSankrail.id, "the Jhargram place, not the Howrah one");
      assert.match(await crumbs(page), /West Bengal › Jhargram › Sankrail/);
      await context.close();
    });

    it("searches only inside the focused district until the box is unticked", async () => {
      const { page, context } = await openPage(browser, 1440, 900);
      const jhargram = districtByName("Jhargram");
      await page.goto(`${server.baseUrl}/workspace#feature=${jhargram.id}`, { waitUntil: "networkidle" });
      const search = page.locator('[data-testid="map-search"] input[type="search"]');
      assert.equal(await search.getAttribute("placeholder"), "Places in Jhargram…");
      await search.fill("howrah");
      assert.match(await page.locator('[data-testid="map-search-results"]').innerText(), /No district or block matches/);
      await page.getByLabel("Only in Jhargram").uncheck();
      await page.locator('[data-testid="map-search-results"] [role="option"]').first().waitFor();
      assert.ok((await page.locator('[data-testid="map-search-results"] [role="option"]').count()) > 0);
      await context.close();
    });

    it("colours every place by its people exactly as the Globe does, with the key to say so and no other layer", async () => {
      const { page, context } = await openPage(browser, 1440, 900);
      await page.goto(`${server.baseUrl}/workspace`, { waitUntil: "networkidle" });
      await page.locator('[data-testid="map-layer"]').waitFor();
      const drawn = await page.locator("path[data-band]").evaluateAll((els) => els.map((el) => [el.getAttribute("data-fid")!, el.getAttribute("data-band")!, el.getAttribute("fill")!]));
      assert.equal(drawn.length, places().filter((f) => f.boundary).length);
      const wrong = drawn.filter(([id, band, fill]) => {
        const p = team.byPlace.get(id);
        return band !== (p?.band.key ?? "none") || fill !== placeFill(p?.band ?? null);
      });
      assert.deepEqual(wrong, [], "a place's band or fill differs from the Globe's count of its people");
      const byBand: Record<string, number> = {};
      for (const [, band] of drawn) byBand[band] = (byBand[band] ?? 0) + 1;
      const expected: Record<string, number> = {};
      for (const f of places().filter((x) => x.boundary)) {
        const key = team.byPlace.get(f.id)?.band.key ?? "none";
        expected[key] = (expected[key] ?? 0) + 1;
      }
      assert.deepEqual(byBand, expected);
      assert.ok(Object.keys(byBand).length >= 4, "all four colours are in use on the real team");
      // No allocation or data-quality colouring is left, and no switch between layers.
      assert.equal(await page.locator("path[data-state]").count(), 0, "no outline is coloured by allocation state");
      for (const name of ["Boundaries", "Allocation status", "Data quality"]) assert.equal(await page.getByRole("button", { name, exact: true }).count(), 0, `no "${name}" layer button`);
      // The key names every colour with its words and range, and what a dotted gap and the selection are.
      const key = page.locator('[data-testid="legend-items"]');
      assert.match(flat(await key.locator("xpath=..").innerText()), /^People working in a place/);
      const items = (await key.locator("li").allInnerTexts()).map(flat);
      assert.deepEqual(items.slice(0, 6), [...STAFF_BANDS.map((b) => `${BAND_WORDS[b.key]} · ${BAND_RANGE[b.key]}`), "No outline on the map"].concat("Selected"));
      await context.close();
    });

    it("a district the sheet lists no place in says so, and nothing is invented for it", async () => {
      const empty = data.features.filter((f) => f.kind === "district" && team.byDistrict.get(f.id)!.places === 0);
      assert.ok(empty.some((f) => f.name === "Kolkata"), "Kolkata has no place of its own in the Globe's build");
      const { page, context } = await openPage(browser, 1440, 900);
      for (const district of empty) {
        await page.goto(`${server.baseUrl}/workspace#feature=${district.id}`, { waitUntil: "networkidle" });
        const details = page.locator(`[data-testid="details-district"][data-feature-id="${district.id}"]`);
        await details.waitFor();
        assert.match(await details.innerText(), /The sheet lists no place here\./);
        assert.match(flat(await page.locator('[data-testid="map-district-coverage"]').innerText()), new RegExp(`^${district.name}: 0 places\\.`));
        assert.equal(await page.locator("path[data-band]").count(), 0, `nothing is drawn as a place of ${district.name}`);
      }
      await context.close();
    });

    it("collapses the details panel to give the map the full width, and opens it again", async () => {
      const { page, context } = await openPage(browser, 1440, 900);
      await page.goto(`${server.baseUrl}/workspace`, { waitUntil: "networkidle" });
      const width = async () => (await page.locator('[data-testid="geo-map"]').boundingBox())!.width;
      const open = await width();
      assert.equal(await page.locator('[data-testid="district-rail"]').isVisible(), false, "with the panel open there is no room for the rail");
      await page.locator('[data-testid="details-toggle"]').click();
      assert.equal(await page.locator('[data-testid="details-panel"]').isVisible(), false);
      // The freed width (the panel and its gap, 372 px) is shared by the map and the district rail that appears (256 px), so the map gains about 116 px.
      assert.equal(await page.locator('[data-testid="district-rail"]').isVisible(), true, "the district rail takes the room");
      assert.ok((await width()) > open + 100, "and the map still gains width");
      await page.locator('[data-testid="details-toggle"]').click();
      assert.equal(await page.locator('[data-testid="details-panel"]').isVisible(), true);
      await context.close();
    });

    it("is usable on a phone: the map fits, names show, a district opens, and the details panel opens below it", async () => {
      const { page, context } = await openPage(browser, 390, 844);
      await page.goto(`${server.baseUrl}/workspace`, { waitUntil: "networkidle" });
      await page.locator('[data-testid="map-labels"]').waitFor();
      await settle(page);
      const map = (await page.locator('[data-testid="geo-map"]').boundingBox())!;
      assert.ok(map.width >= 340 && map.height >= 380, `map ${map.width} x ${map.height}`);
      const named = await page.locator('[data-label-kind="district"]').count();
      const dotted = await page.locator("[data-hidden-label]").count();
      assert.equal(named + dotted, 23, "every district is named or marked");
      assert.ok(named >= 15, `${named} names at phone width`);
      const controls = (await page.locator('[data-testid="map-controls"]').boundingBox())!;
      assert.ok(controls.x >= map.x && controls.x + controls.width <= map.x + map.width);
      await clickShape(page, districtByName("Bankura").id);
      await page.locator('[data-testid="details-district"]').waitFor();
      await settle(page);
      assert.equal(await page.locator('[data-testid="geo-map"]').getAttribute("data-level"), "district");
      await page.getByRole("button", { name: "Details ↓" }).click();
      await page.waitForTimeout(600);
      assert.equal(await page.locator('[data-testid="details-panel"]').isVisible(), true);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 0, `overflows by ${overflow}px`);
      await context.close();
    });
  });

  it("lists every place, fewest people first, and finds them by band, district, place or person", async () => {
    const { page, context } = await openPage(browser);
    await page.goto(`${server.baseUrl}/workspace`, { waitUntil: "networkidle" });
    const list = page.getByTestId("area-list");
    assert.equal(await list.getByRole("heading", { level: 2 }).innerText(), "Find a place");
    const total = places().length;
    assert.equal(await page.getByTestId("area-count").innerText(), `Showing ${total} of ${total} places`);
    const filterButtons = (await page.getByTestId("band-filter").getByRole("button").allInnerTexts()).map(flat);
    assert.deepEqual(filterButtons, [`All places ${total}`, ...STAFF_BANDS.map((b) => `${BAND_WORDS[b.key]} ${team.summary.byBand[b.key]}`)]);

    // Every place once (not every sheet row), fewest people first.
    const ids = await page.locator("[data-area-id]").evaluateAll((els) => els.map((el) => [el.getAttribute("data-area-id")!, el.getAttribute("data-band")!]));
    assert.equal(ids.length, total);
    assert.deepEqual(new Set(ids.map(([id]) => id)), new Set(places().map((f) => f.id)), "the list holds the Globe's places");
    const people = ids.map(([id]) => team.byPlace.get(id)?.people ?? 0);
    assert.ok(people.every((n, i) => i === 0 || n >= people[i - 1]), "fewest people first");
    assert.deepEqual(ids.filter(([id, band]) => band !== (team.byPlace.get(id)?.band.key ?? "none")), [], "each item carries its place's band");

    // A band, then a district within it.
    const hire = page.getByTestId("band-filter").getByRole("button", { name: new RegExp(`^${BAND_WORDS.low}`) });
    await hire.click();
    assert.equal(await hire.getAttribute("aria-pressed"), "true");
    await expectCount(page, "[data-area-id]", team.summary.byBand.low);
    assert.equal(await page.locator('[data-area-id]:not([data-band="low"])').count(), 0);
    const bankura = districtByName("Bankura");
    await page.getByLabel("Filter by district").selectOption(bankura.id);
    await expectCount(page, "[data-area-id]", team.byDistrict.get(bankura.id)!.byBand.low);
    assert.match(await page.getByTestId("area-count").innerText(), new RegExp(`^Showing ${team.byDistrict.get(bankura.id)!.byBand.low} of ${total} places`));
    await page.getByRole("button", { name: "Reset filters" }).click();
    await expectCount(page, "[data-area-id]", total);

    // Search reads the place, its district and the people who work there, as the haystack below does.
    const haystack = (id: string) => {
      const f = model.featureById.get(id)!;
      const p = team.byPlace.get(id);
      const names = p ? STAFF_ROLES.flatMap((r) => p.byRole[r]).join(" ") : "";
      return `${f.name} ${model.featureById.get(f.districtId!)?.name ?? ""} ${names}`.toLowerCase();
    };
    const search = list.getByRole("searchbox");
    await search.fill("nandakumar");
    await expectCount(page, "[data-area-id]", places().filter((f) => haystack(f.id).includes("nandakumar")).length);
    // A person: the name of someone who works in Nandakumar finds every place they work in.
    const nandakumar = placeByName("Nandakumar");
    const person = STAFF_ROLES.flatMap((r) => team.byPlace.get(nandakumar.id)!.byRole[r]).at(-1)!.toLowerCase();
    await search.fill(person);
    const theirs = places().filter((f) => haystack(f.id).includes(person)).map((f) => f.id);
    assert.ok(theirs.includes(nandakumar.id));
    await expectCount(page, "[data-area-id]", theirs.length);
    await search.fill("nandakumar");
    await page.locator(`[data-area-id="${nandakumar.id}"]`).click();
    await page.locator(`[data-testid="details-feature"][data-feature-id="${nandakumar.id}"]`).waitFor();
    assert.equal(new URL(page.url()).hash, `#feature=${nandakumar.id}`);
    assert.equal(await page.locator(`[data-area-id="${nandakumar.id}"]`).getAttribute("aria-current"), "true");
    await context.close();
  });

  it("a place shows its people by role, combined over every sheet row placed there, and never as conflicting", async () => {
    // A place where the sheet lists several rows: the Globe combines them, so the Workspace does too.
    const shared = places()
      .map((f) => ({ f, p: team.byPlace.get(f.id)! }))
      .filter(({ f, p }) => p && p.unitIds.length >= 2 && f.boundary)
      .sort((a, b) => b.p.unitIds.length - a.p.unitIds.length || b.p.vacancies - a.p.vacancies)[0];
    assert.ok(shared, "the Globe's build has a place with two or more sheet rows");
    const { f: place, p } = shared;
    const { page, context, errors } = await openPage(browser);
    await page.goto(`${server.baseUrl}/workspace#feature=${place.id}`, { waitUntil: "networkidle" });
    const details = page.locator(`[data-testid="details-feature"][data-feature-id="${place.id}"]`);
    await details.waitFor();
    const text = await details.innerText();
    assert.doesNotMatch(text, /conflict/i, "rows that share a place are never conflicting");
    assert.match(text, new RegExp(`From the sheet \\(${p.unitIds.length} rows, combined here\\)`));
    assert.equal(
      flat(await details.getByTestId("place-headcount").innerText()),
      `${p.people} ${p.people === 1 ? "person" : "people"} · ${p.fieldStaff} field staff${p.vacancies > 0 ? ` · ${p.vacancies} vacant` : ""}`,
    );
    assert.equal(await details.locator(`[data-band="${p.band.key}"]`).count() > 0, true, "the band chip is the place's band");
    for (const unitId of p.unitIds) {
      const unit = model.unitById.get(unitId)!;
      assert.match(await details.locator(`[data-unit-id="${unitId}"]`).innerText(), new RegExp(`sheet row ${unit.sourceRow}\\b`));
    }
    // Names grouped by role, in the sheet's role order, with the vacant markers. Compared, never printed.
    const shown = await details.getByTestId("people-by-role").evaluate((ul) =>
      [...ul.children].map((li) => ({
        role: li.querySelector("p")!.textContent!.trim(),
        items: [...li.querySelectorAll("ul > li")].map((x) => x.textContent!.trim()),
      })),
    );
    const want = STAFF_ROLES.filter((r) => p.byRole[r].length > 0 || p.vacantByRole[r] > 0).map((r) => ({
      role: ROLE_NAME[r],
      items: [...p.byRole[r], ...(p.vacantByRole[r] > 0 ? [`Vacant${p.vacantByRole[r] > 1 ? ` × ${p.vacantByRole[r]}` : ""}`] : [])],
    }));
    assert.deepEqual(shown.map((g) => g.role), want.map((g) => g.role), "the roles, in the sheet's order");
    assert.ok(JSON.stringify(shown) === JSON.stringify(want), "each role lists exactly the Globe's names for this place and its vacant markers");
    // On the map, the outline carries the same band.
    assert.equal(await page.locator(`path[data-fid="${place.id}"]`).getAttribute("data-band"), p.band.key);
    // The sales territory a row belongs to opens as a set of places.
    await details.locator(`[data-unit-id="${p.unitIds[0]}"] button`).click();
    await page.locator('[data-testid="details-territory"]').waitFor();
    assert.deepEqual(errors, []);
    await context.close();
  });

  it("team changes are made on the Globe: the details link there, and the Workspace edits nothing itself", async () => {
    const { page, context } = await openPage(browser);
    const place = bigSingleRowPlace();
    for (const hash of [`#feature=${place.id}`, `#feature=${place.districtId}`]) {
      await page.goto(`${server.baseUrl}/workspace${hash}`, { waitUntil: "networkidle" });
      await page.locator('[data-testid="details-feature"], [data-testid="details-district"]').first().waitFor();
      const link = page.getByTestId("team-change-link");
      assert.equal(await link.count(), 1, hash);
      assert.equal(await link.getAttribute("href"), "/globe#team-manager", hash);
      assert.match(await link.innerText(), /Make a team change on the Globe/);
      // No form, no text field but the two searches, no local changes and nothing kept in the browser.
      assert.equal(await page.locator("form, textarea, [data-testid='local-changes-bar'], [data-testid='staff-form']").count(), 0, `${hash}: no editing in the Workspace`);
      assert.equal(await page.locator('[data-testid="workspace"] input:not([type="search"]):not([type="checkbox"])').count(), 0, `${hash}: no input but search`);
      assert.deepEqual(await page.evaluate(() => Object.keys(window.localStorage)), [], `${hash}: nothing is stored in the browser`);
    }
    await page.getByTestId("team-change-link").click();
    await page.waitForURL("**/globe#team-manager");
    await context.close();
  });

  it("shows a place the Globe cannot draw as a gap with its people, not as an invented shape", async () => {
    const { page, context } = await openPage(browser);
    const gap = placeByName("Banarhat");
    assert.equal(gap.boundary, null, "the Globe has no outline for Banarhat (a newer block)");
    const town = placeByName("Siliguri");
    assert.ok(town.boundary && layer.shapes.some((s) => s.featureId === town.id), "Siliguri is drawn from its OpenStreetMap town outline");
    assert.ok(!layer.shapes.some((s) => s.featureId === gap.id));
    await page.goto(`${server.baseUrl}/workspace#feature=${gap.id}`, { waitUntil: "networkidle" });
    const details = page.locator(`[data-testid="details-feature"][data-feature-id="${gap.id}"]`);
    await details.waitFor();
    assert.match(await details.innerText(), /No outline:/);
    assert.match(await details.innerText(), /Its people are still counted/);
    assert.equal((await details.getByTestId("people-by-role").count()) > 0, team.byPlace.get(gap.id)!.people > 0, "its people are listed");
    assert.match(await page.locator('[data-testid="map-gap-notice"]').innerText(), /Banarhat has no outline on this map/);
    assert.equal(await page.locator(`path[data-fid="${gap.id}"]`).count(), 0, "nothing is drawn for it");
    assert.equal(await page.locator('path[data-highlight="focus"]').count(), 0);
    // The list keeps it, marked.
    await page.getByTestId("area-list").getByRole("searchbox").fill("banarhat");
    assert.match(await page.locator(`[data-area-id="${gap.id}"]`).innerText(), /no outline on the map/);
    await context.close();
  });

  it("keeps a sales territory out of geography: its view is the set of places its rows sit on", async () => {
    const { page, context } = await openPage(browser);
    const territory = data.salesTerritories.find((t) => t.label === "BANKURA")!;
    await page.goto(`${server.baseUrl}/workspace#territory=${territory.id}`, { waitUntil: "networkidle" });
    const details = page.locator(`[data-testid="details-territory"][data-territory-id="${territory.id}"]`);
    await details.waitFor();
    assert.match(await details.innerText(), /Sales territory \(the sheet's DISTRICT column\)/);
    const placeIds = [...new Set(territory.unitIds.map((id) => model.links.get(id)!.featureId!))];
    assert.match(await details.innerText(), new RegExp(`${placeIds.length} places`));
    assert.equal(await details.getByRole("button").count(), placeIds.length, "one button per place");
    const outlined = placeIds.filter((id) => layer.shapes.some((s) => s.featureId === id)).length;
    assert.ok(outlined > 0);
    assert.equal(await page.locator('path[data-highlight="member"]').count(), outlined);
    await context.close();
  });

  it("stays useful when the outline file is unavailable", async () => {
    const { page, context } = await openPage(browser);
    await page.route(`**${LAYER_URL}`, (route) => route.abort());
    await page.goto(`${server.baseUrl}/workspace`, { waitUntil: "networkidle" });
    await page.locator('[data-testid="map-empty-state"]').waitFor();
    assert.match(await page.locator('[data-testid="map-empty-state"]').innerText(), /No boundary layer available/);
    assert.match(await page.locator('[data-testid="map-empty-state"]').innerText(), /could not be loaded/);
    assert.equal(await page.locator("path[data-fid]").count(), 0, "nothing is drawn");
    const total = places().length;
    assert.equal(await page.getByTestId("area-count").innerText(), `Showing ${total} of ${total} places · outlines not loaded`);
    const jangipara = placeByName("Jangipara");
    await page.getByTestId("area-list").getByRole("searchbox").fill("jangipara");
    await page.locator(`[data-area-id="${jangipara.id}"]`).click();
    const details = page.locator(`[data-testid="details-feature"][data-feature-id="${jangipara.id}"]`);
    await details.waitFor();
    assert.match(await details.innerText(), /The outlines are not loaded, so nothing is drawn/);
    assert.ok((await details.getByTestId("people-by-role").count()) > 0, "the people are still listed");
    await context.close();
  });

  it("refuses an outline file that fails validation instead of drawing it", async () => {
    const { page, context } = await openPage(browser);
    await page.route(`**${LAYER_URL}`, (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify({ shapes: [{ featureId: "GB-1", d: "M0 0", bbox: [0, 0, 1, 1] }] }) }),
    );
    await page.goto(`${server.baseUrl}/workspace`, { waitUntil: "networkidle" });
    await page.locator('[data-testid="map-empty-state"]').waitFor();
    assert.match(await page.locator('[data-testid="map-empty-state"]').innerText(), /was refused/);
    assert.equal(await page.locator("path[data-fid]").count(), 0);
    await context.close();
  });

  it("has no serious accessibility violations on the overview or the workspace", async () => {
    const { page, context } = await openPage(browser);
    const nandakumar = placeByName("Nandakumar");
    for (const route of [
      "/",
      "/workspace",
      `/workspace#unit=${team.byPlace.get(nandakumar.id)!.unitIds[0]}`,
      `/workspace#feature=${districtByName("Bankura").id}`,
      `/workspace#territory=${data.salesTerritories[0].id}`,
    ]) {
      await page.goto(`${server.baseUrl}${route}`, { waitUntil: "networkidle" });
      await page.waitForTimeout(500);
      const violations = await runAxe(page);
      const serious = violations.filter((v: { impact: string }) => v.impact === "serious" || v.impact === "critical");
      assert.deepEqual(serious, [], `${route}: ${JSON.stringify(violations)}`);
    }
    await context.close();
  });

  it("does not overflow horizontally on a phone", async () => {
    const { page, context } = await openPage(browser, 390, 844);
    for (const route of ["/", "/workspace"]) {
      await page.goto(`${server.baseUrl}${route}`, { waitUntil: "networkidle" });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 0, `${route} overflows by ${overflow}px`);
    }
    await context.close();
  });
});

describe("the production build exposes no team data as a public asset", { skip: hasBuild ? false : "run `npm run data:build-globe` and `npm run build` first" }, () => {
  it("finds no staff name or outline-layer ID in public/ or .next/static, no name in Globe output, and no data file in public/", async () => {
    const data = await dataset();
    const meta = (await globeLayer()).meta;
    assert.ok(meta.datasetId, "the outline file has a dataset ID to look for");
    const result = checkPublicAssets(ROOT, { names: staffNames(data), layerDatasetId: meta.datasetId });
    assert.equal(result.problems.length, 0, `${result.problems.length} problems (files with a staff name or the layer ID, or a data file in public/): ${result.problems.map((p: string) => p.replace(/ contains .*/, "")).join(", ")}`);
    assert.ok(result.namesChecked > 200, `${result.namesChecked} names checked`);
    assert.ok(result.assetFilesScanned > 5, `${result.assetFilesScanned} public files scanned`);
  });
});
