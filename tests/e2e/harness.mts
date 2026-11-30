import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright-core";
import type { ServerManifest } from "../../src/features/globe/server-types.ts";
import { datasetFromGlobe } from "../../src/features/territory/from-globe.server.ts";
import type { TerritoryDataset } from "../../src/features/territory/types.ts";

/**
 * Shared helpers for the browser tests. They run the production build
 * (`npm run build` first) on 127.0.0.1 and drive it in the installed Chrome or
 * Edge through playwright-core, which downloads no browser of its own.
 * Everything stays on localhost.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const BROWSERS = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter((p): p is string => !!p);

/** The Globe's build. The Workspace and the Overview show the Globe's team, so this is the data file every page needs. */
export const GLOBE_OVERLAY = path.join(ROOT, "data", "generated", "globe-overlay.json");
/** The Globe's validated outline file, which both the Globe and the Workspace draw (served at /geo/globe-boundaries.json). */
export const GLOBE_BOUNDARIES = path.join(ROOT, "data", "generated", "globe-boundaries.json");
export const hasBuild = existsSync(path.join(ROOT, ".next", "BUILD_ID")) && existsSync(GLOBE_OVERLAY) && existsSync(GLOBE_BOUNDARIES);
export const browserPath = BROWSERS.find((p) => existsSync(p));
export const skipReason = !browserPath
  ? "no Chrome or Edge found (set CHROME_PATH)"
  : !hasBuild
    ? "run `npm run data:build-globe` and `npm run build` first"
    : false;

export interface Server {
  baseUrl: string;
  stop: () => Promise<void>;
}

async function waitFor(url: string, child: ChildProcess, ms = 40_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`The server exited early with code ${child.exitCode}`);
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

/**
 * Rejects if something already listens on the port. Without this, `next start` would exit with "address in use" while the
 * readiness check, which only asks for a 200, was answered by whoever holds the port (another checkout's server, say), and
 * the suite would then be testing someone else's build.
 */
function assertPortFree(port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", (error: NodeJS.ErrnoException) => reject(new Error(`Port ${port} is already in use (${error.code}). The test must start, and so own, its own server: free the port, or set E2E_PORT_OFFSET to shift every test port.`)));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve()));
  });
}

/** E2E_PORT_OFFSET shifts every port a test asks for, so two checkouts can run their suites side by side. Default 0. */
const PORT_OFFSET = Number(process.env.E2E_PORT_OFFSET ?? 0);

export async function startServer(requested = 3199): Promise<Server> {
  if (process.env.E2E_BASE_URL) return { baseUrl: process.env.E2E_BASE_URL, stop: async () => {} };
  const port = requested + PORT_OFFSET;
  await assertPortFree(port);
  const next = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");
  const child = spawn(process.execPath, [next, "start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: ROOT,
    stdio: "ignore",
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  await waitFor(`${baseUrl}/`, child);
  return {
    baseUrl,
    stop: async () => {
      child.kill();
      await new Promise((r) => setTimeout(r, 300));
    },
  };
}

export async function launch(): Promise<Browser> {
  return chromium.launch({ executablePath: browserPath, headless: true });
}

/** A page that records every request host and every console or page error. */
export async function openPage(browser: Browser, width = 1440, height = 1000) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const hosts = new Set<string>();
  const errors: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith("http")) hosts.add(url.host);
  });
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return { page, context, hosts, errors };
}

/**
 * Clicks inside a drawn shape: scans a grid over its box for a point where the
 * shape is the top element, so overlapping neighbours do not intercept.
 */
export async function clickShape(page: Page, featureId: string) {
  await page.locator('[data-testid="geo-map"]').scrollIntoViewIfNeeded();
  const point = await page.evaluate((fid) => {
    const el = document.querySelector(`path[data-fid="${fid}"]`);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    for (let i = 1; i <= 24; i++) {
      for (let j = 1; j <= 24; j++) {
        const x = r.left + (r.width * i) / 25;
        const y = r.top + (r.height * j) / 25;
        if (document.elementFromPoint(x, y) === el) return { x, y };
      }
    }
    return null;
  }, featureId);
  if (!point) throw new Error(`No clickable point found on shape ${featureId}`);
  await page.mouse.click(point.x, point.y);
}

export async function runAxe(page: Page) {
  const source = await readFile(path.join(ROOT, "node_modules", "axe-core", "axe.min.js"), "utf8");
  await page.evaluate(source);
  return page.evaluate(async () => {
    // @ts-expect-error axe is injected into the page
    const result = await window.axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] },
    });
    return result.violations.map((v: { id: string; impact: string; help: string; nodes: Array<{ target: unknown[] }> }) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      targets: v.nodes.slice(0, 3).map((n) => n.target.join(" ")),
    }));
  });
}

/**
 * The dataset the Workspace and the Overview show: the Globe's build turned into the territory dataset exactly as
 * dataset.server.ts does it (from-globe.server.ts). This is the base build with no saved team version applied; the
 * local team store's newest version is a restore of the original sheet, so the server shows the same places, people
 * and counts. Tests that compare figures read them off the page too, so a different team in force shows as a failure.
 */
export const dataset = async (): Promise<TerritoryDataset> =>
  datasetFromGlobe(JSON.parse(await readFile(GLOBE_OVERLAY, "utf8")) as ServerManifest, null);

/** The Globe's outline file as the Workspace receives it. */
export const globeLayer = async () => JSON.parse(await readFile(GLOBE_BOUNDARIES, "utf8")) as import("../../src/features/territory/types.ts").BoundaryLayer;
