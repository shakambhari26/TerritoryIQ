import type { Metadata } from "next";
import { connection } from "next/server";
import { DatasetMissing } from "@/features/territory/components/DatasetMissing";
import { Workspace } from "@/features/territory/components/Workspace";
import { getDataset } from "@/features/territory/dataset.server";

export const metadata: Metadata = {
  title: "Territory Workspace",
};

const dateOf = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/**
 * The flat map of the team: the Globe's places, outlines and people (dataset.server.ts reads the Globe's team in force),
 * coloured by how many people work in each place exactly as the Globe colours it. Rendered per request, so a team change
 * saved on the Globe shows here on the next load. Team changes are made on the Globe.
 */
export default async function WorkspacePage() {
  await connection();
  const dataset = await getDataset();
  const source = dataset?.meta.source;
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
        <span
          aria-hidden="true"
          className="grid size-7 shrink-0 place-items-center rounded-lg bg-[linear-gradient(140deg,#4f8df7_0%,#2563eb_55%,#1d4ed8_100%)] text-white shadow-[0_8px_18px_-8px_rgb(37_99_235/0.7)]"
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" focusable="false">
            <path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6 9 4Z" />
            <path d="M9 4v14M15 6v14" />
          </svg>
        </span>
        <h1 className="text-xl font-semibold tracking-tight text-ink">Territory Workspace</h1>
        <p className="min-w-[18rem] flex-1 text-xs leading-5 text-ink-muted">The same team as the Globe, on a flat map: who works where, and where to hire.</p>
        {source ? (
          <span
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-accent/25 bg-accent-soft px-2.5 py-1 text-[0.6875rem] font-semibold text-accent-ink"
            data-testid="workspace-source"
            title={source.teamSummary ? `Latest team change: ${source.teamSummary}` : "As built from the area-mapping sheet"}
          >
            <span aria-hidden="true" className="size-1.5 rounded-full bg-accent" />
            Same team as the Globe · {source.teamSavedAt ? `changed ${dateOf(source.teamSavedAt)}` : `built ${dateOf(source.builtAt)}`}
          </span>
        ) : null}
      </div>
      {dataset ? <Workspace dataset={dataset} /> : <DatasetMissing />}
    </>
  );
}
