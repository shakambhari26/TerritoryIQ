"use client";

import { useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import { HOVER_COLOUR, SELECTED_COLOUR } from "../../styles";
import type { Level, ManifestBlock } from "../../types";
import { COUNT_BANDS, COVERAGE_BANDS, countBand, countsByPlace, isTown, type NetworkFilter } from "../network-paint";
import type { NetworkManifest } from "../network-types";
import type { NetworkLens } from "../registry";

/**
 * The map key of a network lens: what each block colour means, how many places are in each (a tap shows only those),
 * how districts are coloured when zoomed out, and the pin. Same layout as the sales lens's key (MapGuide.tsx).
 */

export function ShopPin({ colour, size = 14 }: { colour: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 32" width={size} height={(size * 32) / 24} aria-hidden="true" className="shrink-0 drop-shadow-sm">
      <path d="M12 31s10-11.2 10-19A10 10 0 0 0 2 12c0 7.8 10 19 10 19z" fill={colour} stroke="#fff" strokeWidth="2" />
      <path d="M6.6 10h10.8l-1-3.4H7.6z" fill="#fff" />
      <path d="M7.6 10.8h8.8v5.6H7.6z" fill="#fff" />
      <path d="M10.6 12.8h2.8v3.6h-2.8z" fill={colour} />
    </svg>
  );
}

interface Props {
  lens: NetworkLens;
  network: NetworkManifest;
  blocks: readonly ManifestBlock[];
  filter: NetworkFilter;
  onFilter: (next: NetworkFilter) => void;
  level: Level;
}

export function NetworkGuide({ lens, network, blocks, filter, onFilter, level }: Props) {
  const [open, setOpen] = useState<boolean | null>(null);
  const counts = useMemo(() => {
    const byPlace = countsByPlace(network);
    const c: Record<string, number> = {};
    for (const b of blocks) {
      if (isTown(b.id)) continue;
      const key = countBand(byPlace.get(b.id)?.count ?? 0).key;
      c[key] = (c[key] ?? 0) + 1;
    }
    return c;
  }, [blocks, network]);
  const total = COUNT_BANDS.reduce((n, b) => n + (counts[b.key] ?? 0), 0);
  const toggleBand = (key: NetworkFilter["band"]) => onFilter({ ...filter, band: filter.band === key ? null : key });
  const zoomedOut = level === "globe" || level === "state";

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
          {COUNT_BANDS.map((b) => (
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
            <p className="text-[0.6875rem] leading-4 text-ink-muted">{zoomedOut ? `Districts: share of blocks with a ${lens.noun.one}` : `Colour = ${lens.noun.many} in a block`}</p>
          </div>
          <button type="button" onClick={() => setOpen(false)} aria-label="Hide the map key" title="Hide" className="-mr-1 -mt-1 grid size-7 place-items-center rounded-full text-ink-muted hover:bg-surface-muted hover:text-ink">
            <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M5 5l10 10M15 5L5 15" />
            </svg>
          </button>
        </div>

        {zoomedOut ? (
          <ul className="mt-2 grid grid-cols-2 gap-1" aria-label="District colours">
            {COVERAGE_BANDS.map((b) => (
              <li key={b.key} className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-xs text-ink">
                <span aria-hidden="true" className="size-4 shrink-0 rounded ring-1 ring-black/10" style={{ backgroundColor: b.colour }} />
                {b.label}
              </li>
            ))}
          </ul>
        ) : null}

        <p className={cn("text-[0.6875rem] font-semibold uppercase tracking-wider text-ink-muted", zoomedOut ? "mt-2.5 border-t border-line pt-2.5" : "mt-2.5")}>Blocks · {lens.noun.many} in each</p>
        <div aria-hidden="true" className="mt-1.5 flex h-2.5 gap-0.5 overflow-hidden rounded-full">
          {COUNT_BANDS.map((b) => (
            <span key={b.key} className={cn("transition-opacity", filter.band && filter.band !== b.key && "opacity-25")} style={{ backgroundColor: b.colour, flexGrow: counts[b.key] ?? 0, flexBasis: 0 }} />
          ))}
        </div>
        <p className="mt-1 flex justify-between text-[0.625rem] font-medium uppercase tracking-wider text-ink-muted">
          <span>Gap</span>
          <span>Dense</span>
        </p>
        <ul className="mt-1.5 space-y-0.5">
          {COUNT_BANDS.map((b) => {
            const active = filter.band === b.key;
            const n = counts[b.key] ?? 0;
            return (
              <li key={b.key}>
                <button
                  type="button"
                  onClick={() => toggleBand(b.key)}
                  aria-pressed={active}
                  title={active ? "Show every block again" : `Show only the ${n} blocks with ${b.hint} ${lens.noun.many}`}
                  className={cn("group flex w-full items-center gap-3 rounded-xl px-2 py-1 text-left transition", active ? "bg-surface-muted ring-2 ring-ink/70" : "hover:bg-surface-muted", filter.band && !active && "opacity-50 hover:opacity-100")}
                >
                  <span aria-hidden="true" className="size-6 shrink-0 rounded-md shadow-inner ring-1 ring-black/10 transition group-hover:scale-110" style={{ backgroundColor: b.colour }} />
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block text-[0.8125rem] font-semibold text-ink">{b.word}</span>
                    <span className="block text-[0.6875rem] text-ink-muted">
                      {b.hint} {b.key === "one" ? lens.noun.one : lens.noun.many}
                    </span>
                  </span>
                  <span className="text-right leading-tight">
                    <span className="block text-sm font-bold tabular-nums text-ink">{n}</span>
                    <span className="block text-[0.625rem] text-ink-muted">{total ? `${Math.round((n / total) * 100)}%` : ""}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <p className="mt-1 text-center text-[0.6875rem] text-ink-muted">
          {filter.band ? (
            <button type="button" onClick={() => onFilter({ ...filter, band: null })} className="font-semibold text-primary-ink underline-offset-2 hover:underline">
              Show every block again
            </button>
          ) : (
            <>👆 Tap a colour to show only those blocks</>
          )}
        </p>

        <div className="mt-2.5 border-t border-line pt-2.5">
          <p className="flex items-center gap-2 text-xs text-ink">
            <ShopPin colour={lens.pinColour} />
            One {lens.noun.one} (open a block to see them)
          </p>
          <p className="mt-1.5 flex items-center gap-2 text-[0.6875rem] text-ink-muted">
            <span aria-hidden="true" className="h-1.5 w-4 shrink-0 rounded ring-1 ring-ink/60" style={{ backgroundColor: SELECTED_COLOUR }} />
            Selected
            <span aria-hidden="true" className="ml-2 h-1.5 w-4 shrink-0 rounded" style={{ backgroundColor: HOVER_COLOUR }} />
            Under the mouse
          </p>
          {network.meta.counts.inTowns > 0 ? (
            <p className="mt-1.5 text-[0.6875rem] leading-4 text-ink-muted">
              {network.meta.counts.inTowns} {lens.noun.many} are in towns the map has no outline for; they are listed in their district.
            </p>
          ) : null}
        </div>
      </div>
    </>
  );
}
