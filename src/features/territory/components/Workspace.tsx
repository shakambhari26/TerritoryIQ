"use client";

import { useCallback, useEffect, useId, useMemo, useState, useSyncExternalStore } from "react";
import { MapWorkspace } from "@/components/dashboard/MapWorkspace";
import { cn } from "@/lib/cn";
import { formatCount } from "../format";
import { layerProblem } from "../layer-validation";
import {
  STATE_NAME,
  actionForBackgroundClick,
  actionForEscape,
  actionForFeatureClick,
  breadcrumbs,
  mapContext,
  parentSelection,
  type Crumb,
  type MapAction,
} from "../map-level";
import { placeFill } from "../map-style";
import { buildModel } from "../model";
import { BAND_WORDS, teamPeople } from "../people";
import { districtQuality } from "../quality";
import { pinSetFor, pinsFor, type PinAnchor } from "../representatives";
import { buildSearchIndex, type SearchHit } from "../search";
import { parseSelectionHash, selectionForFeature, selectionToHash } from "../selection";
import type { BoundaryLayer, Selection, TerritoryDataset } from "../types";
import { AreaList } from "./AreaList";
import { DetailsPanel } from "./DetailsPanel";
import { DistrictNavigator, type NavigatorPins } from "./DistrictNavigator";
import { GeoMap, type LayerLoad } from "./GeoMap";
import { MapKpiStrip } from "./MapKpiStrip";
import { MapLegend } from "./MapLegend";
import { MapToolbar } from "./MapToolbar";
import { RAIL_SHOWS_PANEL_CLOSED, RAIL_SHOWS_PANEL_OPEN } from "./layout-classes";

/** The Globe's own validated outlines, so both maps draw exactly the same places. */
const LAYER_URL = "/geo/globe-boundaries.json";

// ---- selection lives in the URL hash so a view can be shared and reloaded ----

const hashListeners = new Set<() => void>();
function subscribeHash(listener: () => void) {
  hashListeners.add(listener);
  window.addEventListener("hashchange", listener);
  return () => {
    hashListeners.delete(listener);
    window.removeEventListener("hashchange", listener);
  };
}
const readHash = () => window.location.hash;
function writeHash(hash: string) {
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${hash}`);
  hashListeners.forEach((listener) => listener());
}

function useBoundaryLayer(dataset: TerritoryDataset): LayerLoad {
  const [load, setLoad] = useState<LayerLoad>({ status: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    const known = new Set(dataset.features.map((f) => f.id));
    fetch(LAYER_URL, { signal: controller.signal, cache: "no-cache" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data: unknown = await response.json();
        const problem = layerProblem(data, known);
        setLoad(
          problem
            ? { status: "unavailable", reason: `The outline file was refused: ${problem}` }
            : { status: "ready", layer: data as BoundaryLayer },
        );
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const detail = error instanceof Error ? error.message : "unknown error";
        setLoad({
          status: "unavailable",
          reason: `The Globe's outline file ${LAYER_URL} could not be loaded (${detail}). Run "npm run data:build-globe" and restart the server. Places and people can still be listed without it.`,
        });
      });
    return () => controller.abort();
  }, [dataset]);
  return load;
}

