import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright-core";
import { buildModel } from "../../src/features/territory/model.ts";
import { BAND_WORDS, STAFF_BANDS, teamPeople } from "../../src/features/territory/people.ts";
import { territoryPins, type PinAnchor } from "../../src/features/territory/representatives.ts";
import { dataset, globeLayer, launch, openPage, runAxe, skipReason, startServer, type Server } from "./harness.mts";

/**
 * The district navigator: a rail inside the map frame when the frame is wide, the details panel's list otherwise. The
 * choice is made by CSS container queries, so these tests read what is actually visible at each window size. Each row and
 * the summary count people per place exactly as the Globe does (people.ts), so the figures are worked out from the
 * Globe's build here, never typed in.
 */
describe("the district navigator in a real browser", { skip: skipReason }, () => {
  let server: Server;
  let browser: Browser;
  let data: Awaited<ReturnType<typeof dataset>>;
  let model: ReturnType<typeof buildModel>;
  let team: ReturnType<typeof teamPeople>;
  let anchors: Map<string, PinAnchor>;

  before(async () => {
    data = await dataset();
    model = buildModel(data);
    team = teamPeople(data);
    anchors = new Map((await globeLayer()).shapes.filter((s) => s.anchor && !s.featureId.startsWith("GD-")).map((s) => [s.featureId, s.anchor!]));
    server = await startServer();
    browser = await launch();
  });
  after(async () => {
    await browser?.close();
    await server?.stop();
  });

  const RAIL = '[data-testid="district-rail"]';
  const PANEL_LIST = '[data-testid="details-panel"] [data-testid="district-list"]';

  const flat = (text: string) => text.replace(/\s+/g, " ").trim();
  /** A band bar's counts, as { low, few, good, many }. */
  const bandCounts = async (within: import("playwright-core").Locator) =>
    Object.fromEntries(await within.locator("[data-band-count]").evaluateAll((els) => els.map((el) => [el.getAttribute("data-band-count"), Number(el.lastElementChild!.textContent)])));

  const open = async (width: number, height: number, hash = "") => {
    const opened = await openPage(browser, width, height);
    await opened.page.goto(`${server.baseUrl}/workspace${hash}`, { waitUntil: "networkidle" });
    await opened.page.locator('[data-testid="map-labels"]').waitFor();
    await opened.page.waitForTimeout(500);
    return opened;
  };

  it("is a rail beside the map on a wide window, and the details panel's list steps aside for it", async () => {
    const { page, context, errors, hosts } = await open(1920, 1080);
    assert.equal(await page.locator(RAIL).isVisible(), true, "the rail is shown");
    assert.equal(await page.locator(`${RAIL} [data-testid="district-row"]`).count(), 23, "one row per district");
    assert.equal(await page.locator(PANEL_LIST).isVisible(), false, "the same list is not shown twice");
    const rail = (await page.locator(RAIL).boundingBox())!;
    const map = (await page.locator('[data-testid="geo-map"]').boundingBox())!;
    const frame = (await page.locator('[data-testid="map-workspace"]').boundingBox())!;
    assert.ok(rail.x >= frame.x && rail.x + rail.width <= map.x + 1, "the rail is inside the frame, left of the map");
    assert.equal(Math.round(rail.width), 256);
    assert.ok(Math.abs(rail.height - map.height) <= 1, "and as tall as the map");
    const summary = page.locator('[data-testid="navigator-summary"]');
    const s = team.summary;
    assert.match(flat(await summary.innerText()), new RegExp(`^State overview West Bengal ${s.places} places, ${s.people} different people\\. Places by people`, "i"));
    assert.deepEqual(await bandCounts(summary), s.byBand, "the summary's band bar counts the state's places as the Globe does");
    const pins = territoryPins(model, anchors).length;
    assert.equal(flat(await page.locator('[data-testid="navigator-pins"]').innerText()), `${pins} ASM pins, one per sales territory`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no sideways scroll");
    assert.deepEqual([...hosts], [new URL(server.baseUrl).host], "no request leaves localhost");
    assert.deepEqual(errors, []);
    await context.close();
  });

  it("is the list in the details panel at a desktop, laptop, tablet and phone size", async () => {
    for (const [w, h] of [
      [1440, 900],
      [1280, 720],
      [820, 1180],
      [390, 844],
    ] as const) {
      const { page, context } = await open(w, h);
      assert.equal(await page.locator(RAIL).isVisible(), false, `${w}: no rail`);
      assert.equal(await page.locator(PANEL_LIST).isVisible(), true, `${w}: the list is in the details panel`);
      assert.equal(await page.locator(`${PANEL_LIST} [data-testid="district-row"]`).count(), 23, `${w}: one row per district`);
      await context.close();
    }
  });

  it("takes the room the details panel gave up: closing the panel at 1440 shows the rail, opening it again hides it", async () => {
    const { page, context } = await open(1440, 900);
    await page.locator('[data-testid="details-toggle"]').click();
    assert.equal(await page.locator(RAIL).isVisible(), true);
    // The map is still wide enough to hold the whole state and its names.
    const map = (await page.locator('[data-testid="geo-map"]').boundingBox())!;
    assert.ok(map.width >= 1000, `the map is ${map.width} px wide`);
    await page.locator('[data-testid="details-toggle"]').click();
    assert.equal(await page.locator(RAIL).isVisible(), false);
    assert.equal(await page.locator(PANEL_LIST).isVisible(), true);
    await context.close();
  });

  it("each row shows its district's people per place in the Globe's colour, the same figures the Globe counts", async () => {
    const { page, context } = await open(1920, 1080);
    const names = (await page.locator(`${RAIL} [data-testid="district-row"]`).evaluateAll((els) => els.map((el) => el.getAttribute("data-district-id")!))).map((id) => model.featureById.get(id)!.name);
    assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)), "A to Z");
    for (const district of data.features.filter((f) => f.kind === "district")) {
      const d = team.byDistrict.get(district.id)!;
      const row = page.locator(`${RAIL} [data-district-id="${district.id}"]`);
      assert.equal(await row.count(), 1, `${district.name} has a row`);
      const text = flat(await row.innerText());
      assert.ok(text.startsWith(district.name), `${district.name}: named`);
      const title = (await row.getAttribute("title")) ?? "";
      const swatch = await row.locator('span[aria-hidden="true"][style]').evaluateAll((els) => els.map((el) => (el as HTMLElement).style.background));
      if (d.average === null) {
        assert.ok(text.includes("no places"), `${district.name}: "${text}" says it has no places`);
        assert.equal(title, `${district.name}: the sheet lists no place here`);
        assert.equal(swatch.length, 0, `${district.name}: no colour for a district with no places`);
      } else {
        assert.ok(text.includes(`${d.average.toFixed(1)} / place`), `${district.name}: "${text}" shows ${d.average.toFixed(1)} / place`);
        assert.equal(title, `${district.name}: ${d.people} people in ${d.places} places, ${d.average.toFixed(1)} per place (${BAND_WORDS[d.band!.key].toLowerCase()})`);
        const colour = STAFF_BANDS.find((b) => b.key === d.band!.key)!.colour;
        const rgb = `rgb(${parseInt(colour.slice(1, 3), 16)}, ${parseInt(colour.slice(3, 5), 16)}, ${parseInt(colour.slice(5, 7), 16)})`;
        assert.deepEqual(swatch, [rgb], `${district.name}: the Globe's colour for ${d.average.toFixed(1)} people per place`);
      }
    }
    await context.close();
  });

  it("picking a row opens that district on the map, marks the row, and the summary follows", async () => {
    const bankura = data.features.find((f) => f.kind === "district" && f.name === "Bankura")!;
    const { page, context } = await open(1920, 1080);
    const row = page.locator(`${RAIL} [data-district-id="${bankura.id}"]`);
    assert.equal(await row.getAttribute("aria-current"), null);
    await row.click();
    await page.waitForFunction(() => document.querySelector('[data-testid="geo-map"]')?.getAttribute("data-level") === "district");
    assert.equal(await row.getAttribute("aria-current"), "true", "the row is marked as the open district");
    assert.equal(await page.evaluate(() => decodeURIComponent(window.location.hash)), `#feature=${bankura.id}`, "the selection is in the address, as for any other pick");
    const d = team.byDistrict.get(bankura.id)!;
    const summary = page.locator('[data-testid="navigator-summary"]');
    assert.match(flat(await summary.innerText()), new RegExp(`^District view Bankura ${d.places} places, ${d.people} different people\\.`, "i"));
    assert.deepEqual(await bandCounts(summary), d.byBand, "the summary's band bar follows to the district");
    assert.equal(await page.locator('path[data-highlight="focus"]').count(), 1, "the district is selected on the map");
    // Going back up clears the mark.
    await page.getByTestId("map-back").click();
    await page.waitForFunction(() => document.querySelector('[data-testid="geo-map"]')?.getAttribute("data-level") === "state");
    assert.equal(await row.getAttribute("aria-current"), null);
    await context.close();
  });

  it("the details panel's list opens a district too", async () => {
    const district = data.features.find((f) => f.kind === "district" && f.name === "Nadia")!;
    const { page, context } = await open(1440, 900);
    await page.locator(`${PANEL_LIST} [data-district-id="${district.id}"]`).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="geo-map"]')?.getAttribute("data-level") === "district");
    await page.locator('[data-testid="details-district"]').waitFor();
    await context.close();
  });

  it("hovering or focusing a row outlines that district on the map, and leaving takes the outline away", async () => {
    const district = data.features.find((f) => f.kind === "district" && f.name === "Murshidabad")!;
    const { page, context } = await open(1920, 1080);
    const outline = page.locator(`path[data-hover="${district.id}"]`);
    const row = page.locator(`${RAIL} [data-district-id="${district.id}"]`);
    assert.equal(await outline.count(), 0);
    await row.hover();
    assert.equal(await outline.count(), 1, "pointer: outlined");
    await page.mouse.move(900, 20);
    assert.equal(await outline.count(), 0, "pointer left: not outlined");
    await row.focus();
    assert.equal(await outline.count(), 1, "keyboard focus: outlined");
    await row.evaluate((el) => (el as HTMLElement).blur());
    assert.equal(await outline.count(), 0, "focus left: not outlined");
    await context.close();
  });

  it("a row is reachable and operable from the keyboard, with a visible focus ring", async () => {
    const district = data.features.find((f) => f.kind === "district" && f.name === "Birbhum")!;
    const { page, context } = await open(1920, 1080);
    const row = page.locator(`${RAIL} [data-district-id="${district.id}"]`);
    await row.focus();
    const ring = await row.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) };
    });
    assert.notEqual(ring.style, "none");
    assert.ok(ring.width >= 2, `a ${ring.width}px focus ring`);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector('[data-testid="geo-map"]')?.getAttribute("data-level") === "district");
    assert.equal(await row.getAttribute("aria-current"), "true");
    await context.close();
  });

  it("a district the sheet lists no place in says so, instead of showing 0.0 people per place", async () => {
    const empty = data.features.filter((f) => f.kind === "district" && team.byDistrict.get(f.id)!.places === 0);
    assert.ok(empty.length > 0, "the Globe's build has districts with no place (Kolkata, Kalimpong)");
    const { page, context } = await open(1920, 1080);
    for (const district of empty) {
      const row = page.locator(`${RAIL} [data-district-id="${district.id}"]`);
      assert.match(flat(await row.innerText()), /no places/);
      assert.match(await row.innerText(), /^[^\d]*$/, "no 0.0");
    }
    // Opening one, the summary says so too and draws no band bar.
    await page.locator(`${RAIL} [data-district-id="${empty[0].id}"]`).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="geo-map"]')?.getAttribute("data-level") === "district");
    const summary = page.locator('[data-testid="navigator-summary"]');
    assert.match(await summary.innerText(), /The sheet lists no place here\./);
    assert.equal(await summary.getByTestId("band-bar").count(), 0);
    await context.close();
  });

  it("accessibility: no axe violation with the rail (wide), with the list in the panel (desktop and phone), or with a district open", async () => {
    for (const [w, h, hash] of [
      [1920, 1080, ""],
      [1920, 1080, "#feature=GD-"],
      [1440, 900, ""],
      [390, 844, ""],
    ] as const) {
      const district = data.features.find((f) => f.kind === "district" && f.name === "Bankura")!;
      const { page, context } = await open(w, h, hash ? `#feature=${encodeURIComponent(district.id)}` : "");
      assert.deepEqual(await runAxe(page), [], `axe at ${w}x${h}${hash ? " with a district open" : ""}`);
      await context.close();
    }
  });
});
