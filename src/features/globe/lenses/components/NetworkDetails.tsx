"use client";

import { useMemo, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { ROLE_NAME } from "../../staffing";
import type { Lookup } from "../../components/TeamSection";
import type { GlobeManifest, Level, ManifestBlock, ManifestDistrict } from "../../types";
import { countBand, countsByPlace, coverageBand, formatVolume, isTown, percent } from "../network-paint";
import type { NetworkEntity, NetworkManifest, NetworkPayload, NetworkPerson, TeamLink } from "../network-types";
import { typeLine } from "../customer-paint";
import { OTHER_TYPE_COLOUR, plural, type LensId, type NetworkLens } from "../registry";
import { ShopPin } from "./NetworkGuide";

/**
 * The right panel in a network lens: West Bengal (districts, lowest coverage first), a district (its places, fewest
 * first; its towns; anything still to confirm; its primary-sales people) or one place (its list, each with the
 * primary-sales name and whether the team sheet has that person there). Counts come with the page; names are fetched
 * for the open district (useNetworkLookup).
 */

export function Swatch({ colour }: { colour: string }) {
  return <span aria-hidden="true" className="inline-block size-3 shrink-0 rounded-sm" style={{ backgroundColor: colour }} />;
}

export function BigNumbers({ items }: { items: Array<{ value: number | string; label: string }> }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {items.map((item) => (
        <div key={item.label} className="rounded-xl bg-surface-muted px-3 py-2">
          <p className="text-xl font-semibold tabular-nums leading-7 text-ink">{item.value}</p>
          <p className="text-xs leading-4 text-ink-muted">{item.label}</p>
        </div>
      ))}
    </div>
  );
}

