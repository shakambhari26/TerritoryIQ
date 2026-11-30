"use client";

import { cn } from "@/lib/cn";
import type { Lens, LensId } from "../registry";

/**
 * The switch at the top of the globe: which business question the map answers. Every lens colours the same districts
 * and blocks with its own data; switching keeps the camera and the selected place.
 */

function LensIcon({ id }: { id: LensId }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {id === "sales" ? (
        <>
          <circle cx="7.5" cy="7" r="2.6" />
          <path d="M2.8 16c.5-2.7 2.3-4.2 4.7-4.2s4.2 1.5 4.7 4.2" />
          <circle cx="14" cy="7.6" r="2.1" />
          <path d="M13.4 11.9c1.9.1 3.3 1.4 3.8 3.6" />
        </>
      ) : id === "customers" ? (
        <>
          <circle cx="10" cy="10" r="6.8" />
          <path d="M3.4 8h13.2M3.4 12h13.2M10 3.2c-2.4 2.2-2.4 11.4 0 13.6M10 3.2c2.4 2.2 2.4 11.4 0 13.6" />
        </>
      ) : (
        <>
          <path d="M3.5 8.5h13l-1.3-4h-10.4z" />
          <path d="M4.5 8.5v7.5h11V8.5" />
          <path d="M8.5 16v-4h3v4" />
        </>
      )}
    </svg>
  );
}

export function LensSwitch({ lenses, active, onChange, badges }: { lenses: readonly Lens[]; active: LensId; onChange: (id: LensId) => void; badges: Partial<Record<LensId, string>> }) {
  const current = lenses.find((l) => l.id === active) ?? lenses[0];
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="globe-lens-switch">
      <div role="group" aria-label="What the map shows" className="inline-flex max-w-full flex-wrap gap-1 rounded-xl bg-surface p-1 shadow-card ring-1 ring-line">
        {lenses.map((lens) => {
          const on = lens.id === active;
          return (
            <button
              key={lens.id}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(lens.id)}
              data-lens={lens.id}
              className={cn(
                "inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-lg px-3.5 text-sm font-semibold transition",
                on ? "bg-primary text-white shadow-float" : "text-ink hover:bg-primary-soft hover:text-primary-ink",
              )}
            >
              <LensIcon id={lens.id} />
              {lens.label}
              {badges[lens.id] ? <span className={cn("rounded-full px-1.5 py-0.5 text-[0.6875rem] font-semibold tabular-nums", on ? "bg-white/20 text-white" : "bg-surface-muted text-ink-muted")}>{badges[lens.id]}</span> : null}
            </button>
          );
        })}
      </div>
      <p className="min-w-[14rem] flex-1 text-xs leading-5 text-ink-muted" aria-live="polite">
        <strong className="font-semibold text-ink">{current.question}</strong> {current.colourHint} Click a place to see {current.kind === "team" ? "who works there" : `its ${current.noun.many}`}.
      </p>
    </div>
  );
}
