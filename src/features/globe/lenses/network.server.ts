import "server-only";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { getGlobeManifest } from "../overlay.server";
import type { ServerManifest } from "../server-types";
import { currentTeam } from "../team-data.server";
import type { GlobeManifest } from "../types";
import { lookupNetwork, projectNetwork, type TeamIndex } from "./network-projection.server";
import type { BuiltNetwork } from "./network-server-types";
import type { NetworkManifest, NetworkPayload } from "./network-types";
import { lensById, type LensId } from "./registry";

/**
 * Server access to a network lens (dealers, ...): its built file under data/generated (names: never sent whole, never in
 * public/), projected against the shared places and the team in force (network-projection.ts). The page gets counts
 * (`getNetworkManifest`); names come one district at a time from the lens's POST route (`getNetworkLookup`).
 * The file is re-read when it changes on disk (a rebuild), and the projection when the team version changes.
 */

const cache = new Map<LensId, { mtimeMs: number; built: BuiltNetwork }>();

async function loadBuilt(id: LensId): Promise<BuiltNetwork | null> {
  const lens = lensById(id);
  if (lens.kind !== "network") return null;
  const file = path.join(process.cwd(), "data", "generated", lens.file);
  try {
    const { mtimeMs } = await stat(file);
    const hit = cache.get(id);
    if (hit && hit.mtimeMs === mtimeMs) return hit.built;
    const built = JSON.parse(await readFile(file, "utf8")) as BuiltNetwork;
    if (built?.meta?.schema !== 2 || built.meta.lens !== id) return null;
    cache.set(id, { mtimeMs, built });
    return built;
  } catch {
    return null; // not built: the lens is not offered
  }
}

/** Every named person in the team in force, with their roles and the places they work in. */
function teamIndexOf(server: ServerManifest): TeamIndex {
  const index: TeamIndex = new Map();
  for (const block of server.blocks)
    for (const record of block.records)
      for (const person of record.people) {
        if (!person.name) continue;
        const key = person.name.toLowerCase();
        const entry = index.get(key) ?? { name: person.name, roles: new Set<string>(), places: new Set<string>() };
        entry.roles.add(person.role);
        entry.places.add(block.id);
        index.set(key, entry);
      }
  return index;
}

let teamCache: { versionId: number; index: TeamIndex } | null = null;
async function team(): Promise<TeamIndex> {
  const current = await currentTeam();
  if (!current) return new Map();
  if (teamCache?.versionId !== current.versionId) teamCache = { versionId: current.versionId, index: teamIndexOf(current.server) };
  return teamCache.index;
}

/** The partner type of a row whose sheet has no type column ("Dealer" for the dealer sheet). */
function defaultTypeOf(id: LensId): string {
  const lens = lensById(id);
  return lens.kind === "network" ? lens.defaultType : "Dealer";
}

/** The lens's counts for the page, or null when it has not been built. `places` is the sales manifest the page shows. */
export async function getNetworkManifest(id: LensId, places: GlobeManifest): Promise<NetworkManifest | null> {
  const built = await loadBuilt(id);
  return built ? projectNetwork(built, places, await team(), defaultTypeOf(id)) : null;
}

/** One district's names, or the state's people summary for the state ID; null for an unknown ID or when not built. */
export async function getNetworkLookup(id: LensId, placeOrStateId: string): Promise<NetworkPayload | null> {
  const [built, places] = await Promise.all([loadBuilt(id), getGlobeManifest()]);
  if (!built || !places) return null;
  return lookupNetwork(built, places, await team(), placeOrStateId, defaultTypeOf(id));
}

export async function networkAvailable(id: LensId): Promise<boolean> {
  return (await loadBuilt(id)) !== null;
}
