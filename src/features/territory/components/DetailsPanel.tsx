"use client";

import type { ReactNode } from "react";
import { Card } from "@/components/ui/Card";
import { MANAGERS_HEADING, ROLE_NAME } from "@/features/globe/staffing";
import { formatCount, plural } from "../format";
import type { TerritoryModel } from "../model";
import { BAND_RANGE, type PlacePeople, type TeamPeople } from "../people";
import type { Selection } from "../types";
import { STAFF_ROLES } from "../types";
import { BandBar, BandChip } from "./BandBar";
import { PANEL_LIST_HIDES_FOR_RAIL } from "./layout-classes";
import { Note, Section, buttonClass } from "./ui";

interface DetailsPanelProps {
  model: TerritoryModel;
  team: TeamPeople;
  selection: Selection;
  /** Places that have a drawn outline in the loaded layer. */
  shapeIds: ReadonlySet<string>;
  layerReady: boolean;
  onSelect: (selection: Selection) => void;
  /** The district list shown when nothing is selected. It steps aside by itself when the map frame shows the same list as a rail. */
  districtList?: ReactNode;
}

/** Where team changes are made: the Globe's "Manage the team" section, saved for everyone with a reason. */
const TEAM_CHANGE_HREF = "/globe#team-manager";

function RowButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center justify-between gap-2 rounded-xl border border-line/80 bg-white px-3 py-2 text-left text-sm transition hover:border-primary/40 hover:bg-primary-soft/40"
    >
      {children}
    </button>
  );
}

/** What is selected: one calm card at the top of the panel, the kind of thing in small text above its name. */
function Hero({ eyebrow, title, children }: { eyebrow: ReactNode; title: string; children?: ReactNode }) {
  return (
    <header className="rounded-2xl bg-primary-soft/60 p-4 ring-1 ring-primary/10">
      <p className="text-xs text-ink-muted">{eyebrow}</p>
      <h3 className="mt-0.5 text-xl font-semibold leading-snug tracking-tight text-ink">{title}</h3>
      {children}
    </header>
  );
}

/** The way to change the team: on the Globe, where every change is saved for everyone with a reason and can be undone. */
function TeamChangeLink() {
  return (
    <a
      href={TEAM_CHANGE_HREF}
      data-testid="team-change-link"
      className="flex items-center gap-3 rounded-xl border border-line/80 bg-white p-3 text-sm transition hover:border-primary/40 hover:bg-primary-soft/40"
    >
      <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary text-white">
        <svg focusable="false" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M10 4.5v11M4.5 10h11" />
        </svg>
      </span>
      <span className="min-w-0">
        <span className="block font-semibold text-ink">Someone joined, left or moved?</span>
        <span className="block text-xs text-ink-muted">Make a team change on the Globe. It is saved for everyone and shows here too.</span>
      </span>
    </a>
  );
}

/** One place's people, role by role, as the Globe lists them. */
function PeopleByRole({ people }: { people: PlacePeople }) {
  const roles = STAFF_ROLES.filter((role) => people.byRole[role].length > 0 || people.vacantByRole[role] > 0);
  if (roles.length === 0 && people.managers.length === 0) return <p className="text-ink-muted">Nobody is listed for this place.</p>;
  return (
    <ul className="space-y-2.5" data-testid="people-by-role">
      {people.managers.length > 0 ? (
        <li data-testid="place-managers">
          <p className="text-xs font-medium text-ink-muted">
            {MANAGERS_HEADING} <span className="font-normal">· oversee this place, not counted in the people number</span>
          </p>
          <ul className="mt-1 flex flex-wrap gap-1.5">
            {people.managers.map((m) => (
              <li key={m.name} className="rounded-lg border border-line px-2 py-1 text-sm text-ink">
                <span className="font-medium">{m.name}</span>
                <span className="block text-xs text-ink-muted">{m.roles.map((r) => ROLE_NAME[r] ?? r).join(" · ")}</span>
              </li>
            ))}
          </ul>
        </li>
      ) : null}
      {roles.map((role) => (
        <li key={role}>
          <p className="text-xs font-medium text-ink-muted">{ROLE_NAME[role] ?? role}</p>
          <ul className="mt-1 flex flex-wrap gap-1.5">
            {people.byRole[role].map((name) => (
              <li key={name} className="rounded-lg bg-surface-muted px-2 py-1 text-sm font-medium text-ink">
                {name}
              </li>
            ))}
            {people.vacantByRole[role] > 0 ? (
              <li className="rounded-lg border border-dashed border-line-strong px-2 py-1 text-sm text-ink-muted">
                Vacant{people.vacantByRole[role] > 1 ? ` × ${people.vacantByRole[role]}` : ""}
              </li>
            ) : null}
          </ul>
        </li>
      ))}
    </ul>
  );
}

