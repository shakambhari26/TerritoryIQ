"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { usePrefersReducedMotion } from "@/lib/use-reduced-motion";
import { GlobeRenderer, webglAvailable, type FeatureRef, type Pin, type PinPerson } from "../GlobeRenderer";
import { fetchBoundaryLayer, LayerRequestError } from "../layer-client";
import { fetchIndiaLayer } from "../india-layer-client";
import { INDIA_LAYER } from "../layer-identity";
import { mergeLayer, type MergeOutcome } from "../layer-merge";
import { arrivalWithoutOutlines, canReveal } from "../outline-gate";
import { bandFor, isManager, MANAGER_ROLES, NO_FILTER, ROLE_COLOUR, ROLE_NAME, staffPaint, WORK_ROLES, type StaffFilter } from "../staffing";
import { MapGuide } from "./MapGuide";
import { StaffFilterPanel } from "./StaffFilter";
import { TeamChat } from "./TeamChat";
import { TeamInsights } from "./TeamInsights";
import { TeamManager } from "./TeamManager";
import { DataSources, TeamUpdatePopup, useTeamUpdates } from "./TeamUpdates";
import { buildTargets, pickableRefs, type Target } from "../targets";
import type { GlobeManifest, Level, Phase } from "../types";
import { GlobeFallback } from "./GlobeFallback";
import { GlobeDetails, SearchBox } from "./GlobePanel";
import { useDistrictTeam } from "./TeamSection";
import { LensSwitch } from "../lenses/components/LensSwitch";
import { NetworkDetails } from "../lenses/components/NetworkDetails";
import { NetworkGuide } from "../lenses/components/NetworkGuide";
import { NetworkInsights } from "../lenses/components/NetworkInsights";
import { MonthFilter } from "../lenses/components/MonthFilter";
import { lookupForMonth, networkForMonth, validMonth, type MonthPick } from "../lenses/network-month";
import { countBand, countsByPlace, formatVolume, isTown, networkPaint, NO_NETWORK_FILTER, percent, withTowns, type NetworkFilter } from "../lenses/network-paint";
import type { Networks } from "../lenses/network-types";
import { CUSTOMER_LENS, isNetworkLensId, LENSES, lensById, NETWORK_LENSES, OTHER_TYPE_COLOUR, plural, type LensId } from "../lenses/registry";
import { useNetworkLookup } from "../lenses/use-network";
import { CustomerDetails } from "../lenses/components/CustomerDetails";
import { CustomerGuide } from "../lenses/components/CustomerGuide";
import { CustomerInsights } from "../lenses/components/CustomerInsights";
import { bandOf, customerPaint, DISTRICT_BANDS, NO_CUSTOMER_FILTER, type CustomerFilter } from "../lenses/customer-paint";
import type { CustomerManifest } from "../lenses/customer-types";
import { useCustomerLookup } from "../lenses/use-customers";

interface Selection {
  level: Level;
  districtId: string | null;
  blockId: string | null;
}

const ATTRIBUTION_EARTH = "Earth: NASA Earth Observatory, Blue Marble.";

const NONE: Selection = { level: "globe", districtId: null, blockId: null };

type Status = "loading" | "ready" | "error";

/** The outline file: fetched, integrity-checked by the server, and joined to the validated manifest. Independent of the textures. */
type LayerState = { status: "loading" } | { status: "ready"; outcome: Extract<MergeOutcome, { ok: true }> } | { status: "unavailable"; reason: string };

/** `lg`: where both panels float beside the globe at once. Below it they are drawers and open one at a time. */
const WIDE_QUERY = "(min-width: 64rem)";
const isWide = () => typeof window !== "undefined" && window.matchMedia(WIDE_QUERY).matches;

/** How much one press of a zoom button moves the camera. */
const ZOOM_STEP = 0.72;

function placeName(view: GlobeManifest, s: Selection): string {
  if (s.level === "state") return view.state.name;
  if (s.level === "block") return view.blocks.find((b) => b.id === s.blockId)?.name ?? "";
  if (s.level === "district") return view.districts.find((d) => d.id === s.districtId)?.name ?? "";
  return "the globe";
}

/** What the two levels of a map are called: West Bengal's districts and blocks, or India's states and districts. */
interface PlaceWords {
  area: string;
  unit: string;
}
const WB_WORDS: PlaceWords = { area: "district", unit: "block" };
const INDIA_WORDS: PlaceWords = { area: "state", unit: "district" };

/** Where the outline data is, always on screen, whatever the textures are doing; with the credits the data and the Earth owe. */
function OutlineDataStrip({ layer, onRetry, drawn, attribution, words }: { layer: LayerState; onRetry: () => void; drawn: { districts: number; blocks: number }; attribution: string; words: PlaceWords }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line bg-surface-muted px-4 py-2 text-xs text-ink-muted">
      <div className="flex min-w-0 flex-[2_1_20rem] flex-wrap items-center gap-x-3 gap-y-1" data-testid="globe-outlines-status" data-state={layer.status}>
        <span className="text-[0.6875rem] font-semibold uppercase tracking-wider text-ink">Outline data</span>
        {layer.status === "loading" ? (
          <p role="status" className="min-w-0 flex-1">
            Loading and validating. The globe works meanwhile; outlines appear once you have arrived somewhere and the data has passed validation.
          </p>
        ) : null}
        {layer.status === "ready" ? (
          <p role="status" className="min-w-0 flex-1">
            {drawn.districts} {words.area} and {drawn.blocks} {words.unit} outlines drawn.
          </p>
        ) : null}
        {layer.status === "unavailable" ? (
          <>
            <p role="alert" className="min-w-0 flex-1" data-testid="globe-outlines-error">
              {layer.reason} No outline is drawn. The globe and the places list still work.
            </p>
            <button
              type="button"
              onClick={onRetry}
              className="rounded-lg border border-primary/40 bg-primary-soft px-3 py-1 text-xs font-semibold text-primary-ink hover:border-primary"
              data-testid="globe-outlines-retry"
            >
              Try again
            </button>
          </>
        ) : null}
      </div>
      <p className="min-w-0 flex-[1_1_18rem] text-[0.6875rem] leading-4 lg:text-right">{attribution}</p>
    </div>
  );
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  );
}

const controlClass =
  "grid size-10 w-10 place-items-center text-ink hover:bg-primary-soft hover:text-primary-ink disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink";

/** A pill that opens a collapsed panel. `bar` is the mobile form: a full-width strip that names the place. */
function PanelToggle({ label, onClick, icon, className, controls }: { label: string; onClick: () => void; icon: ReactNode; className?: string; controls: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={false}
      aria-controls={controls}
      className={cn("pointer-events-auto inline-flex h-10 items-center gap-2 rounded-full bg-white px-3.5 text-sm font-semibold text-ink shadow-float ring-1 ring-line hover:bg-primary-soft hover:text-primary-ink", className)}
    >
      {icon}
      {label}
    </button>
  );
}

function CollapseButton({ label, onClick, className }: { label: string; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn("pointer-events-auto grid size-8 shrink-0 place-items-center rounded-lg text-ink-muted hover:bg-surface-muted hover:text-ink", className)}
    >
      <Icon>
        <path d="m5.5 5.5 9 9m0-9-9 9" />
      </Icon>
    </button>
  );
}

/** The customer lens's own map of India and its counts. Null when either has not been built (the lens is not offered). */
interface IndiaWorld {
  manifest: GlobeManifest;
  layer: LayerState;
  onRetryLayer: () => void;
  customers: CustomerManifest;
}

