import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright-core";
import { staffNames, walk } from "../../scripts/verify-public-assets.mjs";
import { serialiseOverlay, type Change } from "../../src/features/allocation/overlay.ts";
import { formatCount } from "../../src/features/territory/format.ts";
import { BAND_WORDS, teamPeople } from "../../src/features/territory/people.ts";
import { leakedNames } from "../unit/helpers/leaked-names.mts";
import { dataset, launch, openPage, skipReason, startServer, type Server } from "./harness.mts";

const ROOT = path.resolve(import.meta.dirname, "..", "..");

/** Field names of the team data that would mean the dataset itself, not the Overview's counts, was sent to the browser. */
const DATA_FIELDS = /names\\*"\s*:|blockLabel|sourceRow|byRole|vacantByRole|unitIds|"slots"|\\"slots\\"|salesTerritoryId/;

/**
 * The Territory Overview (`/`) shows the Globe's team in numbers and must not send a staff name to the browser. It is a
 * server component: it renders counts and place names, and nothing of the team data is serialised for the browser. The
 * scans read the real names from the Globe's build but only ever report how many were found, never the names, so a
 * failure does not write a name to the log. `/workspace` is the positive control: it shows who works where by design,
 * so the same scan must find names there. Every figure is worked out here from the Globe's build with the Globe's own
 * counting (people.ts).
 */