function PlaceDetails({ model, team, shapeIds, layerReady, onSelect, id, fromRow }: DetailsPanelProps & { id: string; fromRow?: string }) {
  const feature = model.featureById.get(id)!;
  const people = team.byPlace.get(id);
  const district = feature.districtId ? model.featureById.get(feature.districtId) : undefined;
  const drawn = shapeIds.has(id);
  const units = (people?.unitIds ?? []).map((uid) => model.unitById.get(uid)!).filter(Boolean);
  return (
    <div className="space-y-5" data-testid="details-feature" data-feature-id={id}>
      <Hero eyebrow={<>Place{district ? ` in ${district.name}` : ""}</>} title={feature.name}>
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <BandChip band={people?.band.key ?? null} />
          {people ? (
            <span className="text-sm text-ink" data-testid="place-headcount">
              <strong className="font-semibold">{people.people}</strong> {people.people === 1 ? "person" : "people"}
              <span className="text-ink-muted">
                {" "}
                · {people.fieldStaff} field staff{people.vacancies > 0 ? ` · ${people.vacancies} vacant` : ""}
              </span>
            </span>
          ) : null}
        </div>
      </Hero>

      <Section title="Who works here">
        {people ? <PeopleByRole people={people} /> : <p className="text-ink-muted">Nobody is listed for this place.</p>}
        {people && people.band.key === "low" ? <Note tone="warn">Only {BAND_RANGE.low} work here: the Globe marks it red, hire here first.</Note> : null}
      </Section>

      <TeamChangeLink />

      {units.length > 0 ? (
        <Section title={units.length === 1 ? "From the sheet" : `From the sheet (${units.length} rows, combined here)`}>
          <ul className="space-y-1.5">
            {units.map((unit) => {
              const territory = model.territoryById.get(unit.salesTerritoryId);
              return (
                <li key={unit.id} className="text-xs leading-5 text-ink-muted" data-unit-id={unit.id}>
                  <span className="font-medium text-ink">{unit.blockLabel.trim()}</span>
                  {unit.sourceRow > 0 ? ` · sheet row ${unit.sourceRow}` : " · added on the Globe"}
                  {territory ? (
                    <>
                      {" · sales territory "}
                      <button type="button" className="font-medium text-primary-ink underline-offset-2 hover:underline" onClick={() => onSelect({ kind: "territory", id: territory.id })}>
                        {territory.label}
                      </button>
                    </>
                  ) : null}
                  {fromRow === unit.id ? <span className="ml-1 rounded bg-primary-soft px-1 text-primary-ink">picked</span> : null}
                </li>
              );
            })}
          </ul>
        </Section>
      ) : null}

      <Section title="On the map">
        <p className="text-xs leading-5 text-ink-muted">
          {drawn
            ? "Drawn with a provisional outline, the same one the Globe draws."
            : !layerReady
              ? "The outlines are not loaded, so nothing is drawn."
              : `No outline: ${feature.boundaryGap ?? "the Globe has none for this place."} Its people are still counted.`}
        </p>
      </Section>
    </div>
  );
}

