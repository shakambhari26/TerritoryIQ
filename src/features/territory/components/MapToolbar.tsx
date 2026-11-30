"use client";

import { cn } from "@/lib/cn";
import { LEVEL_LABEL, type Crumb, type MapContext } from "../map-level";
import type { SearchEntry, SearchHit } from "../search";
import { MapSearch } from "./MapSearch";

interface MapToolbarProps {
  crumbs: readonly Crumb[];
  context: MapContext;
  /** What the "back" action lands on, or null at state level. */
  backLabel: string | null;
  onBack: () => void;
  onCrumb: (crumb: Crumb) => void;
  searchIndex: readonly SearchEntry[];
  districtName: string | null;
  onSearchPick: (hit: SearchHit) => void;
  detailsOpen: boolean;
  onToggleDetails: () => void;
  detailsId: string;
  /** Representative pins: how many the current view offers, and whether they are drawn. */
  pinCount: number;
  pinsOn: boolean;
  onTogglePins: () => void;
}

/**
 * The map's header: where the map is (breadcrumb and level), a way back up, the pins, search, and the
 * toggle for the details panel. Going down a level is a click on the map or a search pick; going up is here.
 */
export function MapToolbar({
  crumbs,
  context,
  backLabel,
  onBack,
  onCrumb,
  searchIndex,
  districtName,
  onSearchPick,
  detailsOpen,
  onToggleDetails,
  detailsId,
  pinCount,
  pinsOn,
  onTogglePins,
}: MapToolbarProps) {
  return (
    <div className="@container flex flex-wrap items-center gap-x-2 gap-y-2" data-testid="map-toolbar">
      <div className="mr-1 flex min-w-0 max-sm:w-full flex-wrap items-center gap-x-2.5 gap-y-1.5">
        {backLabel ? (
          <button
            type="button"
            onClick={onBack}
            data-testid="map-back"
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-white px-2.5 text-sm font-medium text-ink shadow-[0_1px_2px_rgb(23_43_77/0.05)] transition hover:border-primary/40 hover:text-primary-ink"
          >
            <svg aria-hidden="true" focusable="false" viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 4 6 10l6 6" />
            </svg>
            <span>
              <span className="sr-only">Back to </span>
              {backLabel}
            </span>
          </button>
        ) : null}
        <nav aria-label="Map location" className="min-w-0">
          <ol className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm" data-testid="map-breadcrumb">
            {crumbs.map((crumb, i) => (
              <li key={crumb.key} className="flex min-w-0 items-center gap-1.5">
                {i > 0 ? (
                  <span aria-hidden="true" className="text-ink-subtle">
                    ›
                  </span>
                ) : null}
                {crumb.current ? (
                  <span aria-current="page" className="truncate text-[0.9375rem] font-semibold tracking-tight text-ink">
                    {crumb.label}
                  </span>
                ) : (
                  <button type="button" onClick={() => onCrumb(crumb)} className="truncate rounded text-primary-ink underline-offset-2 hover:underline">
                    {crumb.label}
                  </button>
                )}
              </li>
            ))}
          </ol>
        </nav>
        <span data-testid="map-level" className="rounded-full bg-primary-soft px-2 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wider text-primary-ink ring-1 ring-primary/15 @max-5xl:sr-only">
          {LEVEL_LABEL[context.level]}
        </span>
      </div>

      <button
        type="button"
        aria-pressed={pinsOn}
        onClick={onTogglePins}
        data-testid="pins-toggle"
        title={pinCount === 0 ? "No representative pins are supported by the data for this view" : `${pinsOn ? "Hide" : "Show"} the ${pinCount} representative pins`}
        className={cn(
          "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition sm:ml-auto",
          pinsOn ? "border-marker/40 bg-[linear-gradient(135deg,#fff7ed,#ffedd5)] text-ink shadow-[0_6px_14px_-10px_rgb(234_88_12/0.8)]" : "border-line bg-white text-ink hover:bg-surface-muted",
        )}
      >
        <svg aria-hidden="true" focusable="false" viewBox="0 0 28 36" width="10" height="13" className="shrink-0 overflow-visible">
          <path d="M14 35C14 35 3 22.5 3 13.5a11 11 0 1 1 22 0C25 22.5 14 35 14 35Z" fill={pinsOn ? "var(--color-marker)" : "none"} stroke="var(--color-marker)" strokeWidth="2.5" />
        </svg>
        <span className="@max-5xl:sr-only">Representatives</span>
        <span className="tabular-nums text-ink-muted">{pinCount}</span>
      </button>
      <div className="flex min-w-0 flex-1 items-start gap-2 sm:flex-none">
        <MapSearch index={searchIndex} districtId={context.districtId} districtName={districtName} onPick={onSearchPick} />
        <button
          type="button"
          aria-expanded={detailsOpen}
          aria-controls={detailsId}
          onClick={onToggleDetails}
          data-testid="details-toggle"
          title={detailsOpen ? "Hide the details panel" : "Show the details panel"}
          className={cn(
            "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition",
            detailsOpen ? "border-primary/30 bg-primary-soft text-primary-ink" : "border-line bg-white text-ink hover:bg-surface-muted",
          )}
        >
          <svg aria-hidden="true" focusable="false" viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <rect x="2.5" y="3.5" width="15" height="13" rx="2" />
            <path d="M12.5 3.5v13" />
          </svg>
          <span className="@max-5xl:sr-only">{detailsOpen ? "Hide details" : "Show details"}</span>
        </button>
      </div>
    </div>
  );
}