interface StageProps {
  manifest: GlobeManifest;
  layer: LayerState;
  onRetryLayer: () => void;
  aiEnabled: boolean;
  /** Each West Bengal network lens's counts (dealers, retailers); a lens that has not been built is null and not offered. */
  networks: Networks;
  india: IndiaWorld | null;
  /** Asks for the India outline file; it is fetched only once the customer lens is first opened. */
  onWantIndia: () => void;
  initialLens: LensId;
}

/** The lens to start in: the one asked for, when it was built; otherwise the sales team. */
function startLens(initial: LensId, networks: Networks, india: IndiaWorld | null): LensId {
  if (isNetworkLensId(initial) && networks[initial]) return initial;
  if (initial === "customers" && india) return "customers";
  return "sales";
}

function GlobeStage({ manifest, layer: wbLayer, onRetryLayer: wbRetry, aiEnabled, networks, india, onWantIndia, initialLens }: StageProps) {
  const reducedMotion = usePrefersReducedMotion();
  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<GlobeRenderer | null>(null);
  const reducedRef = useRef(reducedMotion);
  // This component only renders in the browser, and only when WebGL was found (see GlobeExperience).
  const [status, setStatus] = useState<Status>("loading");
  const [progress, setProgress] = useState(0);
  const [errorText, setErrorText] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<Phase>("idle");
  const [selection, setSelection] = useState<Selection>(NONE);
  const [revealed, setRevealed] = useState<{ districts: boolean; blocksFor: string | null }>({ districts: false, blocksFor: null });
  const [hover, setHover] = useState<FeatureRef | null>(null);
  const [focus, setFocus] = useState<FeatureRef | null>(null);
  const [announcement, setAnnouncement] = useState("");
  // Both panels start open where there is room beside the globe, and closed where they would cover it.
  // The left side is only a search box now; it is always shown.
  const [placesOpen, setPlacesOpen] = useState(true);
  const [insightsOpen, setInsightsOpen] = useState(isWide);
  const placesToggleRef = useRef<HTMLDivElement>(null);
  const insightsToggleRef = useRef<HTMLDivElement>(null);
  const returnFocusTo = useRef<"places" | "insights" | null>(null);
  const focusInto = useRef<"places" | "insights" | null>(null);
  const placesPanelRef = useRef<HTMLDivElement>(null);
  const insightsPanelRef = useRef<HTMLElement>(null);
  const selectionRef = useRef<Selection>(NONE);
  // True from the arrival of a flight to a place until the next flight or reset begins.
  const arrivedRef = useRef(false);
  // The renderer outlives renders, so it calls the latest handlers through refs.
  const pickHandler = useRef<(ref: FeatureRef) => void>(() => {});
  const revealRef = useRef<() => void>(() => {});
  const arrivalRef = useRef<(kind: "home" | "select") => void>(() => {});

  // ------------------------------------------------------------ lenses --
  // The sales, dealer and retailer lenses share the map of West Bengal; a network lens (dealers, retailers) adds its towns (no outline, never
  // drawn) so they can be searched and selected. The customer lens has its own map of India (states, then districts), so
  // switching to or from it changes the map itself: the "world". Navigation, search and names read `lensView`.
  const [lens, setLens] = useState<LensId>(() => startLens(initialLens, networks, india));
  // The network lens on show (dealers or retailers), or null in the sales and customer lenses.
  const network = isNetworkLensId(lens) ? (networks[lens] ?? null) : null;
  const custLens = lens === "customers" && india ? CUSTOMER_LENS : null;
  const customers = custLens ? india!.customers : null;
  const layer = custLens ? india!.layer : wbLayer;
  const onRetryLayer = custLens ? india!.onRetryLayer : wbRetry;
  const words = custLens ? INDIA_WORDS : WB_WORDS;
  const netLens = network ? (NETWORK_LENSES.find((l) => l.id === lens) ?? null) : null;

  // What the page lists and describes: the validated manifest, or, once the outlines have joined it, the joined
  // overlay (which also drops any outline the join refused). Both carry the same validated summaries.
  const outlinesOverlay = layer.status === "ready" ? layer.outcome.overlay : null;
  const view: GlobeManifest = outlinesOverlay ?? (custLens ? india!.manifest : manifest);
  useEffect(() => {
    if (custLens) onWantIndia();
  }, [custLens, onWantIndia]);
  const lensView = useMemo(() => (netLens ? withTowns(view, network) : view), [netLens, view, network]);
  const viewRef = useRef(lensView);
  const layerStatusRef = useRef(layer.status);
  const wordsRef = useRef(words);
  // Set when the lens switches to the other map: once that map is the view, the camera flies to its whole area.
  const pendingWorldFly = useRef(false);

  const targets = useMemo(() => buildTargets(lensView), [lensView]);
  const districtsById = useMemo(() => new Map(lensView.districts.map((d) => [d.id, d])), [lensView.districts]);
  const blocksById = useMemo(() => new Map(lensView.blocks.map((b) => [b.id, b])), [lensView.blocks]);
  const district = selection.districtId ? (districtsById.get(selection.districtId) ?? null) : null;
  const block = selection.blockId ? (blocksById.get(selection.blockId) ?? null) : null;

  const commit = useCallback((next: Selection) => {
    selectionRef.current = next;
    setSelection(next);
  }, []);

  const nameOf = useCallback((s: Selection) => placeName(lensView, s), [lensView]);

  // ---------------------------------------------------------- staffing --
  // Every outline is coloured by the lens's measure: people working there (staffing.ts), or dealers (network-paint.ts).
  const [staffFilter, setStaffFilter] = useState<StaffFilter>(NO_FILTER);
  const [networkFilter, setNetworkFilter] = useState<NetworkFilter>(NO_NETWORK_FILTER);
  const [customerFilter, setCustomerFilter] = useState<CustomerFilter>(NO_CUSTOMER_FILTER);
  const paint = useMemo(
    () => (customers ? customerPaint(customers, customerFilter) : netLens && network ? networkPaint(view, network, networkFilter) : staffPaint(view, staffFilter)),
    [customers, customerFilter, netLens, network, view, networkFilter, staffFilter],
  );
  useEffect(() => {
    rendererRef.current?.setPaint(paint);
  }, [paint, status]);
  const placeCounts = useMemo(() => (network ? countsByPlace(network) : new Map<string, { count: number; volume: number | null }>()), [network]);

  // The open district's team (sales lens) or dealers (dealer lens): for the panel and for the pins on the map.
  const teamDistrictId = selection.level === "district" || selection.level === "block" ? selection.districtId : null;
  const teamBlocks = useMemo(() => (teamDistrictId ? view.blocks.filter((b) => b.districtId === teamDistrictId) : []), [view.blocks, teamDistrictId]);
  const districtTeam = useDistrictTeam(netLens || custLens ? null : teamDistrictId, teamBlocks, view.meta.teamVersion ?? 0);
  const districtLookup = useNetworkLookup(lens, network, netLens ? teamDistrictId : null, view.state.id);
  const stateLookup = useNetworkLookup(lens, network, netLens ? view.state.id : null, view.state.id);
  // The customer lens: the open state's customers (names, for the panel and the pins), and the India-wide NB notes.
  const customerStateLookup = useCustomerLookup(customers, custLens ? teamDistrictId : null);
  const customerIndiaLookup = useCustomerLookup(customers, custLens ? view.state.id : null);
  const nbRef = useRef<HTMLDivElement>(null);
  // The month filter: every sales figure of the lens (panel, pins, insights) for one month, or for the whole period.
  const [monthPick, setMonthPick] = useState<MonthPick>(null);
  const month = validMonth(network, monthPick);
  const shownNetwork = useMemo(() => (network ? networkForMonth(network, month) : null), [network, month]);
  const districtNetwork = useMemo(() => lookupForMonth(districtLookup, month), [districtLookup, month]);
  const stateNetwork = useMemo(() => lookupForMonth(stateLookup, month), [stateLookup, month]);
  // Team updates follow the West Bengal team, whichever map is on screen.
  const updates = useTeamUpdates(manifest.meta.teamVersion ?? 0);

  // The pop-up card: the people of the block under the pointer, or else of the selected block. Names come from the open
  // district's team, so a card shows only once a district is open; nothing is shown on the map otherwise.
  // A selected block gets one map pin per person, spread inside its outline; another block under the pointer gets a card.
  const selectedBlockId = selection.level === "block" ? selection.blockId : null;
  const hoverBlockId = hover?.kind === "block" && hover.id !== selectedBlockId ? hover.id : null;
  const pins = useMemo((): Pin[] => {
    /**
     * One pin per item. `within` has the renderer stand each pin inside the block's own outline (a ring around the label
     * point would land in a neighbouring block wherever the outline curves in); the label point is only a placeholder.
     */
    const ring = (block: GlobeManifest["blocks"][number], items: PinPerson[], icon: Pin["icon"]): Pin[] => {
      if (!block.geometry?.anchor) return [];
      const [lng, lat] = block.geometry.anchor;
      return items.map((item, i) => ({ kind: "person", icon, delay: i * 120, within: block.id, key: `${block.id}:${i}`, lng, lat, title: item.name, count: 1, colour: item.colour, people: [item] }));
    };
    if (custLens && customers) {
      // One shop pin per customer (every row, repeats included), spread inside its district: a district, not an address.
      if (customerStateLookup.state !== "ready" || customerStateLookup.data.scope !== "state") return [];
      const data = customerStateLookup.data;
      const itemsOf = (placeId: string): PinPerson[] =>
        [...(data.places.find((p) => p.placeId === placeId)?.customers ?? [])]
          .sort((a, b) => b.type.localeCompare(a.type) || a.firm.localeCompare(b.firm))
          .map((c) => ({ name: c.firm, role: [c.type, c.sheetBlock].filter(Boolean).join(" · "), colour: custLens.typeColours[c.type] ?? OTHER_TYPE_COLOUR }));
      const out: Pin[] = [];
      const selected = selectedBlockId ? view.blocks.find((x) => x.id === selectedBlockId) : undefined;
      if (selected) out.push(...ring(selected, itemsOf(selected.id), "shop"));
      const hovered = hoverBlockId ? view.blocks.find((x) => x.id === hoverBlockId) : undefined;
      if (hovered?.geometry?.anchor) {
        const count = customers.places.find((p) => p.id === hovered.id)?.count ?? 0;
        out.push({ kind: "card", key: hovered.id, lng: hovered.geometry.anchor[0], lat: hovered.geometry.anchor[1], title: `${hovered.name} · ${plural(count, custLens.noun)}`, count, colour: bandOf(DISTRICT_BANDS, count).colour, people: itemsOf(hovered.id) });
      }
      return out;
    }
    if (netLens && network) {
      if (districtNetwork.state !== "ready" || districtNetwork.data.scope !== "district") return [];
      const data = districtNetwork.data;
      const period = shownNetwork?.meta.period ?? network.meta.period;
      const itemsOf = (blockId: string): PinPerson[] =>
        [...(data.places.find((p) => p.placeId === blockId)?.entities ?? [])]
          .sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0))
          .map((e) => ({ name: e.name, role: [e.volume !== null ? `${period ?? "Sales"} ${formatVolume(e.volume)}` : "", e.employee?.name ?? "", e.parent ? `${netLens.parentLabel ?? "From"}: ${e.parent}` : ""].filter(Boolean).join(" · "), colour: netLens.pinColour }));
      const out: Pin[] = [];
      const selected = selectedBlockId ? lensView.blocks.find((x) => x.id === selectedBlockId) : undefined;
      if (selected) out.push(...ring(selected, itemsOf(selected.id), "shop"));
      const hovered = hoverBlockId ? lensView.blocks.find((x) => x.id === hoverBlockId) : undefined;
      if (hovered?.geometry?.anchor) {
        const count = placeCounts.get(hovered.id)?.count ?? 0;
        out.push({ kind: "card", key: hovered.id, lng: hovered.geometry.anchor[0], lat: hovered.geometry.anchor[1], title: `${hovered.name} · ${count ? plural(count, netLens.noun) : `no ${netLens.noun.one}`}`, count, colour: countBand(count).colour, people: itemsOf(hovered.id) });
      }
      return out;
    }
    if (districtTeam.state !== "ready") return [];
    const rowsOf = (blockId: string) => districtTeam.data.blocks.find((x) => x.blockId === blockId)?.rows ?? [];
    // Managers first (each in their title's colour), then the working team, as the panel lists them. Pins drawn first
    // claim name-card space first, so managers' names show even in a crowded block. Managers are not in the people count.
    const PIN_ORDER = [...MANAGER_ROLES, ...WORK_ROLES];
    const peopleOf = (blockId: string) => {
      const rows = rowsOf(blockId);
      const seen = new Set<string>();
      return PIN_ORDER.flatMap((role) => rows.flatMap((r) => r.people.filter((p) => p.role === role && p.name && !seen.has(p.name.toLowerCase()) && seen.add(p.name.toLowerCase())))).map((p) => ({
        name: p.name!,
        role: ROLE_NAME[p.role] ?? p.role,
        colour: ROLE_COLOUR[p.role] ?? "#64748b",
      }));
    };
    const out: Pin[] = [];
    const selected = selectedBlockId ? view.blocks.find((x) => x.id === selectedBlockId) : undefined;
    if (selected) out.push(...ring(selected, peopleOf(selected.id), "person"));
    const hovered = hoverBlockId ? view.blocks.find((x) => x.id === hoverBlockId) : undefined;
    if (hovered?.geometry?.anchor) {
      const managers = new Set(rowsOf(hovered.id).flatMap((r) => r.people.filter((p) => p.name && !p.vacant && isManager(p.role)).map((p) => p.name!.toLowerCase()))).size;
      const title = `${hovered.name} · ${hovered.staff} ${hovered.staff === 1 ? "person" : "people"}${managers ? ` + ${managers} ${managers === 1 ? "manager" : "managers"}` : ""}`;
      out.push({ kind: "card", key: hovered.id, lng: hovered.geometry.anchor[0], lat: hovered.geometry.anchor[1], title, count: hovered.staff, colour: bandFor(hovered.staff).colour, people: peopleOf(hovered.id) });
    }
    return out;
  }, [selectedBlockId, hoverBlockId, view.blocks, lensView.blocks, districtTeam, districtNetwork, netLens, network, shownNetwork, placeCounts, custLens, customers, customerStateLookup]);
  useEffect(() => {
    rendererRef.current?.setPins(pins);
  }, [pins, status]);

  // ---------------------------------------------------------- renderer --
  useEffect(() => {
    reducedRef.current = reducedMotion;
    rendererRef.current?.setReducedMotion(reducedMotion);
  }, [reducedMotion]);

  useEffect(() => {
    viewRef.current = lensView;
    layerStatusRef.current = layer.status;
    wordsRef.current = words;
    // Reveals what the current selection calls for, but only when the flight has arrived AND the renderer holds
    // validated outlines (outline-gate.ts). Called when a flight arrives and when the outlines become ready:
    // whichever finishes last triggers it.
    revealRef.current = () => {
      const renderer = rendererRef.current;
      if (!renderer) return;
      const current = selectionRef.current;
      if (!canReveal({ hasOutlines: renderer.hasOutlines, arrived: arrivedRef.current, level: current.level })) return;
      const v = viewRef.current;
      renderer.showDistricts(true);
      if (current.level === "state") {
        renderer.showBlocks(null);
        renderer.setLabels("districts");
        setRevealed({ districts: true, blocksFor: null });
        setAnnouncement(`Arrived at ${v.state.name}. ${v.meta.counts.districtsDrawn} ${wordsRef.current.area} outlines shown.`);
      } else if (current.districtId) {
        renderer.showBlocks(current.districtId);
        renderer.setLabels("blocks");
        setRevealed({ districts: true, blocksFor: current.districtId });
        const d = v.districts.find((x) => x.id === current.districtId);
        setAnnouncement(
          current.level === "block"
            ? `Arrived at ${v.blocks.find((b) => b.id === current.blockId)?.name ?? `the ${wordsRef.current.unit}`}. Details are in the panel.`
            : `Arrived at ${d?.name ?? `the ${wordsRef.current.area}`}. ${d?.drawnBlockCount ?? 0} ${wordsRef.current.unit} outlines shown.`,
        );
      }
    };
    arrivalRef.current = (kind) => {
      const renderer = rendererRef.current;
      if (!renderer) return;
      if (kind === "home") {
        arrivedRef.current = false;
        setAnnouncement("Back at the rotating globe. Choose another place.");
        return;
      }
      const current = selectionRef.current;
      if (current.level === "globe") return;
      arrivedRef.current = true;
      if (!renderer.hasOutlines) setAnnouncement(arrivalWithoutOutlines(placeName(viewRef.current, current), layerStatusRef.current));
      revealRef.current();
    };
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    let renderer: GlobeRenderer | null = null;
    // Textures only: the globe starts, turns and flies without the outline data.
    GlobeRenderer.create(
      host,
      {
        onPhase: (next) => setPhase(next),
        onArrive: (kind) => arrivalRef.current(kind),
        onHover: (ref) => setHover(ref),
        onPick: (ref) => {
          if (ref) pickHandler.current(ref);
        },
        onContextLost: () => {
          setErrorText("The graphics context was lost. This can happen when the device is under memory pressure.");
          setStatus("error");
        },
      },
      { reducedMotion: reducedRef.current },
      (fraction) => setProgress(fraction),
    )
      .then((created) => {
        if (cancelled) {
          created.dispose();
          return;
        }
        renderer = created;
        rendererRef.current = created;
        const wb = viewRef.current.state.centre;
        if (wb) created.setMarker({ ref: { kind: "state", id: viewRef.current.state.id }, lng: wb[0], lat: wb[1], name: viewRef.current.state.name });
        created.setMarkerEnabled(true);
        setStatus("ready");
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setErrorText(error instanceof Error ? error.message : "The globe could not start.");
        setStatus("error");
      });
    return () => {
      cancelled = true;
      renderer?.dispose();
      rendererRef.current = null;
      // Next keeps a page you navigate away from (hidden) and runs this cleanup; when you come back the effect
      // builds a fresh globe, so the state that described the old one is cleared with it.
      setStatus("loading");
      setProgress(0);
      setPhase("idle");
      setRevealed({ districts: false, blocksFor: null });
      setHover(null);
      setFocus(null);
      arrivedRef.current = false;
      selectionRef.current = NONE;
      setSelection(NONE);
    };
    // The renderer is created once per attempt; it reads live state through refs.
  }, [attempt]);

  // Hand the validated outlines to the renderer when both exist, whichever came first, and reveal them if the
  // camera has already arrived. Nothing is drawn by handing them over.
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer || status !== "ready") return;
    renderer.setOverlay(outlinesOverlay);
    revealRef.current();
  }, [outlinesOverlay, status]);

  // The marker on the whole globe stands on the map in view: West Bengal, or India in the customer lens.
  const worldId = view.state.id;
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer || status !== "ready") return;
    const s = viewRef.current.state;
    renderer.setMarker(s.centre ? { ref: { kind: "state", id: s.id }, lng: s.centre[0], lat: s.centre[1], name: s.name } : null);
  }, [worldId, status]);

  // Mirror the React hover / focus into the renderer's outlines.
  useEffect(() => {
    rendererRef.current?.setFocus(focus);
  }, [focus, status]);

  // A collapsed panel takes the keyboard focus back to the button that reopens it, and a panel the visitor opens takes it in.
  useEffect(() => {
    const back = returnFocusTo.current;
    if (back && !(back === "places" ? placesOpen : insightsOpen)) {
      returnFocusTo.current = null;
      (back === "places" ? placesToggleRef : insightsToggleRef).current?.querySelector("button")?.focus();
    }
    const into = focusInto.current;
    if (into && (into === "places" ? placesOpen : insightsOpen)) {
      focusInto.current = null;
      (into === "places" ? placesPanelRef : insightsPanelRef).current?.querySelector<HTMLElement>("button")?.focus();
    }
  }, [placesOpen, insightsOpen]);

  // ----------------------------------------------------------- actions --
  const selectedRef: FeatureRef | null = selection.blockId ? { kind: "block", id: selection.blockId } : selection.level === "district" && selection.districtId ? { kind: "district", id: selection.districtId } : null;
  const selectedKey = selectedRef ? `${selectedRef.kind}:${selectedRef.id}` : "";
  useEffect(() => {
    rendererRef.current?.setSelected(selectedRef);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey, status]);

  const goTo = useCallback(
    (next: Selection) => {
      const renderer = rendererRef.current;
      if (!renderer) return;
      const previous = selectionRef.current;
      commit(next);
      setFocus(null);
      arrivedRef.current = false;
      const wantsBlocksFor = next.level === "district" || next.level === "block" ? next.districtId : null;
      // Anything about to be left behind fades out now; the new level is revealed on arrival.
      if (previous.districtId !== wantsBlocksFor || next.level === "state") {
        renderer.showBlocks(null);
        setRevealed((r) => ({ ...r, blocksFor: null }));
      }
      renderer.setLabels("none");
      renderer.setMarkerEnabled(false);

      let box = view.state.bbox;
      let fill = 0.62;
      if (next.level === "district" && next.districtId) {
        box = districtsById.get(next.districtId)?.geometry?.bbox ?? box;
        fill = 0.68;
      } else if (next.level === "block" && next.blockId) {
        const target = blocksById.get(next.blockId);
        const own = target?.geometry?.bbox;
        box = own ?? (next.districtId ? districtsById.get(next.districtId)?.geometry?.bbox : null) ?? box;
        fill = own ? 0.8 : 0.68;
        // A block with no outline: look at its district and say so; nothing is drawn for it.
        if (!own) commit({ ...next, level: "block" });
      }
      if (!box) return;
      setAnnouncement(`Travelling to ${nameOf(next)}.`);
      renderer.flyTo(renderer.poseForBox(box, fill));
    },
    [blocksById, commit, districtsById, nameOf, view.state.bbox],
  );

  // After a lens switch to the other map: once it is the view, fly to its whole area (West Bengal, or India).
  useEffect(() => {
    if (!pendingWorldFly.current || status !== "ready") return;
    pendingWorldFly.current = false;
    goTo({ level: "state", districtId: null, blockId: null });
  }, [worldId, status, goTo]);

  const selectTarget = useCallback(
    (target: Target) => {
      // Where the list is a drawer over the globe, it steps aside so the flight can be seen.
      if (!isWide()) setPlacesOpen(false);
      if (target.kind === "state") goTo({ level: "state", districtId: null, blockId: null });
      else if (target.kind === "district") goTo({ level: "district", districtId: target.id, blockId: null });
      else goTo({ level: "block", districtId: blocksById.get(target.id)?.districtId ?? null, blockId: target.id });
    },
    [blocksById, goTo],
  );

  const pickRef = useCallback(
    (ref: FeatureRef) => {
      if (ref.kind === "state") goTo({ level: "state", districtId: null, blockId: null });
      else if (ref.kind === "district") goTo({ level: "district", districtId: ref.id, blockId: null });
      else goTo({ level: "block", districtId: blocksById.get(ref.id)?.districtId ?? null, blockId: ref.id });
    },
    [blocksById, goTo],
  );

  useEffect(() => {
    pickHandler.current = pickRef;
  }, [pickRef]);

  const reset = useCallback(() => {
    const renderer = rendererRef.current;
    commit(NONE);
    arrivedRef.current = false;
    setFocus(null);
    setHover(null);
    setRevealed({ districts: false, blocksFor: null });
    if (!renderer) return;
    renderer.showBlocks(null);
    renderer.showDistricts(false);
    renderer.setLabels("none");
    renderer.setMarkerEnabled(true);
    renderer.setSelected(null);
    renderer.flyHome();
    setAnnouncement("Returning to the rotating globe.");
  }, [commit]);

  const back = useCallback(() => {
    const current = selectionRef.current;
    if (current.level === "block" && current.districtId) goTo({ level: "district", districtId: current.districtId, blockId: null });
    else if (current.level === "district") goTo({ level: "state", districtId: null, blockId: null });
    else reset();
  }, [goTo, reset]);

  const zoom = useCallback((factor: number) => {
    rendererRef.current?.zoomBy(factor);
    setAnnouncement(factor < 1 ? "Zooming in." : "Zooming out.");
  }, []);

  // Back to the framing the current place was flown to; on the whole globe, back to the rotating view.
  const recentre = useCallback(() => {
    const current = selectionRef.current;
    if (current.level === "globe") {
      rendererRef.current?.flyHome();
      setAnnouncement("Recentring the globe.");
    } else goTo(current);
  }, [goTo]);

  const openInsights = useCallback(() => {
    focusInto.current = "insights";
    setInsightsOpen(true);
    if (!isWide()) setPlacesOpen(false);
  }, []);
  const closeInsights = useCallback(() => {
    returnFocusTo.current = "insights";
    setInsightsOpen(false);
  }, []);

  // The marker returns with the whole-globe view.
  const flying = phase === "flying";

  /**
   * Switch lens: between the sales team and the dealers the camera and the selection stay (a block is the same block in
   * both); only the colours, pins and panels change. A town exists only in its network lens, so leaving that lens from a
   * town goes to its district. The customer lens has its own map of India, so switching to or from it starts again on
   * the other map's whole area. The choice is kept in the address (`?lens=dealers`) so a link opens the same view.
   */
  const switchLens = useCallback(
    (next: LensId) => {
      const available = next === "sales" || (isNetworkLensId(next) && !!networks[next]) || (next === "customers" && india !== null);
      if (next === lens || !available) return;
      const crossing = (next === "customers") !== (lens === "customers");
      setLens(next);
      setHover(null);
      try {
        const url = new URL(window.location.href);
        if (next === "sales") url.searchParams.delete("lens");
        else url.searchParams.set("lens", next);
        window.history.replaceState(null, "", url);
      } catch {
        /* the address is a convenience only */
      }
      if (crossing) {
        // The places of one map mean nothing on the other: clear the selection, then fly once the new map is in view.
        pendingWorldFly.current = true;
        commit(NONE);
        arrivedRef.current = false;
        setFocus(null);
        setRevealed({ districts: false, blocksFor: null });
        const renderer = rendererRef.current;
        renderer?.showBlocks(null);
        renderer?.setLabels("none");
        renderer?.setSelected(null);
        setAnnouncement(`Showing ${((l) => (l.kind === "team" ? "the sales team" : l.noun.many))(lensById(next))} on the map of ${next === "customers" ? "India" : manifest.state.name}.`);
        return;
      }
      const current = selectionRef.current;
      // A town belongs to one network lens only (dealer and retailer towns differ): go to its district.
      if (current.blockId && isTown(current.blockId)) goTo({ level: "district", districtId: current.districtId, blockId: null });
      setAnnouncement(`Showing ${((l) => (l.kind === "team" ? "the sales team" : l.noun.many))(lensById(next))} on the map.`);
    },
    [commit, goTo, india, lens, manifest.state.name, networks],
  );
  const showNotes = useCallback(() => {
    nbRef.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
    nbRef.current?.focus({ preventScroll: true });
  }, [reducedMotion]);

  // ---------------------------------------------------------- keyboard --
  const pickables = useMemo(() => pickableRefs(lensView, revealed), [lensView, revealed]);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (status !== "ready") return;
      if (event.key === "Escape") {
        if (selectionRef.current.level !== "globe") {
          event.preventDefault();
          back();
        }
        return;
      }
      if (flying) return;
      const level = selectionRef.current.level;
      if (level === "globe" && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        goTo({ level: "state", districtId: null, blockId: null });
        return;
      }
      if (pickables.length === 0) return;
      const index = focus ? pickables.findIndex((p) => p.kind === focus.kind && p.id === focus.id) : -1;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        event.preventDefault();
        const next = pickables[(index + 1) % pickables.length];
        setFocus({ kind: next.kind, id: next.id });
        setAnnouncement(next.name);
      } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        event.preventDefault();
        const next = pickables[(index <= 0 ? pickables.length : index) - 1];
        setFocus({ kind: next.kind, id: next.id });
        setAnnouncement(next.name);
      } else if ((event.key === "Enter" || event.key === " ") && focus) {
        event.preventDefault();
        pickRef(focus);
      }
    },
    [back, flying, focus, goTo, pickRef, pickables, status],
  );

  // Escape closes a panel that is a drawer over the globe; where the panels float beside it, Escape keeps its other uses.
  const panelEscape = useCallback((event: KeyboardEvent<HTMLElement>, close: () => void) => {
    if (event.key === "Escape" && !isWide() && !(event.target instanceof HTMLInputElement && event.target.value !== "")) {
      event.preventDefault();
      close();
    }
  }, []);

  // ------------------------------------------------------------- views --
  const level = selection.level;
  const stageLabel =
    level === "globe"
      ? `Rotating globe. Press Enter to fly to ${view.state.name}.`
      : `Globe view of ${nameOf(selection)}. Arrow keys move between outlines, Enter selects, Escape goes back.`;
  const statusText =
    phase === "flying"
      ? `Travelling to ${nameOf(selection)}`
      : level === "globe"
        ? phase === "arrived"
          ? "Held (use Recentre to turn again)"
          : reducedMotion
            ? "Still (reduced motion)"
            : "Rotating"
        : `Arrived: ${nameOf(selection)}`;
  const describe = (ref: FeatureRef | null): string | null => {
    if (!ref) return null;
    if (custLens && customers && ref.kind !== "state") {
      // On the map of India a "district" outline is a state and a "block" outline is a district.
      if (ref.kind === "district") {
        const s = districtsById.get(ref.id);
        const c = customers.states.find((x) => x.id === ref.id);
        return s && c ? `${s.name} · ${plural(c.count, custLens.noun)} in ${plural(c.districts, { one: "district", many: "districts" })}` : null;
      }
      const d = blocksById.get(ref.id);
      const c = customers.places.find((x) => x.id === ref.id);
      return d ? `${d.name} · ${plural(c?.count ?? 0, custLens.noun)}` : null;
    }
    if (netLens && network && ref.kind !== "state") {
      if (ref.kind === "district") {
        const d = districtsById.get(ref.id);
        const nd = network.districts.find((x) => x.id === ref.id);
        return d && nd ? `${d.name} · ${plural(nd.count, netLens.noun)} · ${percent(nd.covered, nd.places)} of blocks covered` : null;
      }
      const b = blocksById.get(ref.id);
      const count = placeCounts.get(ref.id)?.count ?? 0;
      return b ? `${b.name} · ${count ? plural(count, netLens.noun) : `no ${netLens.noun.one}`}` : null;
    }
    if (ref.kind === "district") {
      const d = districtsById.get(ref.id);
      return d ? (d.blockCount ? `${d.name} · ${d.staff} people in ${d.blockCount} blocks` : `${d.name} · not in the sheet`) : null;
    }
    if (ref.kind === "block") {
      const b = blocksById.get(ref.id);
      return b ? `${b.name} · ${b.staff} ${b.staff === 1 ? "person" : "people"}` : null;
    }
    return view.state.name;
  };
  const hoverName = describe(hover);
  const focusName = describe(focus);
  const placeLabel = level === "globe" ? "Earth" : nameOf(selection);

  const insightsIcon = (
    <Icon>
      <path d="M4 16V9m6 7V4m6 12v-5" />
    </Icon>
  );

  const lensInfo = lensById(lens);
  const shownLens = custLens ?? netLens;
  const panelLabel = shownLens ? shownLens.label : "Sales team";
  const offered = LENSES.filter((l) => l.id === "sales" || (isNetworkLensId(l.id) && networks[l.id]) || (l.id === "customers" && india));

  return (
    <>
      {offered.length > 1 ? (
        <LensSwitch
          lenses={offered}
          active={lens}
          onChange={switchLens}
          badges={{
            sales: plural(manifest.meta.sheet?.staff ?? 0, { one: "person", many: "people" }),
            ...Object.fromEntries(
              NETWORK_LENSES.flatMap((l) => (networks[l.id] ? [[l.id, networks[l.id]!.meta.counts.total.toLocaleString("en-IN")]] : [])),
            ),
            ...(india ? { customers: india.customers.meta.counts.total.toLocaleString("en-IN") } : {}),
          }}
        />
      ) : null}
      <div
        className="overflow-clip rounded-card bg-surface shadow-card"
        data-testid="globe-prototype"
        data-lens={lensInfo.id}
        data-status={status}
        data-outlines={layer.status}
        data-level={level}
        data-phase={phase}
        data-revealed-districts={revealed.districts ? "true" : "false"}
        data-revealed-blocks={revealed.blocksFor ?? ""}
        data-selected={selection.blockId ?? selection.districtId ?? ""}
        data-places={placesOpen ? "open" : "closed"}
        data-insights={insightsOpen ? "open" : "closed"}
      >
        {/* The stage: the globe fills all of it, and everything else floats over it. */}
        <div className="relative h-[clamp(26rem,calc(100dvh-17.5rem),44rem)] md:h-[clamp(30rem,calc(100dvh-15rem),44rem)] bg-[radial-gradient(ellipse_at_50%_46%,#f7fbff_0%,#e3eefa_55%,#d0e1f4_100%)] lg:h-[clamp(32rem,calc(100dvh-13.5rem),46rem)]" data-testid="globe-stage">
          <div
            ref={stageRef}
            tabIndex={0}
            role="group"
            aria-roledescription="interactive globe"
            aria-label={stageLabel}
            aria-describedby="globe-help"
            onKeyDown={onKeyDown}
            className="absolute inset-0 outline-offset-[-3px]"
          >
            <div ref={hostRef} className="absolute inset-0" data-testid="globe-canvas-host" />
          </div>
          <p id="globe-help" className="sr-only">
            Use the search box, or press Enter to fly to {view.state.name}. When outlines are shown, the arrow keys move between them, Enter selects one, and Escape goes back one step.
          </p>
          <div className="sr-only" role="status" aria-live="polite" data-testid="globe-announcement">
            {announcement}
          </div>

          {status === "ready" ? (
            <>
              {/* Status and navigation, between the two panels. On a phone: the status on the first row, beside the two panel buttons, and the rest on a second. */}
              <div
                className={cn(
                  "pointer-events-none absolute left-3 right-3 top-3 z-10 flex flex-wrap items-start justify-center gap-2 md:left-[6.5rem] md:right-[6.5rem]",
                  "md:left-[18.5rem]",
                  insightsOpen ? "lg:right-[21rem]" : "lg:right-[6.5rem]",
                )}
              >
                <div className="flex min-h-10 w-full items-center justify-center px-[6.25rem] md:min-h-0 md:w-auto md:px-0">
                  <span className="max-w-full truncate rounded-full bg-white/95 px-3 py-1.5 text-xs font-medium text-ink shadow-float ring-1 ring-line" data-testid="globe-status" title={statusText}>
                    <span aria-hidden="true" className={cn("mr-2 inline-block size-2 rounded-full", phase === "idle" ? "bg-accent" : phase === "flying" ? "bg-primary" : "bg-ink")} />
                    {statusText}
                  </span>
                </div>
                {level !== "globe" ? (
                  <div className="flex w-full flex-wrap items-center justify-center gap-2 md:w-auto">
                    <div className="pointer-events-auto flex gap-2">
                      <button type="button" onClick={back} className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-ink shadow-float ring-1 ring-line hover:bg-surface-muted">
                        Back
                      </button>
                      <button type="button" onClick={reset} className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white shadow-float hover:bg-primary-hover">
                        Return to globe
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Closed panels leave one button each, in the top corners. */}
              {!insightsOpen ? (
                <div ref={insightsToggleRef} className="pointer-events-none absolute right-3 top-3 z-20">
                  <PanelToggle label={shownLens ? shownLens.label : "Team"} onClick={openInsights} icon={insightsIcon} controls="globe-insights-panel" />
                </div>
              ) : null}

              {/* Zoom and recentre. Beside the insights panel when it is open, so neither covers the other. */}
              <menu
                aria-label="Globe controls"
                className={cn(
                  "pointer-events-auto absolute bottom-[4.25rem] right-3 z-10 m-0 flex list-none flex-col divide-y divide-line overflow-hidden rounded-xl bg-white shadow-float ring-1 ring-line md:bottom-3",
                  insightsOpen ? "lg:right-[21rem]" : "lg:right-3",
                )}
                data-testid="globe-controls"
              >
                <li>
                  <button type="button" className={controlClass} onClick={() => zoom(ZOOM_STEP)} disabled={flying} aria-label="Zoom in" title="Zoom in">
                    <Icon>
                      <path d="M10 4.5v11M4.5 10h11" />
                    </Icon>
                  </button>
                </li>
                <li>
                  <button type="button" className={controlClass} onClick={() => zoom(1 / ZOOM_STEP)} disabled={flying} aria-label="Zoom out" title="Zoom out">
                    <Icon>
                      <path d="M4.5 10h11" />
                    </Icon>
                  </button>
                </li>
                <li>
                  <button type="button" className={controlClass} onClick={recentre} disabled={flying} aria-label="Recentre" title="Recentre on this place">
                    <Icon>
                      <circle cx="10" cy="10" r="3" />
                      <path d="M10 2.5v3M10 14.5v3M2.5 10h3M14.5 10h3" />
                    </Icon>
                  </button>
                </li>
              </menu>

              <div className="pointer-events-none absolute bottom-[4.25rem] left-3 z-10 md:bottom-3">
                {custLens && customers ? (
                  <CustomerGuide lens={custLens} manifest={customers} filter={customerFilter} onFilter={setCustomerFilter} level={selection.level} />
                ) : netLens && network ? (
                  <NetworkGuide lens={netLens} network={network} blocks={lensView.blocks} filter={networkFilter} onFilter={setNetworkFilter} level={selection.level} />
                ) : (
                  <MapGuide blocks={view.blocks} filter={staffFilter} onFilter={setStaffFilter} level={selection.level} />
                )}
              </div>
              {hoverName || focusName ? (
                <p className="pointer-events-none absolute bottom-3 left-1/2 z-10 max-w-[40%] -translate-x-1/2 truncate rounded-full bg-white/95 px-3 py-1.5 text-xs font-medium text-ink shadow-float md:max-w-[min(40%,16rem)]" data-testid="globe-hover">
                  {focusName ?? hoverName}
                </p>
              ) : null}

              {/* Mobile: a compact strip that names the place and opens the details sheet. */}
              {!insightsOpen ? (
                <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 md:hidden">
                  <button
                    type="button"
                    onClick={openInsights}
                    aria-controls="globe-insights-panel"
                    aria-expanded={false}
                    className="pointer-events-auto flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl bg-white px-4 py-2 text-left shadow-float ring-1 ring-line"
                    data-testid="globe-details-strip"
                  >
                    <span className="min-w-0">
                      <span className="block text-[0.6875rem] font-semibold uppercase tracking-wide text-ink-muted">{shownLens ? shownLens.label : level === "globe" ? "Sales team" : "Team"}</span>
                      <span className="block truncate text-sm font-semibold text-ink">{placeLabel}</span>
                    </span>
                    <span aria-hidden="true" className="text-primary-ink">
                      <Icon>
                        <path d="m5 12 5-5 5 5" />
                      </Icon>
                    </span>
                  </button>
                </div>
              ) : null}

              {/* Left: a search box. */}
              <div id="globe-places" ref={placesPanelRef} role="search" className="pointer-events-auto absolute left-3 top-3 z-30 w-[min(17rem,calc(100%-7rem))]" data-testid="globe-places">
                <SearchBox targets={targets} onSelect={selectTarget} disabled={status !== "ready" || flying} words={words} />
              </div>

              {/* Right: the selected place and its team. A bottom sheet on a phone. */}
              {insightsOpen ? (
                <aside
                  id="globe-insights-panel"
                  ref={insightsPanelRef}
                  aria-label={panelLabel}
                  onKeyDown={(event) => panelEscape(event, closeInsights)}
                  className="pointer-events-auto absolute inset-x-3 bottom-3 z-30 flex max-h-[72%] flex-col rounded-2xl bg-white p-4 shadow-[0_8px_30px_-12px_rgb(23_43_77/0.35)] ring-1 ring-line md:inset-x-auto md:right-3 md:top-3 md:max-h-none md:w-[19.5rem] lg:z-20"
                  data-testid="globe-insights-panel"
                >
                  <div className="-mt-1 mb-2 flex items-center justify-between gap-2">
                    <p className="text-[0.6875rem] font-semibold uppercase tracking-wider text-ink-muted">{panelLabel}</p>
                    <CollapseButton label={shownLens ? `Hide ${shownLens.noun.many}` : "Hide team"} onClick={closeInsights} className="-mr-1" />
                  </div>
                  {custLens && customers ? (
                    <CustomerDetails
                      key={`${lens}:${level}:${selection.blockId ?? selection.districtId ?? ""}`}
                      lens={custLens}
                      manifest={customers}
                      view={view}
                      level={level}
                      district={district}
                      block={block}
                      lookup={customerStateLookup}
                      disabled={status !== "ready" || flying}
                      onSelectBlock={(id) => goTo({ level: "block", districtId: blocksById.get(id)?.districtId ?? null, blockId: id })}
                      onSelectDistrict={(id) => goTo({ level: "district", districtId: id, blockId: null })}
                      onShowNotes={showNotes}
                    />
                  ) : netLens && network && shownNetwork ? (
                    <>
                    <MonthFilter network={network} month={month} onMonth={setMonthPick} word={netLens.volumeWord} className="mb-3 border-b border-line pb-2.5" />
                    <NetworkDetails
                      key={`${lens}:${level}:${selection.blockId ?? selection.districtId ?? ""}`}
                      lens={netLens}
                      network={shownNetwork}
                      view={lensView}
                      level={level}
                      district={district}
                      block={block}
                      lookup={districtNetwork}
                      disabled={status !== "ready" || flying}
                      onSelectBlock={(id) => goTo({ level: "block", districtId: blocksById.get(id)?.districtId ?? null, blockId: id })}
                      onSelectDistrict={(id) => goTo({ level: "district", districtId: id, blockId: null })}
                      onSwitchLens={switchLens}
                    />
                    </>
                  ) : (
                    <GlobeDetails
                      key={`${level}:${selection.blockId ?? selection.districtId ?? ""}`}
                      overlay={view}
                      level={level}
                      district={district}
                      block={block}
                      disabled={status !== "ready" || flying}
                      districtTeam={districtTeam}
                      onSelectBlock={(id) => goTo({ level: "block", districtId: blocksById.get(id)?.districtId ?? null, blockId: id })}
                      onSelectDistrict={(id) => goTo({ level: "district", districtId: id, blockId: null })}
                    />
                  )}
                </aside>
              ) : null}
            </>
          ) : null}

          {status === "loading" ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4" role="status" data-testid="globe-loading">
              <div aria-hidden="true" className="size-40 animate-pulse rounded-full bg-[radial-gradient(circle_at_35%_30%,#8dbbf3,#3f7ecb_55%,#235aa6_100%)] shadow-[0_0_48px_rgba(63,126,203,0.28)]" />
              <p className="text-sm text-ink-muted">Loading the globe… {Math.round(progress * 100)}%</p>
            </div>
          ) : null}

          {status === "error" ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-surface/95 p-6 text-center" role="alert" data-testid="globe-error">
              <p className="text-base font-semibold text-ink">The globe could not be shown</p>
              <p className="max-w-md text-sm text-ink-muted">{errorText}</p>
              <button
                type="button"
                onClick={() => {
                  setStatus("loading");
                  setProgress(0);
                  setAttempt((n) => n + 1);
                }}
                className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-hover"
              >
                Try again
              </button>
            </div>
          ) : null}
        </div>

        <OutlineDataStrip
          layer={layer}
          onRetry={onRetryLayer}
          drawn={{ districts: view.meta.counts.districtsDrawn, blocks: view.meta.counts.blocksDrawn }}
          attribution={`${ATTRIBUTION_EARTH} Outlines: ${view.meta.attribution}, ODbL (not official boundaries).`}
          words={words}
        />
        <DataSources sources={updates.latest?.sources ?? null} />
      </div>
      {custLens && customers ? (
        <CustomerInsights
          ref={nbRef}
          lens={custLens}
          manifest={customers}
          view={view}
          indiaLookup={customerIndiaLookup}
          disabled={status !== "ready" || flying}
          onSelectDistrict={(id) => {
            stageRef.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
            goTo({ level: "district", districtId: id, blockId: null });
          }}
          onSelectBlock={(id) => {
            stageRef.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
            goTo({ level: "block", districtId: blocksById.get(id)?.districtId ?? null, blockId: id });
          }}
        />
      ) : netLens && network && shownNetwork ? (
        <NetworkInsights
          lens={netLens}
          network={shownNetwork}
          monthFilter={<MonthFilter network={network} month={month} onMonth={setMonthPick} word={netLens.volumeWord} />}
          view={lensView}
          stateLookup={stateNetwork}
          disabled={status !== "ready" || flying}
          onSelectDistrict={(id) => {
            stageRef.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
            goTo({ level: "district", districtId: id, blockId: null });
          }}
          onSelectBlock={(id) => {
            stageRef.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
            goTo({ level: "block", districtId: blocksById.get(id)?.districtId ?? null, blockId: id });
          }}
        />
      ) : (
        <>
          <TeamChat aiEnabled={aiEnabled} />
          <TeamInsights
            manifest={view}
            disabled={status !== "ready" || flying}
            onSelectDistrict={(id) => {
              stageRef.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
              goTo({ level: "district", districtId: id, blockId: null });
            }}
            onSelectBlock={(id) => {
              stageRef.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
              goTo({ level: "block", districtId: blocksById.get(id)?.districtId ?? null, blockId: id });
            }}
          />
          <StaffFilterPanel
            blocks={view.blocks}
            districts={view.districts}
            filter={staffFilter}
            onFilter={setStaffFilter}
            disabled={status !== "ready" || flying}
            onSelectBlock={(id) => {
              stageRef.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
              goTo({ level: "block", districtId: blocksById.get(id)?.districtId ?? null, blockId: id });
            }}
          />
          <TeamManager teamVersion={view.meta.teamVersion ?? 0} blocks={view.blocks} districts={view.districts} />
        </>
      )}
      {updates.popup ? (
        <TeamUpdatePopup
          update={updates.popup}
          onClose={updates.dismiss}
          onShowPlace={(id) => {
            stageRef.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
            goTo({ level: "block", districtId: blocksById.get(id)?.districtId ?? null, blockId: id });
          }}
        />
      ) : null}
    </>
  );
}