function DistrictDetails({ model, team, shapeIds, onSelect, id }: DetailsPanelProps & { id: string }) {
  const feature = model.featureById.get(id)!;
  const d = team.byDistrict.get(id);
  const places = model.dataset.features
    .filter((f) => f.kind === "block" && f.districtId === id)
    .map((f) => ({ feature: f, people: team.byPlace.get(f.id) }))
    .sort((a, b) => (a.people?.people ?? 0) - (b.people?.people ?? 0) || a.feature.name.localeCompare(b.feature.name));
  return (
    <div className="space-y-5" data-testid="details-district" data-feature-id={id}>
      <Hero eyebrow="District" title={feature.name}>
        {d && d.places > 0 ? (
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <BandChip band={d.band?.key ?? null} />
            <span className="text-sm text-ink">
              <strong className="font-semibold">{d.average!.toFixed(1)}</strong> people per place
              <span className="text-ink-muted"> · {plural(d.places, "place")} · {formatCount(d.people)} different people</span>
            </span>
          </div>
        ) : (
          <p className="mt-1 text-sm text-ink-muted">The sheet lists no place here.</p>
        )}
      </Hero>
      {d && d.places > 0 ? (
        <>
          <Section title="Places by people">
            <BandBar counts={d.byBand} label={`Places in ${feature.name}`} />
          </Section>
          <Section title="Places, fewest people first">
            <ul className="space-y-1.5">
              {places.map(({ feature: place, people }) => (
                <li key={place.id}>
                  <RowButton onClick={() => onSelect({ kind: "feature", id: place.id })}>
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-ink">{place.name}</span>
                      {shapeIds.has(place.id) ? null : <span className="block text-xs text-ink-muted">no outline on the map</span>}
                    </span>
                    <span className="flex shrink-0 items-center gap-2 text-xs tabular-nums text-ink-muted">
                      {people ? `${people.people} ${people.people === 1 ? "person" : "people"}` : "nobody"}
                      <span aria-hidden="true" className="size-2.5 rounded-sm" style={{ background: people?.band.colour ?? "#8796b0" }} />
                    </span>
                  </RowButton>
                </li>
              ))}
            </ul>
          </Section>
        </>
      ) : null}
      <TeamChangeLink />
    </div>
  );
}

function TerritoryDetails({ model, team, onSelect, id }: DetailsPanelProps & { id: string }) {
  const territory = model.territoryById.get(id)!;
  const placeIds = [...new Set(territory.unitIds.map((uid) => model.links.get(uid)?.featureId).filter((f): f is string => !!f))];
  return (
    <div className="space-y-5" data-testid="details-territory" data-territory-id={id}>
      <Hero eyebrow="Sales territory (the sheet's DISTRICT column)" title={territory.label}>
        <p className="mt-1 text-sm text-ink">
          {plural(placeIds.length, "place")} <span className="text-ink-muted">· highlighted on the map</span>
        </p>
      </Hero>
      <Section title="Its places">
        <ul className="space-y-1.5">
          {placeIds.map((placeId) => {
            const people = team.byPlace.get(placeId);
            return (
              <li key={placeId}>
                <RowButton onClick={() => onSelect({ kind: "feature", id: placeId })}>
                  <span className="truncate font-medium text-ink">{model.featureById.get(placeId)?.name ?? placeId}</span>
                  <span className="flex shrink-0 items-center gap-2 text-xs tabular-nums text-ink-muted">
                    {people ? `${people.people} ${people.people === 1 ? "person" : "people"}` : "nobody"}
                    <span aria-hidden="true" className="size-2.5 rounded-sm" style={{ background: people?.band.colour ?? "#8796b0" }} />
                  </span>
                </RowButton>
              </li>
            );
          })}
        </ul>
      </Section>
    </div>
  );
}

const GUIDE_STEPS = [
  { title: "Pick a district", text: "Click it on the map, or choose it from the list below." },
  { title: "Click a place", text: "See who works there and how many people it has." },
  { title: "Change the team on the Globe", text: "Someone joined, left or moved? Use “Make a team change”. It shows here too." },
] as const;

