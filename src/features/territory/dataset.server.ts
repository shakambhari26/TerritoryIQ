import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { currentTeam } from "@/features/globe/team-data.server";
import { datasetFromGlobe } from "./from-globe.server";
import type { BoundaryLayerMeta, TerritoryDataset } from "./types";

/**
 * Server-side access to the Workspace's and the Overview's data: the Globe's team in force (team-data.server.ts: the
 * area-mapping build with the newest saved team version applied), turned into the territory dataset (from-globe.ts).
 * So the three pages always show the same places, outlines and people, and a team change saved on the Globe shows here
 * on the next page load. Recomputed only when the team version changes.
 *
 * Server only: the dataset holds staff names, so it is never imported from a client component and nothing here is
 * written to `public/`. Each getter returns null when the globe data has not been built, and the pages then show a
 * clear "data not built" state instead of failing.
 */
let cached: { versionId: number; dataset: TerritoryDataset } | null = null;

async function load() {
  const team = await currentTeam();
  if (!team) return null;
  if (cached?.versionId !== team.versionId) {
    const dataset = datasetFromGlobe(team.server, team.version ? { id: team.version.id, createdAt: team.version.createdAt, summary: team.version.summary } : null);
    cached = { versionId: team.versionId, dataset };
  }
  return cached;
}

export async function getDataset(): Promise<TerritoryDataset | null> {
  return (await load())?.dataset ?? null;
}

/** The outline layer's provenance (attribution, licence, snapshot): the Globe's validated outline file, which both maps draw. */
let layerMeta: Promise<BoundaryLayerMeta | null> | null = null;
export function getLayerMeta(): Promise<BoundaryLayerMeta | null> {
  layerMeta ??= readFile(path.join(process.cwd(), "data", "generated", "globe-boundaries.json"), "utf8")
    .then((text) => (JSON.parse(text) as { meta?: BoundaryLayerMeta }).meta ?? null)
    .catch(() => null);
  return layerMeta;
}