const CODE_REASON: Record<string, string> = {
  missing: "The outline file has not been built on the server.",
  unavailable: "The outline file has not been built on the server.",
  identity: "The server refused the outline file: it is not the dataset the globe was validated against.",
  tampered: "The server refused the outline file: it no longer matches the validated copy.",
  invalid: "The server refused the outline file: it failed its structural check.",
};

/**
 * Starts two things at once and keeps them apart: the globe (textures, WebGL; see GlobeStage) and the outline
 * file (fetch from the same-origin route, then the join to the validated manifest). The globe renders and turns
 * while the outlines load; outlines are revealed only after a flight has arrived and the join has passed. If the
 * outline file fails, the globe and the searchable places list carry on and the reason and a retry are on screen;
 * if the textures fail, the globe shows its own error and retry, and the outline status is unaffected. Without
 * WebGL there is nothing to draw on, so the list-only view is shown and the outline file is not requested.
 */
export default function GlobeExperience({
  manifest,
  aiEnabled = false,
  networks = {},
  india = null,
  customers = null,
  initialLens = "sales",
}: {
  manifest: GlobeManifest;
  aiEnabled?: boolean;
  networks?: Networks;
  /** The customer lens's map of India and its counts (both null when not built: the lens is not offered). */
  india?: GlobeManifest | null;
  customers?: CustomerManifest | null;
  initialLens?: LensId;
}) {
  const [webgl] = useState(() => webglAvailable());
  const [attempt, setAttempt] = useState(0);
  // The outline file is fetched once (per retry); the outlines never change when the team does. Each new manifest (a
  // team change refreshes the page data) is joined to the same file again, so the map keeps its outlines.
  const [file, setFile] = useState<{ status: "loading" } | { status: "ready"; data: unknown } | { status: "unavailable"; reason: string }>({ status: "loading" });

  useEffect(() => {
    if (!webgl) return;
    const controller = new AbortController();
    fetchBoundaryLayer(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setFile({ status: "ready", data });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const known = error instanceof LayerRequestError && error.code ? CODE_REASON[error.code] : undefined;
        const detail = error instanceof Error ? error.message : "unknown error";
        setFile({ status: "unavailable", reason: known ?? `The outline data could not be loaded from /geo/globe-boundaries.json (${detail}).` });
      });
    return () => controller.abort();
  }, [attempt, webgl]);

  const layer = useMemo((): LayerState => {
    if (file.status !== "ready") return file;
    const outcome = mergeLayer(manifest, file.data);
    return outcome.ok ? { status: "ready", outcome } : { status: "unavailable", reason: outcome.reason };
  }, [file, manifest]);

  const retry = useCallback(() => {
    setFile({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  // The India outline file (customer lens): fetched only once that lens is first opened, then checked the same way.
  const [indiaWanted, setIndiaWanted] = useState(false);
  const [indiaAttempt, setIndiaAttempt] = useState(0);
  const [indiaFile, setIndiaFile] = useState<{ status: "loading" } | { status: "ready"; data: unknown } | { status: "unavailable"; reason: string }>({ status: "loading" });
  const hasIndia = india !== null && customers !== null;
  useEffect(() => {
    if (!webgl || !indiaWanted || !hasIndia) return;
    const controller = new AbortController();
    fetchIndiaLayer(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setIndiaFile({ status: "ready", data });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const known = error instanceof LayerRequestError && error.code ? CODE_REASON[error.code] : undefined;
        const detail = error instanceof Error ? error.message : "unknown error";
        setIndiaFile({ status: "unavailable", reason: known ?? `The outline data could not be loaded from /geo/india-boundaries.json (${detail}).` });
      });
    return () => controller.abort();
  }, [indiaAttempt, indiaWanted, hasIndia, webgl]);
  const indiaLayer = useMemo((): LayerState => {
    if (indiaFile.status !== "ready") return indiaFile;
    if (!india) return { status: "unavailable", reason: "The map of India has not been built." };
    const outcome = mergeLayer(india, indiaFile.data, INDIA_LAYER);
    return outcome.ok ? { status: "ready", outcome } : { status: "unavailable", reason: outcome.reason };
  }, [india, indiaFile]);
  const wantIndia = useCallback(() => setIndiaWanted(true), []);
  const retryIndia = useCallback(() => {
    setIndiaFile({ status: "loading" });
    setIndiaAttempt((n) => n + 1);
  }, []);
  const indiaWorld = useMemo(
    () => (india && customers ? { manifest: india, layer: indiaLayer, onRetryLayer: retryIndia, customers } : null),
    [india, customers, indiaLayer, retryIndia],
  );

  if (!webgl) return <GlobeFallback overlay={manifest} reason="WebGL is not available in this browser, so the 3D globe cannot run." />;
  return <GlobeStage manifest={manifest} layer={layer} onRetryLayer={retry} aiEnabled={aiEnabled} networks={networks} india={indiaWorld} onWantIndia={wantIndia} initialLens={initialLens} />;
}
