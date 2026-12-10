import type { Metadata } from "next";
import { connection } from "next/server";
import { GlobeLoader } from "@/features/globe/components/GlobeLoader";
import { aiConfigured } from "@/features/globe/ask.server";
import { getCustomerManifest, getIndiaManifest } from "@/features/globe/lenses/customers.server";
import { getNetworkManifest } from "@/features/globe/lenses/network.server";
import { parseLensId } from "@/features/globe/lenses/registry";
import { getGlobeManifest } from "@/features/globe/overlay.server";

export const metadata: Metadata = {
  title: "Globe",
};

/**
 * The territory map: a 3D Earth that flies to West Bengal and colours every district and block by the lens chosen at
 * the top (features/globe/lenses/registry.ts):
 *
 *   Sales team  the team sheet (data-source/District_Person_Designation_Block_Mapping.xlsx since 2026-11-25; managers
 *               listed but not counted), placed on OpenStreetMap outlines by
 *               scripts/globe/build-area-map.mts. Clicking a place shows its ASM, Primary, Secondary and DSO.
 *   Dealers     the dealer list sheet, placed on the same places by scripts/globe/build-network.mts. Clicking a place
 *               shows its dealers, their Apr–Oct sales and their primary-sales person, linked to the team.
 *   Retailers   the retailer lifting sheet, placed the same way. Clicking a place shows its retailers, the tonnes each
 *               lifted (Apr–Nov) and the dealer each buys from.
 *
 *   Customers   CUSTOMER LIST.xlsx (dealers and distributors across India) on its own map of India: the states and
 *               districts where the list has customers (scripts/globe/build-india-map.mts, build-customers.mts).
 *
 * No names are in the page: staff are fetched for the selected place from /api/globe/block-rows and
 * /api/globe/district-team, dealers from /api/globe/dealers, retailers from /api/globe/retailers, customers from
 * /api/globe/customers. `?lens=dealers`, `?lens=retailers` and `?lens=customers` open those lenses.
 */
export default async function GlobePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Rendered per request: the team can change at any time (an upload, a person added or removed).
  await connection();
  const manifest = await getGlobeManifest();
  const [dealers, retailers] = manifest
    ? await Promise.all([getNetworkManifest("dealers", manifest), getNetworkManifest("retailers", manifest)])
    : [null, null];
  const networks = { dealers, retailers };
  const network = dealers ?? retailers;
  // The customer lens: its own map of India (place names only) and counts (no firm, owner or phone).
  const india = await getIndiaManifest();
  const customers = await getCustomerManifest(india);
  const initialLens = parseLensId((await searchParams).lens);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="text-xl font-semibold tracking-tight text-ink">Globe</h1>
        <p className="min-w-[18rem] flex-1 text-xs leading-5 text-ink-muted" data-testid="globe-provisional-notice">
          {network || customers
            ? "Choose what the map shows below: the sales team, trade partners in West Bengal, retailers in West Bengal, or trade partners across India (dealers and distributors). Click a place to see the detail."
            : "How many people work in each district and block. Red means few people: hire there. Click a place to see who works there."}
        </p>
      </div>
      <div className="mt-3">
        {manifest ? (
          <GlobeLoader manifest={manifest} aiEnabled={aiConfigured()} networks={networks} india={customers ? india : null} customers={customers} initialLens={initialLens} />
        ) : (
          <div className="rounded-card bg-surface p-6 shadow-card" role="alert">
            <p className="text-base font-semibold text-ink">The globe data has not been built</p>
            <p className="mt-1 text-sm text-ink-muted">
              Run <code className="font-mono">npm run data:build</code>, then <code className="font-mono">npm run data:build-globe</code>, and restart the server.
            </p>
          </div>
        )}
      </div>
    </>
  );
}
