/**
 * A small Overpass API client shared by the India outline fetch. It mirrors the one in scripts/fetch-osm.mts (same
 * mirrors, same generic User-Agent, same retry and caching rules) so the West Bengal fetch is left untouched.
 *
 * Privacy: the only request headers are a generic User-Agent and the content type. Each query body is a public
 * geographic query; no customer, company or account detail is ever sent.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { sha256Buffer } from "./sources.ts";

const USER_AGENT = "TerritoryIQ-local-prototype/0.1";
const MIRRORS = [
  "https://overpass.openstreetmap.fr/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

export interface OverpassManifestEntry {
  file: string;
  mirror: string;
  query: string;
  bytes: number;
  sha256: string;
  osmTimestamp: string | null;
  fetchedAt: string;
}

export interface OverpassIndexElement {
  id: number;
  tags?: Record<string, string>;
  bounds?: { minlat: number; minlon: number; maxlat: number; maxlon: number };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function overpassClient(outDir: string, options: { refresh: boolean; timeoutMs?: number }) {
  const fetched: OverpassManifestEntry[] = [];

  async function query(file: string, body: string): Promise<unknown> {
    await mkdir(outDir, { recursive: true });
    const target = path.join(outDir, file);
    if (!options.refresh) {
      try {
        const cached = await readFile(target);
        console.log(`cached  ${file} (${cached.length} bytes)`);
        return JSON.parse(cached.toString("utf8"));
      } catch {
        /* not cached yet */
      }
    }
    let lastError = "";
    for (let attempt = 0; attempt < 6; attempt++) {
      const mirror = MIRRORS[attempt % MIRRORS.length];
      try {
        const response = await fetch(mirror, {
          method: "POST",
          headers: { "User-Agent": USER_AGENT, "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ data: body }),
          signal: AbortSignal.timeout(options.timeoutMs ?? 420_000),
        });
        const text = await response.text();
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const json = JSON.parse(text) as { osm3s?: { timestamp_osm_base?: string }; remark?: string };
        if (json.remark && /error|timed out|out of memory/i.test(json.remark)) throw new Error(json.remark);
        await writeFile(target, text);
        fetched.push({
          file,
          mirror,
          query: body,
          bytes: Buffer.byteLength(text),
          sha256: sha256Buffer(text),
          osmTimestamp: json.osm3s?.timestamp_osm_base ?? null,
          fetchedAt: new Date().toISOString(),
        });
        console.log(`fetched ${file} (${Buffer.byteLength(text)} bytes) from ${new URL(mirror).host}`);
        await sleep(2000);
        return json;
      } catch (error) {
        lastError = `${new URL(mirror).host}: ${error instanceof Error ? error.message : String(error)}`;
        console.log(`retry   ${file} after ${lastError}`);
        await sleep(5000 * (attempt + 1));
      }
    }
    throw new Error(`Overpass query failed for ${file}: ${lastError}`);
  }

  /** Merges this run's fetches into <outDir>/manifest.json (earlier entries for other files are kept). */
  async function saveManifest(): Promise<string> {
    const manifestPath = path.join(outDir, "manifest.json");
    let previous: OverpassManifestEntry[] = [];
    try {
      previous = JSON.parse(await readFile(manifestPath, "utf8")) as OverpassManifestEntry[];
    } catch {
      /* first run */
    }
    const merged = new Map(previous.map((m) => [m.file, m]));
    for (const entry of fetched) merged.set(entry.file, entry);
    await writeFile(manifestPath, JSON.stringify([...merged.values()], null, 2));
    return manifestPath;
  }

  return { query, saveManifest };
}
