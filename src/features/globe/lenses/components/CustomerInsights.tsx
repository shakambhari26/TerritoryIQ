"use client";

import { forwardRef, useId, useMemo } from "react";
import { cn } from "@/lib/cn";
import type { Lookup } from "../../components/TeamSection";
import type { GlobeManifest } from "../../types";
import { bandOf, STATE_BANDS } from "../customer-paint";
import type { CustomerIndiaPayload, CustomerManifest, CustomerNote, CustomerPayload } from "../customer-types";
import { formatVolume } from "../network-paint";
import { OTHER_TYPE_COLOUR, type CustomerLens } from "../registry";

/**
 * Customer insights under the map of India: headline numbers, the ONE NB box (agreed with the sheet's owner: a single
 * place that tells viewers where names repeat across the two lists, or within the customer list, and that every row is
 * kept), and the states with their customers by type. Counts come with the page; the NB box's names use the India lookup.
 */

function Tile({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-xl bg-surface-muted px-3 py-2.5">
      <p className="text-2xl font-semibold tabular-nums text-ink">{value}</p>
      <p className="text-xs leading-4 text-ink-muted">{label}</p>
    </div>
  );
}

const th = "px-2 py-1.5 text-left text-[0.6875rem] font-semibold uppercase tracking-wider text-ink-muted";
const td = "px-2 py-1.5 align-top";

const GROUPS: Array<{ title: string; hint: string; pick: (n: CustomerNote) => boolean }> = [
  { title: "Same name in both lists", hint: "The pan-India list and the West Bengal list both have this name.", pick: (n) => n.kind === "both-lists" && n.match === "same-name" },
  { title: "Similar name in both lists", hint: "Close spellings, checked one by one; they may or may not be the same firm.", pick: (n) => n.kind === "both-lists" && n.match === "similar-name" },
  { title: "Twice in the pan-India list", hint: "The pan-India list has this name on more than one row, each with its own ERP ID.", pick: (n) => n.kind === "repeated" },
];

