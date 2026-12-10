"use client";

import { cn } from "@/lib/cn";
import type { MonthPick } from "../network-month";
import type { NetworkManifest } from "../network-types";

/**
 * "Show sales for: All months · Apr · May · ..." A tap on a month shows that month's sales everywhere in the lens (the
 * panel, the pins, the insights); a second tap, or "All months", goes back to the whole period. Hidden when the sheet
 * has no month columns.
 */
export function MonthFilter({
  network,
  month,
  onMonth,
  className,
  word = "sales",
}: {
  network: NetworkManifest;
  month: MonthPick;
  onMonth: (next: MonthPick) => void;
  className?: string;
  /** What the months measure ("sales", "lifting"): the lens's volumeWord. */
  word?: string;
}) {
  const { months, period } = network.meta;
  if (months.length < 2) return null;
  const chip = (active: boolean) =>
    cn(
      "h-7 rounded-full px-2.5 text-xs font-semibold tabular-nums transition",
      active ? "bg-primary text-white shadow-sm" : "bg-surface-muted text-ink hover:bg-primary-soft hover:text-primary-ink",
    );
  return (
    <div className={cn("flex flex-wrap items-center gap-1", className)} role="group" aria-label={`Show ${word} for`} data-testid="network-month-filter">
      <span className="mr-0.5 text-[0.6875rem] font-semibold text-ink-muted">{word[0].toUpperCase() + word.slice(1)} for</span>
      <button type="button" aria-pressed={month === null} onClick={() => onMonth(null)} className={chip(month === null)} title={`All months together (${period ?? ""})`}>
        All months
      </button>
      {months.map((m, i) => (
        <button key={m} type="button" aria-pressed={month === i} onClick={() => onMonth(month === i ? null : i)} className={chip(month === i)} title={month === i ? "Show all months again" : `Show only ${m} ${word}`}>
          {m}
        </button>
      ))}
    </div>
  );
}
