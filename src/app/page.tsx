import Link from "next/link";
import { connection } from "next/server";
import { GlobeEntryCard } from "@/components/dashboard/GlobeEntryCard";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge } from "@/components/ui/Badge";
import { DatasetMissing } from "@/features/territory/components/DatasetMissing";
import { OverviewDashboard } from "@/features/territory/components/OverviewDashboard";
import { getDataset, getLayerMeta } from "@/features/territory/dataset.server";

/**
 * Overview: the Globe's team in numbers (dataset.server.ts reads the Globe's team in force), so the Overview, the
 * Workspace and the Globe always show the same people and places. Rendered per request, so a team change saved on the
 * Globe shows here on the next load. Only counts and place names reach the browser.
 */
export default async function OverviewPage() {
  await connection();
  const [dataset, layerMeta] = await Promise.all([getDataset(), getLayerMeta()]);
  return (
    <>
      <PageHeader
        title="Territory Overview"
        description="The same team as the Globe, in numbers: how many people work in each district and place. Red means few people: hire there first."
        aside={
          <div className="flex items-center gap-2">
            <Badge tone="warning">Local prototype</Badge>
            <Link
              href="/workspace"
              className="inline-flex items-center rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-white hover:bg-primary-hover"
            >
              Open the workspace
            </Link>
          </div>
        }
      />
      <GlobeEntryCard />
      {dataset ? <OverviewDashboard dataset={dataset} layerMeta={layerMeta} /> : <DatasetMissing />}
    </>
  );
}
