import { cn } from "@/lib/cn";
import { BAND_RANGE, BAND_WORDS, STAFF_BANDS, type BandKey } from "../people";

/**
 * Places by how many people work there, in the Globe's four colours: a stacked bar and, unless `bare`, one line per
 * colour with its words and count. Colour is never the only cue: every colour is named.
 */
export function BandBar({ counts, label, bare = false, className }: { counts: Record<BandKey, number>; label: string; bare?: boolean; className?: string }) {
  const total = STAFF_BANDS.reduce((n, b) => n + counts[b.key], 0);
  return (
    <div className={className} data-testid="band-bar">
      <div role="img" aria-label={`${label}: ${STAFF_BANDS.map((b) => `${counts[b.key]} ${BAND_WORDS[b.key].toLowerCase()}`).join(", ")}`} className="flex h-2.5 w-full overflow-hidden rounded-full bg-line/60">
        {total > 0
          ? STAFF_BANDS.map((b) =>
              counts[b.key] > 0 ? <span key={b.key} className="h-full" style={{ width: `${(counts[b.key] / total) * 100}%`, background: b.colour }} /> : null,
            )
          : null}
      </div>
      {bare ? null : (
        <ul className="mt-2.5 grid gap-1.5 text-xs">
          {STAFF_BANDS.map((b) => (
            <li key={b.key} className="flex items-center justify-between gap-2" data-band-count={b.key}>
              <span className="flex min-w-0 items-center gap-2">
                <span aria-hidden="true" className="size-2.5 shrink-0 rounded-sm" style={{ background: b.colour }} />
                <span className="truncate">
                  <span className="font-medium text-ink">{BAND_WORDS[b.key]}</span> <span className="text-ink-muted">· {BAND_RANGE[b.key]}</span>
                </span>
              </span>
              <span className="font-semibold tabular-nums text-ink">{counts[b.key]}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A small coloured dot and words for one place's or district's band. */
export function BandChip({ band, className }: { band: BandKey | null; className?: string }) {
  if (!band) return <span className={cn("text-xs text-ink-muted", className)}>Nobody listed</span>;
  const colour = STAFF_BANDS.find((b) => b.key === band)!.colour;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line/80 bg-white px-2 py-0.5 text-xs font-medium leading-4 text-ink", className)} data-band={band}>
      <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: colour }} />
      {BAND_WORDS[band]}
    </span>
  );
}
