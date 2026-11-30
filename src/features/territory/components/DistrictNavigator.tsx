"use client";

import { useEffect, useMemo, useRef } from "react";
import { districtRows } from "../district-nav";
import { formatCount } from "../format";
import { LEVEL_LABEL, STATE_NAME } from "../map-level";
import type { TerritoryModel } from "../model";
import { BAND_WORDS, type TeamPeople } from "../people";
import { BandBar } from "./BandBar";

export interface NavigatorPins {
  kind: "territory" | "block";
  count: number;
}

interface DistrictNavigatorProps {
  model: TerritoryModel;
  team: TeamPeople;
  /** The district the map is focused on, or null at the state overview. */
  focusedId: string | null;
  pins: NavigatorPins | null;
  /** `rail` is the left column of a wide map frame, with a summary card on top; `panel` is just the list, inside the details panel. */
  variant: "rail" | "panel";
  onPick: (districtId: string) => void;
  /** The row the pointer or keyboard is on, or null. The map outlines that district. */
  onHover: (districtId: string | null) => void;
}

function SummaryCard({ model, team, focusedId, pins }: Pick<DistrictNavigatorProps, "model" | "team" | "focusedId" | "pins">) {
  const district = focusedId ? team.byDistrict.get(focusedId) : null;
  const name = focusedId ? (model.featureById.get(focusedId)?.name ?? focusedId) : STATE_NAME;
  const level = focusedId ? LEVEL_LABEL.district : LEVEL_LABEL.state;
  const people = district ? district.people : team.summary.people;
  const places = district ? district.places : team.summary.places;
  const byBand = district ? district.byBand : team.summary.byBand;
  return (
    <section
      aria-label="Summary of the current map view"
      data-testid="navigator-summary"
      className="m-1.5 rounded-xl bg-primary-soft/60 px-3 pb-3 pt-2.5 ring-1 ring-primary/10"
    >
      <p className="flex items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-wider text-primary-ink">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
        {level}
      </p>
      <h3 className="mt-1 text-lg font-semibold leading-tight tracking-tight text-ink">{name}</h3>
      <p className="mt-1 text-xs leading-5 text-ink-muted">
        {places === 0 ? (
          "The sheet lists no place here."
        ) : (
          <>
            <span className="font-semibold tabular-nums text-ink">{formatCount(places)}</span> {places === 1 ? "place" : "places"},{" "}
            <span className="font-semibold tabular-nums text-ink">{formatCount(people)}</span> different people.
          </>
        )}
      </p>
      {places > 0 ? (
        <>
          <p className="mt-3 text-xs font-semibold text-ink">Places by people</p>
          <BandBar className="mt-1.5" counts={byBand} label="Places by people" />
        </>
      ) : null}
      {pins ? (
        <p className="mt-2.5 flex items-center gap-1.5 text-xs text-ink-muted" data-testid="navigator-pins">
          <svg aria-hidden="true" focusable="false" viewBox="0 0 15 20" width="9" height="12" className="shrink-0 overflow-visible">
            <path d="M7.5 19.4C7.5 19.4 1 12.6 1 7.6A6.5 6.5 0 1 1 14 7.6C14 12.6 7.5 19.4 7.5 19.4Z" fill="var(--color-marker)" />
          </svg>
          <span>
            <span className="font-semibold tabular-nums text-ink">{pins.count}</span> {pins.kind === "territory" ? "ASM pins, one per sales territory" : "pins, one per place"}
          </span>
        </p>
      ) : null}
    </section>
  );
}

/**
 * Every district, A to Z, as buttons: pick one to open it on the map. Each row shows the average number of people per
 * place there, in the Globe's colour for that number. Hovering or focusing a row outlines that district on the map. On a
 * wide map frame this is a rail beside the map (with a summary of the current view above the list); otherwise it is the
 * list in the details panel.
 */
export function DistrictNavigator({ model, team, focusedId, pins, variant, onPick, onHover }: DistrictNavigatorProps) {
  const rows = useMemo(() => districtRows(model), [model]);
  const selected = useRef<HTMLButtonElement | null>(null);
  const rail = variant === "rail";

  // The focused district's row is kept in view when the map moves to it from elsewhere (a click on the map, the search box).
  useEffect(() => {
    if (rail) selected.current?.scrollIntoView({ block: "nearest" });
  }, [rail, focusedId]);

  const list = (
    <ul aria-label="Districts" data-testid="district-list" className={rail ? "min-h-0 flex-1 space-y-0.5 overflow-y-auto px-1.5 pb-2" : "space-y-0.5"}>
      {rows.map((row) => {
        const isFocused = row.id === focusedId;
        const d = team.byDistrict.get(row.id);
        const summary = d && d.average !== null ? `${row.name}: ${d.people} people in ${d.places} places, ${d.average.toFixed(1)} per place (${BAND_WORDS[d.band!.key].toLowerCase()})` : `${row.name}: the sheet lists no place here`;
        return (
          <li key={row.id}>
            <button
              ref={isFocused ? selected : undefined}
              type="button"
              data-testid="district-row"
              data-district-id={row.id}
              aria-current={isFocused ? "true" : undefined}
              title={summary}
              onClick={() => onPick(row.id)}
              onPointerEnter={() => onHover(row.id)}
              onPointerLeave={() => onHover(null)}
              onFocus={() => onHover(row.id)}
              onBlur={() => onHover(null)}
              className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[0.8125rem] text-ink transition hover:bg-primary-soft/60 hover:text-primary-ink aria-[current=true]:bg-primary-soft aria-[current=true]:font-semibold aria-[current=true]:text-primary-ink aria-[current=true]:shadow-[inset_3px_0_0_var(--color-primary)]"
            >
              <span className="min-w-0 flex-1 truncate font-medium">{row.name}</span>
              {d?.band ? <span aria-hidden="true" className="size-2.5 shrink-0 rounded-sm" style={{ background: d.band.colour }} /> : null}
              <span className="w-[4.5rem] shrink-0 text-right text-xs tabular-nums text-ink-muted">
                {d && d.average !== null ? `${d.average.toFixed(1)} / place` : "no places"}
                <span className="sr-only">{`. ${summary}`}{isFocused ? ", open on the map" : ""}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );

  if (!rail) return list;
  return (
    <>
      <SummaryCard model={model} team={team} focusedId={focusedId} pins={pins} />
      <div className="flex items-baseline justify-between px-3.5 pb-1 pt-1.5">
        <h3 className="text-[0.6875rem] font-semibold uppercase tracking-wider text-ink-muted">
          Districts <span className="font-medium tabular-nums text-ink-subtle">{rows.length}</span>
        </h3>
        <span className="text-[0.6875rem] text-ink-subtle">people per place</span>
      </div>
      {list}
    </>
  );
}