/** What the panel shows before anything is picked: how to use the page, the places by colour, and the districts to start from. */
function NothingSelected({ model, team, districtList }: { model: TerritoryModel; team: TeamPeople; districtList?: ReactNode }) {
  const source = model.dataset.meta.source;
  return (
    <div className="space-y-6" data-testid="details-empty">
      <section aria-labelledby="details-guide-title">
        <h3 id="details-guide-title" className="text-sm font-semibold text-ink">
          How to use this page
        </h3>
        <ol className="mt-3 space-y-3">
          {GUIDE_STEPS.map((step, i) => (
            <li key={step.title} className="flex gap-3">
              <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-semibold text-primary-ink">
                {i + 1}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium leading-6 text-ink">{step.title}</p>
                <p className="text-xs leading-5 text-ink-muted">{step.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>
      {/* When the district rail is beside the map it shows the same bar; one is enough. */}
      <Section title="Places by people" className={PANEL_LIST_HIDES_FOR_RAIL}>
        <BandBar counts={team.summary.byBand} label="Places by people" />
      </Section>
      <p className="flex gap-2 rounded-xl bg-surface-muted/70 px-3 py-2.5 text-xs leading-5 text-ink-muted" data-testid="details-source">
        <svg aria-hidden="true" focusable="false" viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" className="mt-[3px] shrink-0">
          <circle cx="10" cy="10" r="7.25" />
          <path d="M10 9v4.5M10 6.5v.01" />
        </svg>
        <span>
          The same team as the Globe: {formatCount(team.summary.people)} people in {formatCount(team.summary.places)} places, from the area-mapping sheet
          {source && source.teamVersion > 0 && source.teamSummary ? <> with the latest team change: “{source.teamSummary.replace(/.$/, "")}”</> : null}.
        </span>
      </p>
      {districtList ? (
        <Section title="Districts" className={PANEL_LIST_HIDES_FOR_RAIL}>
          <p className="text-xs text-ink-muted">Pick one to open it on the map. The number is people per place there.</p>
          {districtList}
        </Section>
      ) : null}
    </div>
  );
}

export function DetailsPanel(props: DetailsPanelProps) {
  const { model, selection } = props;
  const valid =
    selection &&
    (selection.kind === "unit"
      ? model.unitById.has(selection.id)
      : selection.kind === "feature"
        ? model.featureById.has(selection.id)
        : model.territoryById.has(selection.id));
  const unitPlace = selection?.kind === "unit" && valid ? model.links.get(selection.id)?.featureId : null;

  return (
    // On a wide screen the panel is as tall as the map frame and scrolls inside, so the page does not grow with it.
    <Card as="aside" aria-label="Details" className="flex flex-col overflow-hidden border border-line/80 lg:h-[calc(100dvh-6rem)] lg:min-h-[38rem]" data-testid="details-panel">
      <header className="z-10 flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-line/80 bg-surface px-5 py-3">
        <h2 className="text-base font-semibold tracking-tight text-ink">Details</h2>
        {props.selection && valid ? (
          <button type="button" className={buttonClass} onClick={() => props.onSelect(null)}>
            Clear selection
          </button>
        ) : null}
      </header>
      <div className="p-5 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
        {!selection || !valid ? (
          <NothingSelected model={model} team={props.team} districtList={props.districtList} />
        ) : selection.kind === "unit" ? (
          unitPlace ? (
            <PlaceDetails {...props} id={unitPlace} fromRow={selection.id} />
          ) : (
            <p className="text-sm text-ink-muted">This sheet row is not placed on the map.</p>
          )
        ) : selection.kind === "feature" ? (
          model.featureById.get(selection.id)!.kind === "district" ? (
            <DistrictDetails {...props} id={selection.id} />
          ) : (
            <PlaceDetails {...props} id={selection.id} />
          )
        ) : (
          <TerritoryDetails {...props} id={selection.id} />
        )}
      </div>
    </Card>
  );
}