export function RankedList({ title, rows, onSelect, disabled }: { title: string; rows: Array<{ id: string; name: string; colour: string; note: string }>; onSelect: (id: string) => void; disabled: boolean }) {
  return (
    <div>
      <h3 className="text-xs font-semibold text-ink-muted">{title}</h3>
      <ul className="mt-1 space-y-0.5" aria-label={title} data-testid="globe-ranked">
        {rows.map((row) => (
          <li key={row.id}>
            <button type="button" disabled={disabled} onClick={() => onSelect(row.id)} className="flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-sm text-ink hover:bg-surface-muted disabled:opacity-50">
              <Swatch colour={row.colour} />
              <span className="min-w-0 flex-1 truncate">{row.name}</span>
              <span className="shrink-0 text-xs tabular-nums text-ink-muted">{row.note}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const LINK_TEXT: Record<TeamLink, { text: string; className: string }> = {
  here: { text: "works here", className: "bg-[#008300]/10 text-[#006400]" },
  elsewhere: { text: "not listed here in the team sheet", className: "bg-[#eda100]/15 text-[#7a5200]" },
  "not-in-team": { text: "not in the team sheet", className: "bg-[#c62828]/10 text-[#9b1c1c]" },
};

export function LinkBadge({ link }: { link: TeamLink }) {
  return <span className={cn("inline-block rounded-full px-1.5 py-px text-[0.625rem] font-semibold leading-4", LINK_TEXT[link].className)}>{LINK_TEXT[link].text}</span>;
}

/** The tag and pin colour of a partner type ("Dealer", "Distributor", ...); grey for a type the lens has no colour for. */
export const partnerColour = (lens: NetworkLens, type: string) => lens.typeColours[type] ?? OTHER_TYPE_COLOUR;

export function TypeTag({ type, colour }: { type: string; colour: string }) {
  return (
    <span className="shrink-0 rounded-full px-1.5 text-[0.625rem] font-semibold leading-4 text-white" style={{ backgroundColor: colour }} data-testid="partner-type">
      {type}
    </span>
  );
}

function EntityRow({ entity, lens, period, showSheetBlock, reason }: { entity: NetworkEntity; lens: NetworkLens; period: string | null; showSheetBlock?: string | null; reason?: string }) {
  const colour = partnerColour(lens, entity.type);
  return (
    <li className="flex items-start gap-2 py-1.5" data-entity={entity.id}>
      <ShopPin colour={colour} size={16} />
      <div className="min-w-0 flex-1 leading-5">
        <p className="flex items-baseline justify-between gap-2">
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <span className="min-w-0 text-sm font-medium text-ink">{entity.name}</span>
            <TypeTag type={entity.type} colour={colour} />
          </span>
          {entity.volume !== null ? (
            <span className="shrink-0 text-xs tabular-nums text-ink-muted" title={period ? `${period} ${lens.volumeWord}` : undefined}>
              {formatVolume(entity.volume)}
            </span>
          ) : null}
        </p>
        {lens.teamLinked ? (
          <p className="text-xs leading-4 text-ink-muted">
            {lens.employeeLabel}: {entity.employee ? <span className="text-ink">{entity.employee.name}</span> : "not given"} {entity.employee ? <LinkBadge link={entity.employee.link} /> : null}
          </p>
        ) : null}
        {lens.parentLabel ? (
          <p className="text-xs leading-4 text-ink-muted">
            {lens.parentLabel}: {entity.parent ? <span className="text-ink">{entity.parent}</span> : "not given"}
          </p>
        ) : null}
        {showSheetBlock ? <p className="text-[0.6875rem] leading-4 text-ink-subtle">Sheet says: {showSheetBlock}</p> : null}
        {reason ? <p className="text-[0.6875rem] leading-4 text-[#7a5200]">{reason}</p> : null}
      </div>
    </li>
  );
}

function PeopleList({ people, lens, period }: { people: readonly NetworkPerson[]; lens: NetworkLens; period: string | null }) {
  if (!people.length) return null;
  return (
    <div>
      <h3 className="text-xs font-semibold text-ink-muted">{lens.employeeLabel} · {lens.noun.many} each</h3>
      <ul className="mt-1 divide-y divide-line">
        {people.map((p) => (
          <li key={p.name} className="flex items-center justify-between gap-2 py-1.5">
            <span className="min-w-0 leading-5">
              <span className="block truncate text-sm text-ink">{p.name}</span>
              <span className="block text-[0.6875rem] leading-4 text-ink-muted">
                {p.inTeam ? p.roles.map((r) => ROLE_NAME[r] ?? r).join(", ") : "Not in the team sheet"}
                {p.outside > 0 ? ` · ${p.outside} outside their team places` : ""}
              </span>
            </span>
            <span className="shrink-0 text-right text-xs tabular-nums leading-4 text-ink">
              {p.count}
              {p.volume !== null ? <span className="block text-[0.6875rem] text-ink-muted" title={period ? `${period} ${lens.volumeWord}` : undefined}>{formatVolume(p.volume)}</span> : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function LookupState({ lookup, children, noun }: { lookup: Lookup<NetworkPayload>; children: (data: NetworkPayload) => ReactNode; noun: string }) {
  if (lookup.state === "idle") return null;
  if (lookup.state === "loading")
    return (
      <div aria-busy="true" className="space-y-2" data-testid="network-loading">
        <p role="status" className="sr-only">
          Loading the {noun}…
        </p>
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-8 animate-pulse rounded-lg bg-surface-muted" />
        ))}
      </div>
    );
  if (lookup.state === "error")
    return (
      <div className="space-y-2" data-testid="network-error">
        <p role="alert" className="text-xs text-warn-ink">
          {lookup.signedOut ? "Your sign-in has expired. Reload the page to sign in again." : `The ${noun} could not be loaded.`}
        </p>
        <button type="button" onClick={lookup.retry} className="rounded-lg bg-primary-soft px-3 py-1.5 text-xs font-semibold text-primary-ink">
          Retry
        </button>
      </div>
    );
  return <>{children(lookup.data)}</>;
}

interface Props {
  lens: NetworkLens;
  network: NetworkManifest;
  view: GlobeManifest;
  level: Level;
  district: ManifestDistrict | null;
  block: ManifestBlock | null;
  lookup: Lookup<NetworkPayload>;
  onSelectBlock: (id: string) => void;
  onSelectDistrict: (id: string) => void;
  onSwitchLens: (id: LensId) => void;
  disabled: boolean;
}

export function NetworkDetails({ lens, network, view, level, district, block, lookup, onSelectBlock, onSelectDistrict, onSwitchLens, disabled }: Props) {
  const counts = useMemo(() => countsByPlace(network), [network]);
  const countOf = (id: string) => counts.get(id)?.count ?? 0;
  const netDistrict = (id: string | null) => network.districts.find((d) => d.id === id) ?? null;
  const { period } = network.meta;
  const n = (k: number) => plural(k, lens.noun);

  const districtRows = useMemo(
    () =>
      network.districts
        .filter((d) => d.places > 0)
        .map((d) => ({ d, name: view.districts.find((x) => x.id === d.id)?.name ?? d.id, share: d.covered / d.places }))
        .sort((a, b) => a.share - b.share || a.name.localeCompare(b.name))
        .map(({ d, name, share }) => ({ id: d.id, name, colour: coverageBand(share).colour, note: `${percent(d.covered, d.places)} · ${d.count}` })),
    [network.districts, view.districts],
  );
  const blocks = useMemo(() => (district ? view.blocks.filter((b) => b.districtId === district.id) : []), [view.blocks, district]);

  if (level === "globe" || level === "state") {
    const { counts: c } = network.meta;
    return (
      <section aria-label="Details" tabIndex={0} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto text-sm leading-6" data-testid="globe-details" data-lens={lens.id}>
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-ink">West Bengal {lens.noun.one} network</h2>
          <p className="text-ink-muted">
            {n(c.total)}
            {Object.keys(network.meta.types).length > 1 ? ` (${typeLine(network.meta.types)})` : ""}
            {network.meta.fy.length ? ` · FY ${network.meta.fy.join(", ")}` : ""}. Red blocks have no {lens.noun.one} yet.
          </p>
        </div>
        <BigNumbers
          items={[
            { value: c.total.toLocaleString("en-IN"), label: lens.noun.many },
            { value: `${c.covered}/${c.places}`, label: `blocks with a ${lens.noun.one}` },
            { value: c.places - c.covered, label: `no ${lens.noun.one} yet` },
          ]}
        />
        {network.meta.volume !== null && c.total > 0 ? (
          <p className="-mt-2 text-xs text-ink-muted" data-testid="network-sales">
            {period} {lens.volumeWord}: <strong className="font-semibold text-ink">{formatVolume(network.meta.volume)}</strong> · {formatVolume(network.meta.volume / c.total)} per {lens.noun.one}
          </p>
        ) : null}
        <RankedList title={`Districts · least covered first (share of blocks · ${lens.noun.many})`} rows={districtRows} onSelect={onSelectDistrict} disabled={disabled} />
      </section>
    );
  }

  if (level === "district" && district) {
    const nd = netDistrict(district.id);
    const places = blocks.filter((b) => !isTown(b.id));
    const towns = blocks.filter((b) => isTown(b.id));
    const gaps = places.filter((b) => countOf(b.id) === 0).length;
    return (
      <section aria-label="Details" tabIndex={0} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto text-sm leading-6" data-testid="globe-details" data-lens={lens.id}>
        <div>
          <p className="text-xs font-semibold text-ink-muted">District</p>
          <h2 className="text-xl font-semibold tracking-tight text-ink">{district.name}</h2>
        </div>
        <BigNumbers
          items={[
            { value: nd?.count ?? 0, label: lens.noun.many },
            { value: `${nd?.covered ?? 0}/${places.length}`, label: "blocks covered" },
            { value: gaps, label: `no ${lens.noun.one}` },
          ]}
        />
        {nd && nd.volume !== null && nd.count > 0 ? (
          <p className="-mt-2 text-xs text-ink-muted">
            {period} {lens.volumeWord}: <strong className="font-semibold text-ink">{formatVolume(nd.volume)}</strong> · {formatVolume(nd.volume / nd.count)} per {lens.noun.one}
          </p>
        ) : null}
        <RankedList
          title={`Blocks · fewest ${lens.noun.many} first`}
          rows={[...places]
            .sort((a, b) => countOf(a.id) - countOf(b.id) || a.name.localeCompare(b.name))
            .map((b) => ({ id: b.id, name: b.name, colour: countBand(countOf(b.id)).colour, note: countOf(b.id) ? n(countOf(b.id)) : `no ${lens.noun.one}` }))}
          onSelect={onSelectBlock}
          disabled={disabled}
        />
        {towns.length ? (
          <RankedList
            title="Towns (no outline on the map)"
            rows={towns.map((t) => ({ id: t.id, name: t.name, colour: countBand(countOf(t.id)).colour, note: n(countOf(t.id)) }))}
            onSelect={onSelectBlock}
            disabled={disabled}
          />
        ) : null}
        <LookupState lookup={lookup} noun={lens.noun.many}>
          {(data) =>
            data.scope === "district" ? (
              <>
                {data.toConfirm.length ? (
                  <div className="rounded-xl bg-[#eda100]/10 p-3" data-testid="network-to-confirm">
                    <h3 className="text-xs font-semibold text-ink">Block to confirm ({data.toConfirm.length})</h3>
                    <p className="text-[0.6875rem] leading-4 text-ink-muted">Counted in {district.name}, but not on any block until the sheet says which.</p>
                    <ul className="mt-1">
                      {data.toConfirm.map((e) => (
                        <EntityRow key={e.id} entity={e} lens={lens} period={period} showSheetBlock={e.sheetBlock} reason={e.reason} />
                      ))}
                    </ul>
                  </div>
                ) : null}
                <PeopleList people={data.people} lens={lens} period={period} />
              </>
            ) : null
          }
        </LookupState>
      </section>
    );
  }

  if (level === "block" && block) {
    const parent = block.districtId ? view.districts.find((d) => d.id === block.districtId) : null;
    const here = counts.get(block.id);
    const count = here?.count ?? 0;
    const town = isTown(block.id);
    return (
      <section aria-label="Details" tabIndex={0} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto text-sm leading-6" data-testid="globe-details" data-lens={lens.id}>
        <div>
          <p className="text-xs font-semibold text-ink-muted">{town ? "Town" : "Block"}</p>
          <h2 className="text-xl font-semibold tracking-tight text-ink">{block.name}</h2>
          {parent ? (
            <p className="text-xs text-ink-muted">
              in{" "}
              <button type="button" disabled={disabled} onClick={() => onSelectDistrict(parent.id)} className="font-medium text-primary-ink underline underline-offset-2 disabled:opacity-50">
                {parent.name}
              </button>
            </p>
          ) : null}
        </div>
        <p className="flex items-center gap-2 rounded-xl bg-surface-muted px-3 py-2 text-sm text-ink" data-testid="network-headcount">
          <Swatch colour={countBand(count).colour} />
          <span>
            <strong className="font-semibold">{count ? n(count) : `No ${lens.noun.one} yet`}</strong>
            {count && here?.volume !== null && here?.volume !== undefined ? ` · ${period} ${lens.volumeWord} ${formatVolume(here.volume)}` : ""}
          </span>
        </p>
        {!town ? (
          <div className={cn("rounded-xl p-3 text-xs leading-5", count === 0 ? "bg-[#c62828]/8 text-ink" : "bg-surface-muted text-ink-muted")} data-testid="network-sales-here">
            {count === 0 ? (
              <p>
                <strong className="font-semibold">A gap to fill.</strong>{" "}
                {block.staff > 0 ? `${plural(block.staff, { one: "person", many: "people" })} of the sales team work here, with no ${lens.noun.one} to sell through.` : `The sales team lists no one here either.`}
              </p>
            ) : (
              <p>Sales team here: {plural(block.staff, { one: "person", many: "people" })}.</p>
            )}
            <button type="button" onClick={() => onSwitchLens("sales")} className="mt-1 font-semibold text-primary-ink underline-offset-2 hover:underline">
              See the sales team here →
            </button>
          </div>
        ) : null}
        {count > 0 ? (
          <LookupState lookup={lookup} noun={lens.noun.many}>
            {(data) => {
              const entities = data.scope === "district" ? (data.places.find((p) => p.placeId === block.id)?.entities ?? []) : [];
              const sorted = [...entities].sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0) || a.name.localeCompare(b.name));
              return (
                <div>
                  <h3 className="text-xs font-semibold text-ink-muted">
                    {lens.noun.many[0].toUpperCase() + lens.noun.many.slice(1)} · highest {period ?? ""} {lens.volumeWord} first
                  </h3>
                  <ul className="mt-1 divide-y divide-line" data-testid="network-entities">
                    {sorted.map((e) => (
                      <EntityRow key={e.id} entity={e} lens={lens} period={period} />
                    ))}
                  </ul>
                </div>
              );
            }}
          </LookupState>
        ) : null}
        {!block.geometry ? <p className="text-xs text-ink-subtle">The map has no boundary for this {town ? "town" : "area"}, so it shows the district.</p> : null}
      </section>
    );
  }
  return null;
}