export function Workspace({ dataset }: { dataset: TerritoryDataset }) {
  const model = useMemo(() => buildModel(dataset), [dataset]);
  const team = useMemo(() => teamPeople(dataset), [dataset]);
  const load = useBoundaryLayer(dataset);
  const detailsId = useId();

  const layer = load.status === "ready" ? load.layer : null;
  const shapeIds = useMemo(() => new Set(layer?.shapes.map((s) => s.featureId) ?? []), [layer]);
  const searchIndex = useMemo(() => buildSearchIndex(dataset.features, shapeIds), [dataset, shapeIds]);

  const [detailsOpen, setDetailsOpen] = useState(true);
  const [pinsOn, setPinsOn] = useState(true);
  // The district the pointer or keyboard is on in the navigator; the map outlines it.
  const [navHover, setNavHover] = useState<string | null>(null);
  // The first-use hint goes once the user has acted on the map (or selected anything); a summary takes its line.
  const [mapTouched, setMapTouched] = useState(false);
  const onMapInteract = useCallback(() => setMapTouched(true), []);

  const hash = useSyncExternalStore(subscribeHash, readHash, () => "");
  const selection: Selection = useMemo(() => parseSelectionHash(hash, model), [hash, model]);
  const select = useCallback((next: Selection) => writeHash(selectionToHash(next)), []);
  // The geographic level follows the selection, and the selection is in the URL, so the level is shared and restored with it.
  const context = useMemo(() => mapContext(model, selection), [model, selection]);
  const crumbs = useMemo(() => breadcrumbs(model, context), [model, context]);

  // A change of geographic context moves the map to it. Moving between places of one district does not.
  const [revealToken, setRevealToken] = useState(0);
  const reveal = useCallback(() => setRevealToken((n) => n + 1), []);
  // A hash changed from outside (address bar, back button, a shared link) also moves the map.
  useEffect(() => {
    window.addEventListener("hashchange", reveal);
    return () => window.removeEventListener("hashchange", reveal);
  }, [reveal]);
  const selectAndReveal = useCallback(
    (next: Selection) => {
      select(next);
      reveal();
    },
    [select, reveal],
  );
  const perform = useCallback(
    (action: MapAction) => {
      if (action.type !== "select") return;
      select(action.selection);
      if (action.reveal) reveal();
    },
    [select, reveal],
  );

  // What the map emphasises for the current selection.
  const { focusId, highlighted, dimOthers } = useMemo(() => {
    const set = new Set<string>();
    let focus: string | null = null;
    let dim = false;
    if (selection?.kind === "unit") {
      const link = model.links.get(selection.id)!;
      if (link.featureId) {
        focus = link.featureId;
        set.add(link.featureId);
      }
    } else if (selection?.kind === "feature") {
      focus = selection.id;
      set.add(selection.id);
    } else if (selection?.kind === "territory") {
      dim = true;
      for (const unitId of model.territoryById.get(selection.id)!.unitIds) {
        const fid = model.links.get(unitId)!.featureId;
        if (fid && shapeIds.has(fid)) set.add(fid);
      }
    }
    return { focusId: focus, highlighted: set, dimOthers: dim };
  }, [selection, model, shapeIds]);

  // Representative pins. Their positions are the outline layer's own label points (no position is invented), and
  // only a place with a drawn outline and a row on it can hold one (see representatives.ts).
  const pinAnchors = useMemo(
    () => new Map<string, PinAnchor>(layer?.shapes.filter((s) => s.anchor && !s.featureId.startsWith("GD-")).map((s) => [s.featureId, s.anchor!]) ?? []),
    [layer],
  );
  // A selected sales territory shows its own places' pins; the state overview shows one ASM pin per territory.
  const territoryBlocks = useMemo(() => (selection?.kind === "territory" ? highlighted : null), [selection, highlighted]);
  const pinSet = useMemo(() => pinSetFor(context, territoryBlocks), [context, territoryBlocks]);
  const allPins = useMemo(() => pinsFor(model, pinAnchors, pinSet), [model, pinAnchors, pinSet]);
  const pins = pinsOn ? allPins : [];
  const navigatorPins: NavigatorPins | null = layer && allPins.length > 0 ? { kind: pinSet.mode === "territory" ? "territory" : "block", count: allPins.length } : null;
  const showUnit = useCallback((unitId: string) => selectAndReveal({ kind: "unit", id: unitId }), [selectAndReveal]);
  const showTerritory = useCallback((territoryId: string) => selectAndReveal({ kind: "territory", id: territoryId }), [selectAndReveal]);

  // Colour by people, exactly as the Globe does.
  const blockFill = useCallback((featureId: string) => placeFill(team.byPlace.get(featureId)?.band ?? null), [team]);
  const bandOf = useCallback((featureId: string) => team.byPlace.get(featureId)?.band.key ?? "none", [team]);

  const describe = useCallback(
    (featureId: string) => {
      const feature = model.featureById.get(featureId);
      if (!feature) return { title: featureId, detail: "", brief: "" };
      if (feature.kind === "district") {
        const d = team.byDistrict.get(featureId);
        const places = `${d?.places ?? 0} ${d?.places === 1 ? "place" : "places"}`;
        const people = `${formatCount(d?.people ?? 0)} people`;
        return { title: feature.name, detail: `District · ${places} · ${people}`, brief: `${places} · ${people}` };
      }
      const p = team.byPlace.get(featureId);
      const district = model.featureById.get(feature.districtId!)?.name ?? "";
      const people = p ? `${p.people} ${p.people === 1 ? "person" : "people"} · ${BAND_WORDS[p.band.key]}` : "Nobody listed";
      return { title: feature.name, detail: `${district} · ${people}`, brief: people };
    },
    [model, team],
  );

  const onPickDistrict = useCallback((districtId: string) => selectAndReveal({ kind: "feature", id: districtId }), [selectAndReveal]);
  const renderNavigator = (variant: "rail" | "panel") => (
    <DistrictNavigator model={model} team={team} focusedId={context.districtId} pins={navigatorPins} variant={variant} onPick={onPickDistrict} onHover={setNavHover} />
  );

  const onFeatureClick = useCallback((featureId: string) => perform(actionForFeatureClick(model, context, featureId)), [model, context, perform]);
  const onBackgroundClick = useCallback(() => perform(actionForBackgroundClick(context, selection !== null)), [context, selection, perform]);
  const onEscape = useCallback(() => perform(actionForEscape(context, selection !== null)), [context, selection, perform]);
  const onBack = useCallback(() => perform({ type: "select", selection: parentSelection(context), reveal: true }), [context, perform]);
  const onCrumb = useCallback((crumb: Crumb) => perform({ type: "select", selection: crumb.selection, reveal: true }), [perform]);
  const onSearchPick = useCallback(
    (hit: SearchHit) => perform({ type: "select", selection: hit.kind === "district" ? { kind: "feature", id: hit.id } : selectionForFeature(model, hit.id), reveal: true }),
    [model, perform],
  );

  const districtName = context.districtId ? (model.featureById.get(context.districtId)?.name ?? null) : null;
  const backLabel = context.level === "state" ? null : context.level === "block" ? districtName : STATE_NAME;

  // Outline coverage of the focused district: what is drawn, and what is a dotted gap (never "empty").
  const districtCoverage = useMemo(
    () => (context.districtId ? districtQuality(model, context.districtId, (id) => shapeIds.has(id)) : null),
    [context.districtId, model, shapeIds],
  );
  const districtTeam = context.districtId ? team.byDistrict.get(context.districtId) : undefined;

  // A selection with no drawn outline gets an explicit indicator on the map.
  const gapNotice = useMemo(() => {
    if (!layer) return null;
    const featureId = selection?.kind === "unit" ? model.links.get(selection.id)?.featureId : selection?.kind === "feature" ? selection.id : null;
    if (!featureId || shapeIds.has(featureId)) return null;
    const feature = model.featureById.get(featureId);
    return feature ? `${feature.name} has no outline on this map. ${feature.boundaryGap ?? ""} Its people are listed in the details.` : null;
  }, [layer, selection, model, shapeIds]);

  const announcement = useMemo(() => {
    const where = context.level === "state" ? STATE_NAME : crumbs.map((c) => c.label).join(", ");
    if (!selection) return `Nothing selected. Map at ${where}.`;
    if (selection.kind === "unit") return `Selected sheet row ${model.unitById.get(selection.id)?.blockLabel.trim()}. Map at ${where}.`;
    if (selection.kind === "feature") return `Selected ${model.featureById.get(selection.id)?.name}. Map at ${where}.`;
    return `Selected sales territory ${model.territoryById.get(selection.id)?.label}.`;
  }, [selection, model, context.level, crumbs]);

  const openDetails = () => {
    setDetailsOpen(true);
    requestAnimationFrame(() => document.getElementById(detailsId)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const s = team.summary;
  return (
    <div className="mt-3 space-y-4" data-testid="workspace">
      <p role="status" className="sr-only">
        {announcement}
      </p>

      <div className={cn("@container grid gap-4 lg:gap-5", detailsOpen ? "lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_22rem]" : "lg:grid-cols-[minmax(0,1fr)]")}>
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          <MapWorkspace
            title="Territory map"
            rail={
              <aside
                aria-label="District navigator"
                data-testid="district-rail"
                className={cn("hidden w-64 shrink-0 flex-col overflow-hidden rounded-2xl bg-surface ring-1 ring-line/70", detailsOpen ? RAIL_SHOWS_PANEL_OPEN : RAIL_SHOWS_PANEL_CLOSED)}
              >
                {renderNavigator("rail")}
              </aside>
            }
            toolbar={
              <MapToolbar
                crumbs={crumbs}
                context={context}
                backLabel={backLabel}
                onBack={onBack}
                onCrumb={onCrumb}
                searchIndex={searchIndex}
                districtName={districtName}
                onSearchPick={onSearchPick}
                detailsOpen={detailsOpen}
                onToggleDetails={() => setDetailsOpen((open) => !open)}
                detailsId={detailsId}
                pinCount={allPins.length}
                pinsOn={pinsOn}
                onTogglePins={() => setPinsOn((on) => !on)}
              />
            }
            status={
              layer ? (
                <>
                  {/* One line is always here, so the map is the same size whatever is selected: the hint at the state
                      level, the district's people and outlines inside a district. */}
                  {context.level === "state" ? (
                    mapTouched || selection !== null ? (
                      <p data-testid="map-summary">
                        <strong className="font-semibold text-ink">
                          {STATE_NAME}: {formatCount(s.people)} people in {formatCount(s.places)} places.
                        </strong>{" "}
                        {formatCount(s.byBand.low)} places have only 1–2 people (red): hire there first.
                      </p>
                    ) : (
                      <p data-testid="map-hint">Red means few people: hire there. Click a district to see its places, then a place to see who works there.</p>
                    )
                  ) : districtTeam && districtCoverage ? (
                    <p data-testid="map-district-coverage">
                      <strong className="font-semibold text-ink">
                        {districtName}: {districtTeam.places} {districtTeam.places === 1 ? "place" : "places"}
                        {districtTeam.average !== null ? `, ${districtTeam.average.toFixed(1)} people per place` : ""}.
                      </strong>{" "}
                      {formatCount(districtTeam.people)} different people work here.{" "}
                      {districtTeam.hireHere > 0 ? `${districtTeam.hireHere} ${districtTeam.hireHere === 1 ? "place has" : "places have"} only 1–2 people. ` : "No place here has only 1–2 people. "}
                      {districtCoverage.withoutOutline.length > 0
                        ? `${districtCoverage.withoutOutline.length} without an outline ${districtCoverage.withoutOutline.length === 1 ? "shows" : "show"} as a dotted gap.`
                        : ""}
                    </p>
                  ) : null}
                  {gapNotice ? (
                    <p role="status" data-testid="map-gap-notice" className="border-l-2 border-warn pl-2 text-ink">
                      {gapNotice}
                    </p>
                  ) : null}
                </>
              ) : undefined
            }
            kpis={<MapKpiStrip summary={s} drawnPlaces={model.summary.blocks.withBoundary} />}
            footer={
              <>
                {selection ? (
                  <button
                    type="button"
                    onClick={openDetails}
                    className="mb-1.5 inline-flex h-8 items-center rounded-lg bg-primary px-3 text-xs font-semibold text-white shadow-[0_6px_14px_-8px_rgb(37_99_235/0.9)] hover:bg-primary-hover lg:hidden"
                  >
                    Details ↓
                  </button>
                ) : null}
                <MapLegend
                  meta={layer?.meta ?? null}
                  pins={layer && pins.length > 0 ? { kind: pinSet.mode === "territory" ? "territory" : "block", count: pins.length } : null}
                  coverage={{
                    districtsDrawn: model.summary.districts.withBoundary,
                    districtsTotal: model.summary.districts.total,
                    blocksDrawn: model.summary.blocks.withBoundary,
                    blocksTotal: model.summary.blocks.total,
                  }}
                />
              </>
            }
          >
            <GeoMap
              load={load}
              model={model}
              context={context}
              blockFill={blockFill}
              bandOf={bandOf}
              highlighted={highlighted}
              focusId={focusId}
              selectionKey={selectionToHash(selection)}
              dimOthers={dimOthers}
              describe={describe}
              revealToken={revealToken}
              onFeatureClick={onFeatureClick}
              onBackgroundClick={onBackgroundClick}
              onEscape={onEscape}
              pins={pins}
              onInteract={onMapInteract}
              onShowUnit={showUnit}
              onShowTerritory={showTerritory}
              hoverFeatureId={navHover}
              keyPins={layer && pins.length > 0 ? { kind: pinSet.mode === "territory" ? "territory" : "block", count: pins.length } : null}
            />
            {layer ? (
              <p
                role="status"
                data-testid="map-provisional"
                className="pointer-events-none absolute left-3 top-3 z-10 rounded-full bg-white/95 px-2.5 py-1 text-[0.6875rem] font-semibold leading-4 text-warn-ink shadow-float ring-1 ring-warn-line"
              >
                Provisional boundaries
              </p>
            ) : null}
          </MapWorkspace>
        </div>

        <div id={detailsId} className={cn("min-w-0 scroll-mt-20 lg:sticky lg:top-7 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start", !detailsOpen && "hidden")}>
          <DetailsPanel model={model} team={team} selection={selection} shapeIds={shapeIds} layerReady={load.status === "ready"} onSelect={selectAndReveal} districtList={renderNavigator("panel")} />
        </div>

        <div className="min-w-0 lg:col-start-1 lg:row-start-2">
          <AreaList model={model} team={team} selection={selection} shapeIds={shapeIds} layerReady={load.status === "ready"} onSelect={selectAndReveal} />
        </div>
      </div>
    </div>
  );
}
