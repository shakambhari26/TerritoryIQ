"use client";

import { useTeamLookup, type Lookup } from "../components/TeamSection";
import { fetchDealers } from "./dealers-client";
import { fetchRetailers } from "./retailers-client";
import type { NetworkManifest, NetworkPayload } from "./network-types";
import { isNetworkLensId, type LensId } from "./registry";

/**
 * A network lens's names for one district, or the state summary when `scopeId` is the state ID. Idle when `scopeId` is
 * null. Same timeout, abort and retry as the team lookups. The key includes the lens build time, so a rebuild refetches.
 */
export function useNetworkLookup(lens: LensId, network: NetworkManifest | null, scopeId: string | null, stateId: string): Lookup<NetworkPayload> {
  const key = `${lens}:${network?.meta.generatedAt ?? ""}:${scopeId ?? ""}`;
  const fetcher = lens === "retailers" ? fetchRetailers : fetchDealers;
  return useTeamLookup(key, network !== null && scopeId !== null && isNetworkLensId(lens), (signal) => fetcher(scopeId!, network!, stateId, signal));
}
