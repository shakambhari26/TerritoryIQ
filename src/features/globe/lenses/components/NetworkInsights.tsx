"use client";

import { useId, useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import type { Lookup } from "../../components/TeamSection";
import { ROLE_NAME } from "../../staffing";
import type { GlobeManifest } from "../../types";
import { COUNT_BANDS, countBand, countsByPlace, coverageBand, formatVolume, isTown, percent } from "../network-paint";
import type { NetworkManifest, NetworkPayload, NetworkStatePayload } from "../network-types";
import { plural, type NetworkLens } from "../registry";

/**
 * Network insights under the map: headline numbers, then one of four views.
 *
 *   Where to add       places with none, the ones where the sales team already works first (a team with nothing to sell
 *                      through), optionally with the places that have only one.
 *   Districts          coverage (share of places with at least one), count and volume, least covered first.
 *   Primary sales      each primary-sales name with their count and volume, and how many sit outside the places the team
 *                      sheet gives that person: the link between the two lenses.
 *   Needs a decision   what the data cannot settle: blocks to confirm, names not in the team sheet, rows with no name.
 *
 * Counts come with the page; the primary-sales views need names and use the state lookup.
 */

type View = "gaps" | "districts" | "people" | "decide";

function Tile({ value, label, tone }: { value: string; label: string; tone?: "warn" }) {
  return (
    <div className={cn("rounded-xl px-3 py-2.5", tone === "warn" ? "bg-[#c62828]/8" : "bg-surface-muted")}>
      <p className="text-2xl font-semibold tabular-nums text-ink">{value}</p>
      <p className="text-xs leading-4 text-ink-muted">{label}</p>
    </div>
  );
}

function StateData({ lookup, noun, children }: { lookup: Lookup<NetworkPayload>; noun: string; children: (data: NetworkStatePayload) => ReactNode }) {
  if (lookup.state === "idle" || lookup.state === "loading") return <p className="py-6 text-center text-sm text-ink-muted" role="status">Loading the {noun}…</p>;
  if (lookup.state === "error")
    return (
      <div className="py-4 text-center">
        <p role="alert" className="text-sm text-warn-ink">
          {lookup.signedOut ? "Your sign-in has expired. Reload the page to sign in again." : "This could not be loaded."}
        </p>
        <button type="button" onClick={lookup.retry} className="mt-2 rounded-lg bg-primary-soft px-3 py-1.5 text-xs font-semibold text-primary-ink">
          Retry
        </button>
      </div>
    );
  return lookup.data.scope === "state" ? <>{children(lookup.data)}</> : null;
}

const th = "px-2 py-1.5 text-left text-[0.6875rem] font-semibold uppercase tracking-wider text-ink-muted";
const td = "px-2 py-1.5 align-top";

interface Props {
  lens: NetworkLens;
  network: NetworkManifest;
  view: GlobeManifest;
  stateLookup: Lookup<NetworkPayload>;
  onSelectDistrict: (id: string) => void;
  onSelectBlock: (id: string) => void;
  disabled: boolean;
  /** The month buttons (shared with the map panel); every sales figure here follows them. */
  monthFilter?: ReactNode;
}

export function NetworkInsights({ lens, network, view, stateLookup, onSelectDistrict, onSelectBlock, disabled, monthFilter }: Props) {
  const id = useId();
  const [tab, setTab] = useState<View>("gaps");
  const [districtFilter, setDistrictFilter] = useState<string>("");
  const [withThin, setWithThin] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const counts = useMemo(() => countsByPlace(network), [network]);
  const districtName = useMemo(() => new Map(view.districts.map((d) => [d.id, d.name])), [view.districts]);
  const { counts: c, period, employees } = network.meta;
  const n = (k: number) => plural(k, lens.noun);
  const Noun = lens.noun.many[0].toUpperCase() + lens.noun.many.slice(1);

  const places = useMemo(() => view.blocks.filter((b) => !isTown(b.id)), [view.blocks]);
  // Gaps where the sales team is already strong (4 or more people): a team with nothing to sell through, so the first
  // places to appoint one.
  const strongGaps = places.filter((b) => !counts.has(b.id) && b.staff >= 4).length;
  const districtRows = useMemo(
    () =>
      network.districts
        .filter((d) => d.places > 0)
        .map((d) => ({ ...d, name: districtName.get(d.id) ?? d.id, share: d.covered / d.places }))
        .sort((a, b) => a.share - b.share || a.name.localeCompare(b.name)),
    [network.districts, districtName],
  );
  const worst = districtRows.find((d) => d.places >= 3);

  const gapRows = useMemo(
    () =>
      places
        .filter((b) => {
          const k = counts.get(b.id)?.count ?? 0;
          return (k === 0 || (withThin && k === 1)) && (!districtFilter || b.districtId === districtFilter);
        })
        .map((b) => ({ b, count: counts.get(b.id)?.count ?? 0 }))
        .sort((a, b) => a.count - b.count || b.b.staff - a.b.staff || a.b.name.localeCompare(b.b.name)),
    [places, counts, withThin, districtFilter],
  );
  const shownGaps = showAll ? gapRows : gapRows.slice(0, 25);

  const VIEWS: Array<{ id: View; label: string }> = [
    { id: "gaps", label: `Where to add ${lens.noun.many}` },
    { id: "districts", label: "Districts" },
    ...(lens.teamLinked ? [{ id: "people" as const, label: lens.employeeLabel }] : []),
    { id: "decide", label: "Needs a decision" },
  ];

  return (
    <section aria-labelledby={`${id}-title`} className="mt-4 rounded-card bg-surface p-4 shadow-card" data-testid="network-insights" data-lens={lens.id}>
      <h2 id={`${id}-title`} className="text-base font-semibold text-ink">
        {Noun} · West Bengal
      </h2>
      <p className="text-xs text-ink-muted">
        From {network.meta.fileName}
        {network.meta.fy.length ? ` (FY ${network.meta.fy.join(", ")})` : ""}. {period ? `${lens.volumeWord[0].toUpperCase() + lens.volumeWord.slice(1)} shown: ${period}, in the sheet's own unit.` : ""} Every {lens.noun.one} is placed on the same blocks as the sales team.
      </p>

      {monthFilter ? <div className="mt-3">{monthFilter}</div> : null}

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" data-testid="network-tiles">
        <Tile value={c.total.toLocaleString("en-IN")} label={lens.totalLabel} />
        <Tile value={`${c.covered}/${c.places}`} label={`blocks with a ${lens.noun.one} (${percent(c.covered, c.places)})`} />
        <Tile value={String(c.places - c.covered)} label={`blocks with no ${lens.noun.one}`} tone="warn" />
        <Tile value={formatVolume(network.meta.volume)} label={period ? `${period} ${lens.volumeWord}, all ${lens.noun.many}` : lens.volumeWord} />
        {lens.teamLinked ? (
          <Tile value={String(employees.peopleNotInTeam)} label={`${lens.employeeLabel.toLowerCase()} names not in the team sheet (${n(employees.notInTeam)})`} />
        ) : null}
        <Tile value={String(c.toConfirm)} label={`${c.toConfirm === 1 ? lens.noun.one : lens.noun.many} with a block to confirm`} />
      </div>

      {worst ? (
        <p className="mt-3 rounded-xl bg-[#c62828]/8 px-3 py-2 text-sm text-ink" data-testid="network-headline">
          <strong className="font-semibold">Least covered: {worst.name}</strong>, where {worst.covered} of {worst.places} blocks have a {lens.noun.one}. Of the {c.places - c.covered} blocks with none,{" "}
          <strong className="font-semibold">{strongGaps} already have 4 or more sales people</strong>: the first places to appoint a {lens.noun.one} (top of &ldquo;Where to add&rdquo;).
        </p>
      ) : null}

      <div className="mt-4 rounded-2xl bg-white p-4 ring-1 ring-line">
        <div role="tablist" aria-label="Insight" className="flex flex-wrap gap-1.5">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={tab === v.id}
              onClick={() => setTab(v.id)}
              className={cn("rounded-full px-3 py-1.5 text-xs font-semibold", tab === v.id ? "bg-ink text-white" : "bg-surface-muted text-ink hover:bg-primary-soft hover:text-primary-ink")}
            >
              {v.label}
            </button>
          ))}
        </div>

        <div role="tabpanel" className="mt-3">
          {tab === "gaps" ? (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-xs text-ink-muted">
                  District
                  <select value={districtFilter} onChange={(e) => setDistrictFilter(e.target.value)} className="rounded-lg bg-surface-muted px-2 py-1 text-xs text-ink ring-1 ring-line">
                    <option value="">All of West Bengal</option>
                    {districtRows.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-2 text-xs text-ink-muted">
                  <input type="checkbox" checked={withThin} onChange={(e) => setWithThin(e.target.checked)} />
                  Also blocks with only 1 {lens.noun.one}
                </label>
                <p className="ml-auto text-xs text-ink-muted">{gapRows.length} blocks · strongest sales team first</p>
              </div>
              {gapRows.length === 0 ? (
                <p className="py-6 text-center text-sm text-ink-muted">Every block here has a {lens.noun.one}.</p>
              ) : (
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full text-sm" data-testid="network-gaps">
                    <thead>
                      <tr className="border-b border-line">
                        <th className={th}>Block</th>
                        <th className={th}>District</th>
                        <th className={cn(th, "text-right")}>{Noun}</th>
                        <th className={cn(th, "text-right")}>Sales team there</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shownGaps.map(({ b, count }) => (
                        <tr key={b.id} className="border-b border-line/60 hover:bg-surface-muted">
                          <td className={td}>
                            <button type="button" disabled={disabled} onClick={() => onSelectBlock(b.id)} className="flex items-center gap-2 text-left font-medium text-ink hover:text-primary-ink hover:underline disabled:opacity-50">
                              <span aria-hidden="true" className="size-2.5 shrink-0 rounded-sm" style={{ backgroundColor: countBand(count).colour }} />
                              {b.name}
                            </button>
                          </td>
                          <td className={cn(td, "text-ink-muted")}>{districtName.get(b.districtId ?? "") ?? ""}</td>
                          <td className={cn(td, "text-right tabular-nums")}>{count || "none"}</td>
                          <td className={cn(td, "text-right tabular-nums")}>{b.staff ? plural(b.staff, { one: "person", many: "people" }) : "no one listed"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {gapRows.length > 25 ? (
                    <button type="button" onClick={() => setShowAll((s) => !s)} className="mt-2 text-xs font-semibold text-primary-ink hover:underline">
                      {showAll ? "Show fewer" : `Show all ${gapRows.length}`}
                    </button>
                  ) : null}
                </div>
              )}
            </>
          ) : null}

          {tab === "districts" ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="network-districts">
                <thead>
                  <tr className="border-b border-line">
                    <th className={th}>District</th>
                    <th className={cn(th, "w-[38%]")}>Blocks with a {lens.noun.one}</th>
                    <th className={cn(th, "text-right")}>{Noun}</th>
                    <th className={cn(th, "text-right")}>{period ?? ""} {lens.volumeWord}</th>
                    <th className={cn(th, "text-right")}>Per {lens.noun.one}</th>
                  </tr>
                </thead>
                <tbody>
                  {districtRows.map((d) => (
                    <tr key={d.id} className="border-b border-line/60 hover:bg-surface-muted">
                      <td className={td}>
                        <button type="button" disabled={disabled} onClick={() => onSelectDistrict(d.id)} className="text-left font-medium text-ink hover:text-primary-ink hover:underline disabled:opacity-50">
                          {d.name}
                        </button>
                      </td>
                      <td className={td}>
                        <div className="flex items-center gap-2" title={`${d.covered} of ${d.places} blocks`}>
                          <span className="relative h-3 flex-1 overflow-hidden rounded-full bg-surface-muted">
                            <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${d.share * 100}%`, backgroundColor: coverageBand(d.share).colour }} />
                          </span>
                          <span className="w-20 shrink-0 text-right text-xs tabular-nums text-ink">
                            {d.covered}/{d.places} · {percent(d.covered, d.places)}
                          </span>
                        </div>
                      </td>
                      <td className={cn(td, "text-right tabular-nums")}>
                        {d.count}
                        {d.toConfirm ? <span className="block text-[0.6875rem] text-ink-muted">{d.toConfirm} to confirm</span> : null}
                      </td>
                      <td className={cn(td, "text-right tabular-nums")}>{formatVolume(d.volume)}</td>
                      <td className={cn(td, "text-right tabular-nums text-ink-muted")}>{d.count && d.volume !== null ? formatVolume(d.volume / d.count) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 flex flex-wrap items-center gap-3 text-[0.6875rem] text-ink-muted">
                Blocks:
                {COUNT_BANDS.map((b) => (
                  <span key={b.key} className="inline-flex items-center gap-1">
                    <span aria-hidden="true" className="size-2.5 rounded-sm" style={{ backgroundColor: b.colour }} />
                    {b.word} ({b.hint})
                  </span>
                ))}
              </p>
            </div>
          ) : null}

          {tab === "people" && lens.teamLinked ? (
            <StateData lookup={stateLookup} noun={`${lens.employeeLabel.toLowerCase()} names`}>
              {(data) => (
                <div className="overflow-x-auto">
                  <p className="mb-2 text-xs text-ink-muted">
                    Each {lens.employeeLabel.toLowerCase()} name in the {lens.noun.one} sheet, linked to the team sheet. &ldquo;Outside&rdquo; counts {lens.noun.many} in blocks where the team sheet does not list that person: either the {lens.noun.one} sheet or the team sheet needs updating.
                  </p>
                  <table className="w-full text-sm" data-testid="network-people">
                    <thead>
                      <tr className="border-b border-line">
                        <th className={th}>{lens.employeeLabel}</th>
                        <th className={th}>In the team sheet</th>
                        <th className={cn(th, "text-right")}>{Noun}</th>
                        <th className={cn(th, "text-right")}>{period ?? ""} {lens.volumeWord}</th>
                        <th className={cn(th, "text-right")}>Outside</th>
                        <th className={th}>Districts</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.people.map((p) => (
                        <tr key={p.name} className={cn("border-b border-line/60", !p.inTeam && "bg-[#c62828]/5")}>
                          <td className={cn(td, "font-medium text-ink")}>{p.name}</td>
                          <td className={cn(td, "text-xs", p.inTeam ? "text-ink-muted" : "font-semibold text-[#9b1c1c]")}>{p.inTeam ? p.roles.map((r) => ROLE_NAME[r] ?? r).join(", ") : "Not in the team sheet"}</td>
                          <td className={cn(td, "text-right tabular-nums")}>{p.count}</td>
                          <td className={cn(td, "text-right tabular-nums")}>{formatVolume(p.volume)}</td>
                          <td className={cn(td, "text-right tabular-nums", p.outside > 0 && "font-semibold text-[#7a5200]")}>{p.inTeam ? p.outside : "—"}</td>
                          <td className={cn(td, "text-xs text-ink-muted")}>{p.districtIds.map((d) => districtName.get(d) ?? d).join(", ")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </StateData>
          ) : null}

          {tab === "decide" ? (
            <StateData lookup={stateLookup} noun="open questions">
              {(data) => {
                const notInTeam = data.people.filter((p) => !p.inTeam);
                const outside = data.people.reduce((k, p) => k + p.outside, 0);
                return (
                  <div className="space-y-4 text-sm" data-testid="network-decide">
                    <div>
                      <h3 className="text-xs font-semibold text-ink">Block to confirm ({data.toConfirm.length})</h3>
                      <p className="text-xs text-ink-muted">Counted in their district, but on no block until the sheet says which one.</p>
                      <ul className="mt-1 divide-y divide-line">
                        {data.toConfirm.map((e) => (
                          <li key={e.id} className="py-1.5">
                            <span className="font-medium text-ink">{e.name}</span>{" "}
                            <span className="text-xs text-ink-muted">
                              · {districtName.get(e.districtId)} · sheet says &ldquo;{e.sheetBlock}&rdquo;
                            </span>
                            <span className="block text-xs text-[#7a5200]">{e.reason}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    {notInTeam.length ? (
                      <div>
                        <h3 className="text-xs font-semibold text-ink">
                          {lens.employeeLabel} names not in the team sheet ({notInTeam.length} people, {n(notInTeam.reduce((k, p) => k + p.count, 0))})
                        </h3>
                        <p className="text-xs text-ink-muted">Add them to the team (Sales team → Manage the team), or correct the spelling in the {lens.noun.one} sheet.</p>
                        <ul className="mt-1 flex flex-wrap gap-1.5">
                          {notInTeam.map((p) => (
                            <li key={p.name} className="rounded-full bg-[#c62828]/8 px-2.5 py-1 text-xs text-ink">
                              {p.name} · {p.count} · {p.districtIds.map((d) => districtName.get(d)).join(", ")}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    <ul className="list-disc space-y-1 pl-5 text-xs text-ink-muted">
                      {lens.teamLinked ? (
                        <li>
                          {n(outside)} are with a {lens.employeeLabel.toLowerCase()} person the team sheet does not list in that block.
                        </li>
                      ) : null}
                      {lens.teamLinked && employees.notGiven ? <li>{n(employees.notGiven)} {employees.notGiven === 1 ? "has" : "have"} no {lens.employeeLabel.toLowerCase()} name in the sheet.</li> : null}
                      {c.inTowns ? <li>{n(c.inTowns)} are in municipal towns the map has no outline for; they are listed in their district, not drawn.</li> : null}
                    </ul>
                  </div>
                );
              }}
            </StateData>
          ) : null}
        </div>
      </div>
    </section>
  );
}
