"use client";

import { useTeamLookup, type Lookup } from "../components/TeamSection";
import { fetchCustomers } from "./customers-client";
import type { CustomerManifest, CustomerPayload } from "./customer-types";

/**
 * The customer lens's names for one state (`IS-…`), or the India-wide NB notes ("IN"). Idle when `scopeId` is null.
 * Same timeout, abort and retry as the team lookups. The key includes the build time, so a rebuild refetches.
 */
export function useCustomerLookup(manifest: CustomerManifest | null, scopeId: string | null): Lookup<CustomerPayload> {
  const key = `customers:${manifest?.meta.generatedAt ?? ""}:${scopeId ?? ""}`;
  return useTeamLookup(key, manifest !== null && scopeId !== null, (signal) => fetchCustomers(scopeId!, manifest!, signal));
}