describe("the Territory Overview sends no staff name to the browser", { skip: skipReason }, () => {
  let server: Server;
  let browser: Browser;
  let data: Awaited<ReturnType<typeof dataset>>;
  let team: ReturnType<typeof teamPeople>;
  let names: string[];

  before(async () => {
    data = await dataset();
    team = teamPeople(data);
    names = staffNames(data);
    assert.ok(names.length > 200, `the scan needs the real names (${names.length})`);
    server = await startServer();
    browser = await launch();
  });
  after(async () => {
    await browser?.close();
    await server?.stop();
  });

  const text = async (urlPath: string, headers: Record<string, string> = {}) => {
    const response = await fetch(`${server.baseUrl}${urlPath}`, { headers });
    assert.equal(response.status, 200, urlPath);
    return response.text();
  };

  it("the homepage HTML contains no staff name and no team data, only the Overview's counts", async () => {
    const html = await text("/");
    assert.match(html, /Territory Overview/);
    assert.match(html, /data-testid="overview"/, "the Overview rendered with its data, not the data-missing state");
    assert.match(html, /data-district-row=/, "the district table is in the page");
    assert.equal(leakedNames(html, names), 0, "staff names found in the homepage HTML");
    assert.doesNotMatch(html, DATA_FIELDS, "no slot, row label, row number or per-role list is serialised into the page");
  });

  it("the homepage's RSC payload carries the rendered Overview and no staff name", async () => {
    const flight = await text("/", { RSC: "1" });
    assert.match(flight, /data-district-row/, "the payload is the Overview, rendered on the server");
    assert.equal(leakedNames(flight, names), 0, "staff names found in the homepage RSC payload");
    assert.doesNotMatch(flight, DATA_FIELDS, "no team data is passed to a client component");
  });

  it("the homepage files in the build contain no staff name", async () => {
    const appDir = path.join(ROOT, ".next", "server", "app");
    const homepage = [...walk(appDir)].filter((file: string) => /^index(\.|$)/.test(path.relative(appDir, file).split(path.sep)[0]));
    assert.ok(homepage.length >= 2, `${homepage.length} homepage files found (the prerendered shell and its metadata at least)`);
    let withNames = 0;
    for (const file of homepage) if (leakedNames(await readFile(file, "utf8"), names) > 0) withNames++;
    assert.equal(withNames, 0, "homepage build files containing staff names");
  });

  it("positive control: the scan does find staff names in the workspace, which shows them by design", async () => {
    const found = leakedNames(await text("/workspace"), names);
    assert.ok(found > 200, `${found} of ${names.length} names found in /workspace`);
  });

  /** The numbers in a card, in order, with the thousands separators removed. */
  const numbers = (content: string) => (content.match(/\d[\d,.]*/g) ?? []).map((n) => Number(n.replace(/,/g, "")));

  async function readFigures(page: Page) {
    const card = async (id: string) => numbers(await page.locator(`[data-testid="${id}"]`).innerText());
    const rows = await page.locator("[data-district-row]").evaluateAll((els) =>
      els.map((el) => ({
        id: el.getAttribute("data-district-row"),
        name: el.querySelector("th")!.textContent!.trim(),
        href: el.querySelector("th a")!.getAttribute("href"),
        cells: [...el.querySelectorAll("td")].map((td) => (td as HTMLElement).innerText.replace(/\s+/g, " ").trim()),
      })),
    );
    const bands = Object.fromEntries(
      await page.locator('[data-testid="panel-bands"] [data-band-count]').evaluateAll((els) => els.map((el) => [el.getAttribute("data-band-count"), Number(el.lastElementChild!.textContent)])),
    );
    return {
      people: await card("kpi-people"),
      places: await card("kpi-places"),
      hire: await card("kpi-hire"),
      vacant: await card("kpi-vacant"),
      rows,
      bands,
    };
  }

  /** What the Overview shows, worked out from the Globe's build with the Globe's counting. */
  function expectedFigures() {
    const s = team.summary;
    const drawn = data.features.filter((f) => f.kind === "block" && f.boundary).length;
    const districts = data.features
      .filter((f) => f.kind === "district" && team.byDistrict.get(f.id)!.places > 0)
      .map((f) => ({ f, d: team.byDistrict.get(f.id)! }))
      .sort((a, b) => a.d.average! - b.d.average! || a.f.name.localeCompare(b.f.name));
    return {
      people: [s.people, Number(s.fieldStaffPerPlace.toFixed(1))],
      places: [s.places, drawn, districts.length],
      hire: [s.byBand.low, 1, 2],
      vacant: [s.vacancies, s.noFieldStaff],
      rows: districts.map(({ f, d }) => ({
        id: f.id,
        name: f.name,
        href: `/workspace#feature=${f.id}`,
        cells: [String(d.places), formatCount(d.people), `${d.average!.toFixed(1)} ${BAND_WORDS[d.band!.key]}`, d.hireHere ? String(d.hireHere) : "–", d.vacancies ? String(d.vacancies) : "–"],
      })),
      bands: s.byBand,
    };
  }

  it("in the browser the Overview shows every figure the Globe's team gives, district by district, and no staff name", async () => {
    const { page, context, errors } = await openPage(browser);
    await page.goto(`${server.baseUrl}/`, { waitUntil: "networkidle" });
    await page.getByTestId("overview").waitFor();
    const figures = await readFigures(page);
    const expected = expectedFigures();
    assert.deepEqual(figures, expected);
    // Every district with a place has a row, fewest people per place first; a district with none has no row.
    assert.equal(figures.rows.length, data.features.filter((f) => f.kind === "district" && team.byDistrict.get(f.id)!.places > 0).length);
    const averages = figures.rows.map((r) => team.byDistrict.get(r.id!)!.average!);
    assert.ok(averages.every((a, i) => i === 0 || a >= averages[i - 1]), "fewest people per place first");
    const provenance = (await page.getByTestId("panel-provenance").innerText()).replace(/\s+/g, " ");
    const source = data.meta.source!;
    assert.match(provenance, /The same team as the Globe\./);
    assert.ok(provenance.includes(`${formatCount(source.placedRows)} of ${formatCount(source.sheetRows)} rows placed on the map`), provenance);
    assert.equal(await page.getByTestId("panel-provenance").getByRole("link", { name: "Make a team change on the Globe" }).getAttribute("href"), "/globe#team-manager");
    assert.equal(leakedNames(await page.locator("body").innerText(), names), 0, "staff names visible on the Overview");
    assert.equal(leakedNames(await page.content(), names), 0, "staff names in the hydrated DOM");
    assert.deepEqual(errors, []);
    await context.close();
  });

  it("has no local changes: an old browser-stored overlay changes no figure, and the Overview stores nothing", async () => {
    // A change log as the removed local-changes bar used to keep it. The Overview is the Globe's team, so it must ignore it.
    const unit = data.units[0];
    const at = "2026-10-15T10:00:00.000Z";
    const changes: Change[] = [
      { id: "p1", at, recordedBy: "Synthetic reviewer", reason: "probe", kind: "mark-slot-vacant", unitId: unit.id, role: unit.slots[0].role, slot: unit.slots[0].slot },
      { id: "p2", at, recordedBy: "Synthetic reviewer", reason: "probe", kind: "confirm-unallocated", unitId: data.units[1].id, evidence: "synthetic evidence" },
    ];
    const { page, context, errors } = await openPage(browser);
    await context.addInitScript((stored) => {
      window.localStorage.clear();
      window.localStorage.setItem("territoryiq.localChanges.v1", stored);
    }, serialiseOverlay(changes));
    await page.goto(`${server.baseUrl}/`, { waitUntil: "networkidle" });
    await page.getByTestId("overview").waitFor();
    assert.deepEqual(await readFigures(page), expectedFigures(), "the figures are the Globe's team, whatever the browser holds");
    assert.doesNotMatch(await page.locator("body").innerText(), /Local changes/i);
    assert.deepEqual(await page.evaluate(() => Object.keys(window.localStorage)), ["territoryiq.localChanges.v1"], "the Overview writes nothing to the browser's storage");
    assert.deepEqual(errors, []);
    await context.close();
  });
});
