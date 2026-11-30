import type { ReactNode } from "react";
import { formatCount } from "../format";
import { STAFF_BANDS, type PeopleSummary } from "../people";

interface Kpi {
  id: string;
  label: string;
  value: string;
  note: string;
  icon: ReactNode;
  /** Icon colour, as a CSS colour. */
  tint?: string;
  /** Only where the note names the same denominator, so the line shows exactly what the words say. */
  share?: number;
}

const ICON = { viewBox: "0 0 20 20", width: 16, height: 16, fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round" } as const;
const HIRE = STAFF_BANDS[0];

/**
 * Four figures under the map, the same ones the Globe's team insights show and counted the same way (people.ts): the
 * people in the team, the places they cover, the places to hire in first, and the positions the sheet marks vacant.
 */
export function MapKpiStrip({ summary, drawnPlaces }: { summary: PeopleSummary; drawnPlaces: number }) {
  const cards: Kpi[] = [
    {
      id: "people",
      label: "People",
      value: formatCount(summary.people),
      note: `${summary.fieldStaffPerPlace.toFixed(1)} field staff per place`,
      icon: (
        <svg {...ICON} aria-hidden="true" focusable="false">
          <circle cx="7.5" cy="7" r="2.75" />
          <path d="M2.75 16.5c.5-2.75 2.4-4.25 4.75-4.25s4.25 1.5 4.75 4.25" />
          <circle cx="14" cy="7.75" r="2.1" />
          <path d="M13.6 12.3c1.9.1 3.2 1.4 3.65 3.7" />
        </svg>
      ),
    },
    {
      id: "places",
      label: "Places covered",
      value: formatCount(summary.places),
      note: `${formatCount(drawnPlaces)} drawn on the map`,
      icon: (
        <svg {...ICON} aria-hidden="true" focusable="false">
          <path d="M10 17s5-4.6 5-9a5 5 0 1 0-10 0c0 4.4 5 9 5 9Z" />
          <circle cx="10" cy="8" r="1.8" />
        </svg>
      ),
      share: summary.places > 0 ? drawnPlaces / summary.places : undefined,
    },
    {
      id: "hire",
      label: "Hire here first",
      value: formatCount(summary.byBand.low),
      note: "places with only 1–2 people",
      tint: HIRE.colour,
      icon: (
        <svg {...ICON} aria-hidden="true" focusable="false">
          <circle cx="8" cy="7" r="2.75" />
          <path d="M3 16.5c.5-2.75 2.4-4.25 5-4.25 1.2 0 2.2.3 3 .9M15 11.5v5M12.5 14h5" />
        </svg>
      ),
    },
    {
      id: "vacant",
      label: "Vacant positions",
      value: formatCount(summary.vacancies),
      note: "marked vacant in the sheet",
      icon: (
        <svg {...ICON} aria-hidden="true" focusable="false">
          <rect x="3.5" y="3.5" width="13" height="13" rx="3" strokeDasharray="2.5 2" />
          <path d="M10 7.5v5M7.5 10h5" />
        </svg>
      ),
    },
  ];
  return (
    <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4 lg:gap-3" data-testid="map-kpis" aria-label="Key figures">
      {cards.map((card) => (
        // dt and dd stay the tile's only children (a <dl> group); the icon and the progress line are decorative and
        // positioned inside them.
        <div key={card.id} data-testid={`map-kpi-${card.id}`} className="relative min-w-0 overflow-hidden rounded-xl border border-line/80 bg-white px-3 py-1.5 transition hover:shadow-card sm:px-3.5">
          <dt className="flex min-w-0 items-center gap-1.5 text-[0.6875rem] font-semibold uppercase leading-4 tracking-wider text-ink-muted">
            <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center rounded bg-surface-muted text-ink-muted [&>svg]:size-3" style={card.tint ? { color: card.tint } : undefined}>
              {card.icon}
            </span>
            <span className="truncate">{card.label}</span>
          </dt>
          <dd className="mt-px flex min-w-0 flex-wrap items-baseline gap-x-2">
            <span className="text-xl font-semibold leading-6 tracking-tight text-ink tabular-nums">{card.value}</span>
            <span className="truncate text-[0.6875rem] leading-4 text-ink-muted">{card.note}</span>
            {card.share !== undefined ? (
              <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[3px] bg-line/60">
                <span className="block h-full rounded-r-full bg-primary" style={{ width: `${Math.min(100, card.share * 100)}%` }} />
              </span>
            ) : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}
