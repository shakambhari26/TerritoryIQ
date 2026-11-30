"use client";

import { useTeamLookup, type Lookup } from "../components/TeamSection";
import { fetchDealers } from "./dealers-client";
import type { NetworkManifest, NetworkPayload } from "./network-types";
import type { LensId } from "./registry";

/**
 * A network lens's names for one district, or the state summary when `scopeId` is the state ID. Idle when `scopeId` is
 * null. Same timeout, abort and retry as the team lookups. The key includes the lens build time, so a rebuild refetches.
 */
export function useNetworkLookup(lens: LensId, network: NetworkManifest | null, scopeId: string | null, stateId: string): Lookup<NetworkPayload> {
  const key = `${lens}:${network?.meta.generatedAt ?? ""}:${scopeId ?? ""}`;
  return useTeamLookup(key, network !== null && scopeId !== null && lens === "dealers", (signal) => fetchDealers(scopeId!, network!, stateId, signal));
}