function NoteItem({ note, lens, period, onSelectPlace, disabled }: { note: CustomerNote; lens: CustomerLens; period: string | null; onSelectPlace: (id: string) => void; disabled: boolean }) {
  return (
    <li className="rounded-xl bg-white px-3 py-2 ring-1 ring-line" data-testid="customer-note">
      {note.sameDistrict ? <p className="mb-1 text-[0.6875rem] font-semibold text-[#006400]">Same name and same district: very likely one firm. Its West Bengal sales are shown with the firm.</p> : null}
      <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
        <div>
          <p className="text-[0.625rem] font-semibold uppercase tracking-wider text-ink-muted">Pan-India list</p>
          <ul>
            {note.customers.map((c) => (
              <li key={c.id} className="text-sm leading-5">
                <button type="button" disabled={disabled} onClick={() => onSelectPlace(c.placeId)} className="text-left font-medium text-ink hover:text-primary-ink hover:underline disabled:opacity-50">
                  {c.firm}
                </button>
                <span className="text-xs text-ink-muted">
                  {" "}
                  · <span style={{ color: lens.typeColours[c.type] ?? OTHER_TYPE_COLOUR }}>{c.type}</span> · {c.district}, {c.state}
                </span>
              </li>
            ))}
          </ul>
        </div>
        {note.dealers.length ? (
          <div>
            <p className="text-[0.625rem] font-semibold uppercase tracking-wider text-ink-muted">West Bengal list</p>
            <ul>
              {note.dealers.map((d) => (
                <li key={d.id} className="text-sm leading-5 text-ink">
                  {d.name}
                  <span className="text-xs text-ink-muted">
                    {" "}
                    · {d.block}, {d.district}
                    {d.volume !== null ? ` · ${period ?? ""} sales ${formatVolume(d.volume)}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </li>
  );
}

function NbBox({ lookup, lens, onSelectPlace, disabled }: { lookup: Lookup<CustomerPayload>; lens: CustomerLens; onSelectPlace: (id: string) => void; disabled: boolean }) {
  let body;
  if (lookup.state === "idle" || lookup.state === "loading") body = <p className="py-3 text-sm text-ink-muted" role="status">Loading the NB list…</p>;
  else if (lookup.state === "error")
    body = (
      <div className="py-2">
        <p role="alert" className="text-sm text-warn-ink">
          {lookup.signedOut ? "Your sign-in has expired. Reload the page to sign in again." : "The NB list could not be loaded."}
        </p>
        <button type="button" onClick={lookup.retry} className="mt-2 rounded-lg bg-primary-soft px-3 py-1.5 text-xs font-semibold text-primary-ink">
          Retry
        </button>
      </div>
    );
  else if (lookup.data.scope === "india") {
    const data: CustomerIndiaPayload = lookup.data;
    body = (
      <div className="mt-2 space-y-3">
        {GROUPS.map((g) => {
          const notes = data.notes.filter(g.pick);
          if (!notes.length) return null;
          return (
            <div key={g.title}>
              <h4 className="text-xs font-semibold text-ink">
                {g.title} ({notes.length})
              </h4>
              <p className="text-[0.6875rem] leading-4 text-ink-muted">{g.hint}</p>
              <ul className="mt-1.5 space-y-1.5">
                {notes.map((note, i) => (
                  <NoteItem key={`${g.title}:${i}`} note={note} lens={lens} period={data.dealerPeriod} onSelectPlace={onSelectPlace} disabled={disabled} />
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    );
  } else body = null;
  return body;
}

interface Props {
  lens: CustomerLens;
  manifest: CustomerManifest;
  view: GlobeManifest;
  indiaLookup: Lookup<CustomerPayload>;
  onSelectDistrict: (id: string) => void;
  onSelectBlock: (id: string) => void;
  disabled: boolean;
}

export const CustomerInsights = forwardRef<HTMLDivElement, Props>(function CustomerInsights({ lens, manifest, view, indiaLookup, onSelectDistrict, onSelectBlock, disabled }, nbRef) {
  const id = useId();
  const c = manifest.meta.counts;
  const types = Object.entries(manifest.meta.types).sort((a, b) => b[1] - a[1]);
  const allTypes = types.map(([t]) => t);
  const stateRows = useMemo(
    () =>
      manifest.states
        .filter((s) => s.count > 0)
        .map((s) => ({ ...s, name: view.districts.find((d) => d.id === s.id)?.name ?? s.id }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    [manifest.states, view.districts],
  );

  return (
    <section aria-labelledby={`${id}-title`} className="mt-4 rounded-card bg-surface p-4 shadow-card" data-testid="customer-insights" data-lens={lens.id}>
      <h2 id={`${id}-title`} className="text-base font-semibold text-ink">
        Trade partners · Pan India
      </h2>
      <p className="text-xs text-ink-muted">From {manifest.meta.fileName}. Every row of the sheet is one trade partner here: nothing is merged, moved or removed. The list has no sales figures.</p>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" data-testid="customer-tiles">
        <Tile value={c.total.toLocaleString("en-IN")} label="trade partners (rows in the list)" />
        {types.slice(0, 2).map(([t, k]) => (
          <Tile key={t} value={k.toLocaleString("en-IN")} label={k === 1 ? t.toLowerCase() : `${t.toLowerCase()}s`} />
        ))}
        <Tile value={String(c.states)} label="states" />
        <Tile value={String(c.districts)} label="districts" />
        <Tile value={String(c.notes)} label="names in the NB box" />
      </div>

      <div ref={nbRef} tabIndex={-1} className="mt-4 scroll-mt-4 rounded-2xl bg-[#eda100]/10 p-4 ring-1 ring-[#eda100]/40 outline-none" id="customer-nb" data-testid="customer-nb">
        <h3 className="text-sm font-semibold text-ink">NB: names that appear more than once</h3>
        <p className="mt-1 text-xs leading-5 text-ink">
          The names below appear in both the pan-India list and the West Bengal list, or more than once in the pan-India list. They may be the same firm, or different firms with a common
          name, so the two lists may <strong className="font-semibold">overlap or conflict</strong> here. <strong className="font-semibold">Nothing has been merged or removed</strong>: every row
          stays exactly as the sheets have it, and each list still counts its own rows. Please check with the sales team before treating any of these as one firm.
        </p>
        <NbBox lookup={indiaLookup} lens={lens} onSelectPlace={onSelectBlock} disabled={disabled} />
      </div>

      <div className="mt-4 overflow-x-auto rounded-2xl bg-white p-4 ring-1 ring-line">
        <h3 className="text-xs font-semibold text-ink-muted">States · most trade partners first</h3>
        <table className="mt-1 w-full text-sm" data-testid="customer-states">
          <thead>
            <tr className="border-b border-line">
              <th className={th}>State</th>
              <th className={cn(th, "text-right")}>Trade partners</th>
              {allTypes.map((t) => (
                <th key={t} className={cn(th, "text-right")}>
                  {t}s
                </th>
              ))}
              <th className={cn(th, "text-right")}>Districts</th>
            </tr>
          </thead>
          <tbody>
            {stateRows.map((s) => (
              <tr key={s.id} className="border-b border-line/60 hover:bg-surface-muted">
                <td className={td}>
                  <button type="button" disabled={disabled} onClick={() => onSelectDistrict(s.id)} className="flex items-center gap-2 text-left font-medium text-ink hover:text-primary-ink hover:underline disabled:opacity-50">
                    <span aria-hidden="true" className="size-2.5 shrink-0 rounded-sm" style={{ backgroundColor: bandOf(STATE_BANDS, s.count).colour }} />
                    {s.name}
                  </button>
                </td>
                <td className={cn(td, "text-right tabular-nums")}>{s.count}</td>
                {allTypes.map((t) => (
                  <td key={t} className={cn(td, "text-right tabular-nums text-ink-muted")}>
                    {s.types[t] ?? 0}
                  </td>
                ))}
                <td className={cn(td, "text-right tabular-nums text-ink-muted")}>{s.districts}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
});
