"use client";

import { useDeferredValue, useId, useMemo, useState } from "react";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/cn";
import { formatCount } from "../format";
import type { TerritoryModel } from "../model";
import { BAND_WORDS, STAFF_BANDS, type BandKey, type TeamPeople } from "../people";
import { STAFF_ROLES, type Selection } from "../types";
import { BandChip } from "./BandBar";
import { buttonClass, inputClass } from "./ui";

interface AreaListProps {
  model: TerritoryModel;
  team: TeamPeople;
  selection: Selection;
  shapeIds: ReadonlySet<string>;
  layerReady: boolean;
  onSelect: (selection: Selection) => void;
}

interface Item {
  id: string;
  name: string;
  district: string;
  districtId: string | null;
  people: number;
  vacancies: number;
  band: BandKey | null;
  outline: boolean;
  haystack: string;
}

/**
 * Every place the Globe lists, fewest people first, whether or not it has an outline on the map: the way to find a place
 * by name, district or person, or to list every place in one colour (the Globe's "Find places by number of people").
 */
export function AreaList({ model, team, selection, shapeIds, layerReady, onSelect }: AreaListProps) {
  const uid = useId();
  const [query, setQuery] = useState("");
  const [band, setBand] = useState<BandKey | "any">("any");
  const [district, setDistrict] = useState("any");
  const deferredQuery = useDeferredValue(query);

  const items = useMemo((): Item[] => {
    return model.dataset.features
      .filter((f) => f.kind === "block")
      .map((feature) => {
        const p = team.byPlace.get(feature.id);
        const districtName = feature.districtId ? (model.featureById.get(feature.districtId)?.name ?? "") : "";
        const names = p ? [...STAFF_ROLES.flatMap((r) => p.byRole[r]), ...p.managers.map((m) => m.name)].join(" ") : "";
        return {
          id: feature.id,
          name: feature.name,
          district: districtName,
          districtId: feature.districtId,
          people: p?.people ?? 0,
          vacancies: p?.vacancies ?? 0,
          band: p?.band.key ?? null,
          outline: shapeIds.has(feature.id),
          haystack: `${feature.name} ${districtName} ${names}`.toLowerCase(),
        };
      })
      .sort((a, b) => a.people - b.people || a.district.localeCompare(b.district) || a.name.localeCompare(b.name));
  }, [model, team, shapeIds]);

  const districts = useMemo(() => model.dataset.features.filter((f) => f.kind === "district").sort((a, b) => a.name.localeCompare(b.name)), [model]);

  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return items.filter((item) => (band === "any" || item.band === band) && (district === "any" || item.districtId === district) && (q === "" || item.haystack.includes(q)));
  }, [items, deferredQuery, band, district]);

  const selectedId =
    selection?.kind === "feature" ? selection.id : selection?.kind === "unit" ? (model.links.get(selection.id)?.featureId ?? null) : null;
  const filtering = band !== "any" || district !== "any" || query !== "";

  return (
    <Card as="section" aria-label="Places" className="@container flex flex-col overflow-hidden ring-1 ring-line/60" data-testid="area-list">
      <header className="space-y-3 border-b border-line/80 px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-tight text-ink">Find a place</h2>
          <p className="text-xs text-ink-muted">Every place, fewest people first. Search by place, district or a person’s name.</p>
        </div>
        <div role="group" aria-label="Show places by people" className="flex flex-wrap gap-1.5" data-testid="band-filter">
          <button
            type="button"
            aria-pressed={band === "any"}
            onClick={() => setBand("any")}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition",
              band === "any" ? "border-ink bg-ink text-white" : "border-line bg-white text-ink hover:border-line-strong",
            )}
          >
            All places <span className="tabular-nums opacity-80">{formatCount(items.length)}</span>
          </button>
          {STAFF_BANDS.map((b) => (
            <button
              key={b.key}
              type="button"
              aria-pressed={band === b.key}
              onClick={() => setBand(band === b.key ? "any" : b.key)}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition",
                band === b.key ? "border-ink bg-ink text-white" : "border-line bg-white text-ink hover:border-line-strong",
              )}
            >
              <span aria-hidden="true" className="size-2.5 rounded-sm" style={{ background: b.colour }} />
              {BAND_WORDS[b.key]} <span className="tabular-nums opacity-80">{formatCount(team.summary.byBand[b.key])}</span>
            </button>
          ))}
        </div>
        <div className="grid gap-2 @xl:grid-cols-[minmax(0,1fr)_14rem]">
          <div className="relative">
            <label htmlFor={`${uid}-q`} className="sr-only">
              Search places, districts or people
            </label>
            <svg aria-hidden="true" focusable="false" viewBox="0 0 20 20" width="16" height="16" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-subtle" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
              <circle cx="8.5" cy="8.5" r="5.5" />
              <path d="m13 13 4 4" />
            </svg>
            <input
              id={`${uid}-q`}
              type="search"
              className={cn(inputClass, "h-10 pl-9")}
              placeholder="Search a place, district or person"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoComplete="off"
            />
          </div>
          <div>
            <label htmlFor={`${uid}-district`} className="sr-only">
              Filter by district
            </label>
            <select id={`${uid}-district`} className={cn(inputClass, "h-10")} value={district} onChange={(e) => setDistrict(e.target.value)}>
              <option value="any">All districts</option>
              {districts.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 text-xs text-ink-muted">
          <p role="status" data-testid="area-count">
            Showing {formatCount(filtered.length)} of {formatCount(items.length)} places
            {!layerReady ? " · outlines not loaded" : ""}
          </p>
          {filtering ? (
            <button
              type="button"
              className={buttonClass}
              onClick={() => {
                setBand("any");
                setDistrict("any");
                setQuery("");
              }}
            >
              Reset filters
            </button>
          ) : null}
        </div>
      </header>

      <ul className="max-h-[26rem] space-y-1 overflow-y-auto p-2" data-testid="area-items">
        {filtered.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              aria-current={selectedId === item.id ? "true" : undefined}
              data-area-id={item.id}
              data-band={item.band ?? "none"}
              onClick={() => onSelect({ kind: "feature", id: item.id })}
              className={cn(
                "group flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition hover:bg-primary-soft/50",
                selectedId === item.id && "bg-primary-soft ring-1 ring-primary/25 hover:bg-primary-soft",
              )}
            >
              <span className="flex min-w-0 items-center gap-3">
                <span aria-hidden="true" className="h-8 w-1 shrink-0 rounded-full" style={{ background: STAFF_BANDS.find((b) => b.key === item.band)?.colour ?? "#8796b0" }} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-ink group-hover:text-primary-ink">{item.name}</span>
                  <span className="block truncate text-xs text-ink-muted">
                    {item.district} · {item.people} {item.people === 1 ? "person" : "people"}
                    {item.vacancies > 0 ? ` · ${item.vacancies} vacant` : ""}
                    {item.outline ? "" : " · no outline on the map"}
                  </span>
                </span>
              </span>
              <BandChip band={item.band} />
            </button>
          </li>
        ))}
        {filtered.length === 0 ? (
          <li className="flex flex-col items-center gap-1 px-5 py-8 text-center text-sm text-ink-muted">
            <span className="font-medium text-ink">Nothing matches.</span>
            <span className="text-xs">Try another word, or reset the filters.</span>
          </li>
        ) : null}
      </ul>
    </Card>
  );
}
