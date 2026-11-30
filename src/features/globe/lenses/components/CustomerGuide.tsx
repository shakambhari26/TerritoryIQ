"use client";

import { useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import { HOVER_COLOUR, SELECTED_COLOUR } from "../../styles";
import type { Level } from "../../types";
import { bandOf, DISTRICT_BANDS, STATE_BANDS, type CustomerFilter } from "../customer-paint";
import type { CustomerManifest } from "../customer-types";
import type { CustomerLens } from "../registry";
import { ShopPin } from "./NetworkGuide";

/**
 * The map key of the customer lens: what the state and district colours mean (darker = more customers), how many
 * districts are in each colour (a tap shows only those), and the two pin colours. Same layout as the other keys.
 */

interface Props {
  lens: CustomerLens;
  manifest: CustomerManifest;
  filter: CustomerFilter;
  onFilter: (next: CustomerFilter) => void;
  level: Level;
}

export function CustomerGuide({ lens, manifest, filter, onFilter, level }: Props) {
  const [open, setOpen] = useState<boolean | null>(null);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const p of manifest.places) {
      const key = bandOf(DISTRICT_BANDS, p.count).key;
      c[key] = (c[key] ?? 0) + 1;
    }
    return c;
  }, [manifest.places]);
  const zoomedOut = level === "globe" || level === "state";
  const toggleBand = (key: string) => onFilter({ band: filter.band === key ? null : key });

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn("pointer-events-auto items-center gap-2 rounded-full bg-white/95 py-1.5 pl-2 pr-3 text-xs font-semibold text-ink shadow-float ring-1 ring-line hover:ring-ink/30", open === null ? "flex md:hidden" : open ? "hidden" : "flex")}
        aria-expanded={false}
        aria-controls="globe-map-guide"
        data-testid="globe-legend-open"
      >
        <span aria-hidden="true" className="flex h-3 w-10 overflow-hidden rounded-full">
          {DISTRICT_BANDS.map((b) => (
            <span key={b.key} className="flex-1" style={{ backgroundColor: b.colour }} />
          ))}
        </span>
        Map key
      </button>
      <div
        id="globe-map-guide"
        aria-label="Legend"
        className={cn(
          "pointer-events-auto max-h-[calc(100vh-12rem)] w-[17.5rem] overflow-y-auto rounded-2xl bg-white/95 p-3.5 shadow-float ring-1 ring-line backdrop-blur",
          open === null ? "hidden md:block" : open ? "block" : "hidden",
        )}
        data-testid="globe-legend"
        data-lens={lens.id}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-sm font-bold text-ink">How to read this map</p>
            <p className="text-[0.6875rem] leading-4 text-ink-muted">Darker = more {lens.noun.many}. Only places with a {lens.noun.one} are drawn.</p>
          </div>
          <button type="button" onClick={() => setOpen(false)} aria-label="Hide the map key" title="Hide" className="-mr-1 -mt-1 grid size-7 place-items-center rounded-full text-ink-muted hover:bg-surface-muted hover:text-ink">
            <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M5 5l10 10M15 5L5 15" />
            </svg>
          </button>
        </div>

        {zoomedOut ? (
          <>
            <p className="mt-2.5 text-[0.6875rem] font-semibold uppercase tracking-wider text-ink-muted">States · {lens.noun.many} in each</p>
            <ul className="mt-1 grid grid-cols-2 gap-1" aria-label="State colours">
              {STATE_BANDS.map((b) => (
                <li key={b.key} className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-xs text-ink">
                  <span aria-hidden="true" className="size-4 shrink-0 rounded ring-1 ring-black/10" style={{ backgroundColor: b.colour }} />
                  {b.label}
                </li>
              ))}
            </ul>
          </>
        ) : null}

        <p className={cn("text-[0.6875rem] font-semibold uppercase tracking-wider text-ink-muted", zoomedOut ? "mt-2.5 border-t border-line pt-2.5" : "mt-2.5")}>Districts · {lens.noun.many} in each</p>
        <ul className="mt-1.5 space-y-0.5">
          {DISTRICT_BANDS.map((b) => {
            const active = filter.band === b.key;
            const n = counts[b.key] ?? 0;
            return (
              <li key={b.key}>
                <button
                  type="button"
                  onClick={() => toggleBand(b.key)}
                  aria-pressed={active}
                  title={active ? "Show every district again" : `Show only the ${n} districts with ${b.label} ${lens.noun.many}`}
                  className={cn("group flex w-full items-center gap-3 rounded-xl px-2 py-1 text-left transition", active ? "bg-surface-muted ring-2 ring-ink/70" : "hover:bg-surface-muted", filter.band && !active && "opacity-50 hover:opacity-100")}
                >
                  <span aria-hidden="true" className="size-6 shrink-0 rounded-md shadow-inner ring-1 ring-black/10 transition group-hover:scale-110" style={{ backgroundColor: b.colour }} />
                  <span className="min-w-0 flex-1 text-[0.8125rem] font-semibold leading-tight text-ink">
                    {b.label} {b.key === "one" ? lens.noun.one : lens.noun.many}
                  </span>
                  <span className="text-right text-sm font-bold tabular-nums leading-tight text-ink">{n}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <p className="mt-1 text-center text-[0.6875rem] text-ink-muted">
          {filter.band ? (
            <button type="button" onClick={() => onFilter({ band: null })} className="font-semibold text-primary-ink underline-offset-2 hover:underline">
              Show every district again
            </button>
          ) : (
            <>👆 Tap a colour to show only those districts</>
          )}
        </p>

        <div className="mt-2.5 border-t border-line pt-2.5">
          {Object.entries(lens.typeColours).map(([type, colour]) => (
            <p key={type} className="mt-1 flex items-center gap-2 text-xs text-ink">
              <ShopPin colour={colour} />
              One {type.toLowerCase()} (open a district to see them)
            </p>
          ))}
          <p className="mt-1.5 flex items-center gap-2 text-[0.6875rem] text-ink-muted">
            <span aria-hidden="true" className="h-1.5 w-4 shrink-0 rounded ring-1 ring-ink/60" style={{ backgroundColor: SELECTED_COLOUR }} />
            Selected
            <span aria-hidden="true" className="ml-2 h-1.5 w-4 shrink-0 rounded" style={{ backgroundColor: HOVER_COLOUR }} />
            Under the mouse
          </p>
          <p className="mt-1.5 text-[0.6875rem] leading-4 text-ink-muted">Pins stand somewhere in their district: the list has towns, not map positions.</p>
        </div>
      </div>
    </>
  );
}
