import "server-only";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { GlobeManifest } from "../types";
import type { BuiltCustomers } from "./customer-server-types";
import type { CustomerManifest, CustomerPayload } from "./customer-types";
import { lookupCustomers, projectCustomers } from "./customers-projection.server";

/**
 * Server access to the customer lens: the India map (data/generated/india-overlay.json, place names only) and the built
 * customer list (data/generated/customer-list.json: firms, owners, phones; never sent whole, never in public/). The page
 * gets the map and counts; firms come one state at a time from POST /api/globe/customers. Files are re-read when they
 * change on disk (a rebuild). Everything is null when not built, and then the customer lens is not offered.
 */

const GENERATED = () => path.join(process.cwd(), "data", "generated");
const cache = new Map<string, { mtimeMs: number; value: unknown }>();

async function readJson<T>(file: string, ok: (v: unknown) => boolean): Promise<T | null> {
  const full = path.join(GENERATED(), file);
  try {
    const { mtimeMs } = await stat(full);
    const hit = cache.get(file);
    if (hit && hit.mtimeMs === mtimeMs) return hit.value as T;
    const value: unknown = JSON.parse(await readFile(full, "utf8"));
    if (!ok(value)) return null;
    cache.set(file, { mtimeMs, value });
    return value as T;
  } catch {
    return null;
  }
}

type IndiaFile = GlobeManifest & { sheetKeys?: unknown };

/** The India map as the page gets it: the globe's manifest shape, without the build's sheet-name index. */
export async function getIndiaManifest(): Promise<GlobeManifest | null> {
  const file = await readJson<IndiaFile>("india-overlay.json", (v) => (v as IndiaFile)?.meta?.schema === 2 && (v as IndiaFile)?.state?.id === "IN");
  if (!file) return null;
  const manifest: IndiaFile = { ...file };
  delete manifest.sheetKeys;
  return manifest;
}

async function loadBuilt(): Promise<BuiltCustomers | null> {
  return readJson<BuiltCustomers>("customer-list.json", (v) => (v as BuiltCustomers)?.meta?.schema === 1 && (v as BuiltCustomers)?.meta?.lens === "customers");
}

/** Counts for the page, or null when not built (or built against another India map: then it must be rebuilt). */
export async function getCustomerManifest(map: GlobeManifest | null): Promise<CustomerManifest | null> {
  const built = await loadBuilt();
  if (!built || !map) return null;
  try {
    return projectCustomers(built, map);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    return null;
  }
}

/** One state's customers, or the India-wide NB notes for "IN"; null for an unknown ID or when not built. */
export async function getCustomerLookup(id: string): Promise<CustomerPayload | null> {
  const [built, map] = await Promise.all([loadBuilt(), getIndiaManifest()]);
  if (!built || !map) return null;
  try {
    return lookupCustomers(built, map, id);
  } catch {
    return null;
  }
}

export async function customersAvailable(): Promise<boolean> {
  return (await loadBuilt()) !== null && (await getIndiaManifest()) !== null;
}
