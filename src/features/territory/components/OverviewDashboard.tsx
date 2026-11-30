import Link from "next/link";
import type { ReactNode } from "react";
import { KpiCard } from "@/components/dashboard/KpiCard";
import { Card } from "@/components/ui/Card";
import { formatCount } from "../format";
import { BAND_RANGE, BAND_WORDS, STAFF_BANDS, teamPeople } from "../people";
import type { BoundaryLayerMeta, TerritoryDataset } from "../types";
import { BandBar } from "./BandBar";
import { buttonClass } from "./ui";

function Panel({ title, children, testId }: { title: string; children: ReactNode; testId?: string }) {
  return (
    <Card as="section" aria-label={title} className="p-6" data-testid={testId}>
      <h2 className="text-base font-semibold tracking-tight text-ink">{title}</h2>
      <div className="mt-4 space-y-4 text-sm text-ink">{children}</div>
    </Card>
  );
}

const dateOf = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/**
 * The Overview: the Globe's team in numbers, counted exactly as the Globe counts it (people.ts). How many people, how many
 * places, where to hire first, and every district from the fewest people per place to the most. A server component: it
 * sends counts and place names to the browser, never a person's name.
 */
export function OverviewDashboard({ dataset, layerMeta }: { dataset: TerritoryDataset; layerMeta: BoundaryLayerMeta | null }) {
  const team = teamPeople(dataset);
  const s = team.summary;
  const drawn = dataset.features.filter((f) => f.kind === "block" && f.boundary).length;
  const districts = dataset.features
    .filter((f) => f.kind === "district")
    .map((f) => ({ feature: f, d: team.byDistrict.get(f.id)! }))
    .filter((r) => r.d && r.d.places > 0)
    .sort((a, b) => a.d.average! - b.d.average! || a.feature.name.localeCompare(b.feature.name));
  const source = dataset.meta.source;

  return (
    <div className="mt-6 space-y-6" data-testid="overview">
      <section aria-labelledby="kpi-heading">
        <h2 id="kpi-heading" className="sr-only">
          Key figures
        </h2>
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          <div data-testid="kpi-people">
            <KpiCard label="People" value={formatCount(s.people)} caption={`in the team · ${s.fieldStaffPerPlace.toFixed(1)} field staff per place (ASM not counted)`} />
          </div>
          <div data-testid="kpi-places">
            <KpiCard label="Places covered" tone="accent" value={formatCount(s.places)} caption={`${formatCount(drawn)} drawn on the map, in ${districts.length} districts`} />
          </div>
          <div data-testid="kpi-hire">
            <KpiCard label="Hire here first" tone="neutral" value={formatCount(s.byBand.low)} caption={`places with only ${BAND_RANGE.low} (red on the map)`} />
          </div>
          <div data-testid="kpi-vacant">
            <KpiCard label="Vacant positions" tone="neutral" value={formatCount(s.vacancies)} caption={`marked vacant in the sheet · ${formatCount(s.noFieldStaff)} places have no field staff`} />
          </div>
        </div>
      </section>

      <Panel title="Places by number of people" testId="panel-bands">
        <BandBar counts={s.byBand} label="Places by people" />
        <p className="text-xs text-ink-muted">The same colours as the Globe and the Workspace map. Red means few people: hire there first.</p>
      </Panel>

      <Card as="section" aria-label="Districts" className="overflow-hidden" data-testid="district-table">
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-5">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-ink">Districts, fewest people per place first</h2>
            <p className="mt-0.5 text-xs text-ink-muted">Open a district to see its places and who works there.</p>
          </div>
          <Link href="/workspace" className={buttonClass}>
            Open the workspace
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <caption className="sr-only">People and places per district</caption>
            <thead>
              <tr className="bg-surface-muted text-xs text-ink-muted">
                <th scope="col" className="px-6 py-2.5 font-medium">
                  District
                </th>
                <th scope="col" className="px-2 py-2 text-right font-medium">
                  Places
                </th>
                <th scope="col" className="px-2 py-2 text-right font-medium">
                  Different people
                </th>
                <th scope="col" className="px-2 py-2 font-medium">
                  People per place
                </th>
                <th scope="col" className="px-2 py-2 text-right font-medium">
                  Hire here
                </th>
                <th scope="col" className="px-6 py-2.5 text-right font-medium">
                  Vacant
                </th>
              </tr>
            </thead>
            <tbody>
              {districts.map(({ feature, d }) => (
                <tr key={feature.id} className="border-t border-line/70 hover:bg-primary-soft/40" data-district-row={feature.id}>
                  <th scope="row" className="px-6 py-2.5 font-medium">
                    <Link href={`/workspace#feature=${feature.id}`} className="text-primary-ink underline-offset-2 hover:underline">
                      {feature.name}
                    </Link>
                  </th>
                  <td className="px-2 py-2.5 text-right tabular-nums">{d.places}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{formatCount(d.people)}</td>
                  <td className="px-2 py-2.5">
                    <span className="inline-flex items-center gap-2">
                      <span aria-hidden="true" className="size-2.5 rounded-sm" style={{ background: d.band!.colour }} />
                      <span className="tabular-nums">{d.average!.toFixed(1)}</span>
                      <span className="text-xs text-ink-muted">{BAND_WORDS[d.band!.key]}</span>
                    </span>
                  </td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{d.hireHere || "–"}</td>
                  <td className="px-6 py-2.5 text-right tabular-nums">{d.vacancies || "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Panel title="Where this data comes from" testId="panel-provenance">
        <dl className="grid gap-x-6 gap-y-2 text-xs sm:grid-cols-[auto_minmax(0,1fr)]">
          <dt className="font-medium text-ink-muted">Team</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere]" data-testid="overview-team-source">
            The same team as the Globe.{" "}
            {source && source.teamVersion > 0 && source.teamSummary
              ? `Latest change ${source.teamSavedAt ? dateOf(source.teamSavedAt) : ""}: ${source.teamSummary}`
              : "As built from the area-mapping sheet; no change has been saved since."}
          </dd>
          <dt className="font-medium text-ink-muted">Sheet</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere]">
            {dataset.meta.workbook.file} · {formatCount(source?.placedRows ?? dataset.units.length)} of {formatCount(source?.sheetRows ?? dataset.meta.workbook.dataRows)} rows placed on the map
            {source ? ` · built ${dateOf(source.builtAt)}` : ""}
          </dd>
          <dt className="font-medium text-ink-muted">Outlines</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere]">
            {layerMeta ? (
              <>
                {layerMeta.attribution} ({layerMeta.licence}) · snapshot {[...new Set(layerMeta.snapshots.map((x) => x.slice(0, 10)))].join(", ")} · provisional, not official boundaries
              </>
            ) : (
              "No outline file has been built, so no geography is drawn."
            )}
          </dd>
          <dt className="font-medium text-ink-muted">Colours</dt>
          <dd className="min-w-0">
            {STAFF_BANDS.map((b) => `${BAND_WORDS[b.key]}: ${BAND_RANGE[b.key]}`).join(" · ")}
          </dd>
        </dl>
        <p className="text-xs text-ink-muted">
          To change the team (someone joined, left or moved), use{" "}
          <a href="/globe#team-manager" className="font-medium text-primary-ink underline-offset-2 hover:underline">
            Make a team change on the Globe
          </a>
          . It is saved for everyone and shows here on the next page load.
        </p>
      </Panel>
    </div>
  );
}
