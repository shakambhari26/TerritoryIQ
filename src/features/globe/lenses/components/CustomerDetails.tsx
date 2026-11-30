"use client";

import { useMemo, type ReactNode } from "react";
import type { Lookup } from "../../components/TeamSection";
import type { GlobeManifest, Level, ManifestBlock, ManifestDistrict } from "../../types";
import { bandOf, DISTRICT_BANDS, STATE_BANDS, typeLine } from "../customer-paint";
import type { CustomerEntity, CustomerManifest, CustomerPayload } from "../customer-types";
import { formatVolume } from "../network-paint";
import { OTHER_TYPE_COLOUR, plural, type CustomerLens } from "../registry";
import { BigNumbers, RankedList, Swatch } from "./NetworkDetails";
import { ShopPin } from "./NetworkGuide";

/**
 * The right panel in the customer lens, on the map of India: India (states, most customers first), a state (its
 * districts) or a district (every customer, as the sheet lists them: firm, type, owner, phone, ERP and parent IDs, town,
 * sales team). Counts come with the page; names are fetched for the open state (useCustomerLookup). Nothing is merged
 * or hidden: a firm the sheet lists twice is shown twice, and the NB box below the map says where names repeat.
 */

const TEAM: Array<{ key: keyof CustomerEntity["team"]; label: string }> = [
  { key: "stateHead", label: "State head" },
  { key: "rsmAsm", label: "RSM / ASM" },
  { key: "soAso", label: "SO / ASO" },
  { key: "meSe", label: "ME / SE" },
];

const typeColour = (lens: CustomerLens, type: string) => lens.typeColours[type] ?? OTHER_TYPE_COLOUR;

function CustomerRow({ customer, lens, districtName }: { customer: CustomerEntity; lens: CustomerLens; districtName: string }) {
  const team = TEAM.filter((t) => customer.team[t.key]);
  const sheetPlace = [customer.sheetBlock, customer.sheetDistrict.toLowerCase() !== districtName.toLowerCase() ? `${customer.sheetDistrict} district` : ""].filter(Boolean).join(", ");
  return (
    <li className="flex items-start gap-2 py-2" data-customer={customer.id}>
      <ShopPin colour={typeColour(lens, customer.type)} size={16} />
      <div className="min-w-0 flex-1 text-xs leading-5 text-ink-muted">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-sm font-medium text-ink">{customer.firm}</span>
          <span className="rounded-full px-1.5 text-[0.625rem] font-semibold leading-4 text-white" style={{ backgroundColor: typeColour(lens, customer.type) }}>
            {customer.type}
          </span>
          {customer.inNotes ? (
            <span className="rounded-full bg-[#eda100]/15 px-1.5 text-[0.625rem] font-semibold leading-4 text-[#7a5200]" title="This name is in the NB box below the map">
              In the NB list
            </span>
          ) : null}
        </p>
        <p>
          {customer.owner ? <span className="text-ink">{customer.owner}</span> : "No contact name"}
          {customer.phone ? (
            <>
              {" · "}
              <a href={`tel:${customer.phone.replace(/[^0-9+]/g, "")}`} className="tabular-nums text-primary-ink underline-offset-2 hover:underline">
                {customer.phone}
              </a>
            </>
          ) : null}
        </p>
        <p className="tabular-nums">
          ERP {customer.erpId}
          {customer.parentId && customer.parentId !== customer.erpId ? ` · parent ${customer.parentId}` : ""}
          {sheetPlace ? ` · ${sheetPlace}` : ""}
        </p>
        <p className="text-[0.6875rem] leading-4">{team.length ? team.map((t) => `${t.label}: ${customer.team[t.key]}`).join(" · ") : "No sales team named in the sheet"}</p>
        {customer.dealerSales ? (
          <p className="mt-0.5 text-[0.6875rem] leading-4 text-ink" data-testid="customer-dealer-sales">
            Also in the West Bengal trade partner list as {customer.dealerSales.dealerName}: {customer.dealerSales.period} sales <strong className="font-semibold">{formatVolume(customer.dealerSales.volume)}</strong>
          </p>
        ) : null}
      </div>
    </li>
  );
}

function LookupState({ lookup, children }: { lookup: Lookup<CustomerPayload>; children: (data: CustomerPayload) => ReactNode }) {
  if (lookup.state === "idle") return null;
  if (lookup.state === "loading")
    return (
      <div aria-busy="true" className="space-y-2" data-testid="customer-loading">
        <p role="status" className="sr-only">
          Loading the customers…
        </p>
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-10 animate-pulse rounded-lg bg-surface-muted" />
        ))}
      </div>
    );
  if (lookup.state === "error")
    return (
      <div className="space-y-2" data-testid="customer-error">
        <p role="alert" className="text-xs text-warn-ink">
          {lookup.signedOut ? "Your sign-in has expired. Reload the page to sign in again." : "The trade partners could not be loaded."}
        </p>
        <button type="button" onClick={lookup.retry} className="rounded-lg bg-primary-soft px-3 py-1.5 text-xs font-semibold text-primary-ink">
          Retry
        </button>
      </div>
    );
  return <>{children(lookup.data)}</>;
}

interface Props {
  lens: CustomerLens;
  manifest: CustomerManifest;
  view: GlobeManifest;
  level: Level;
  /** The open state (the India map's "district"). */
  district: ManifestDistrict | null;
  /** The open district (the India map's "block"). */
  block: ManifestBlock | null;
  lookup: Lookup<CustomerPayload>;
  onSelectBlock: (id: string) => void;
  onSelectDistrict: (id: string) => void;
  onShowNotes: () => void;
  disabled: boolean;
}

export function CustomerDetails({ lens, manifest, view, level, district, block, lookup, onSelectBlock, onSelectDistrict, onShowNotes, disabled }: Props) {
  const n = (k: number) => plural(k, lens.noun);
  const stateOf = (id: string) => manifest.states.find((s) => s.id === id);
  const placeOf = (id: string) => manifest.places.find((p) => p.id === id);
  const typeTiles = (types: Record<string, number>) =>
    Object.entries(types)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([t, k]) => ({ value: k.toLocaleString("en-IN"), label: k === 1 ? t.toLowerCase() : `${t.toLowerCase()}s` }));

  const stateRows = useMemo(
    () =>
      manifest.states
        .filter((s) => s.count > 0)
        .map((s) => ({ s, name: view.districts.find((d) => d.id === s.id)?.name ?? s.id }))
        .sort((a, b) => b.s.count - a.s.count || a.name.localeCompare(b.name))
        .map(({ s, name }) => ({ id: s.id, name, colour: bandOf(STATE_BANDS, s.count).colour, note: `${s.count.toLocaleString("en-IN")} · ${plural(s.districts, { one: "district", many: "districts" })}` })),
    [manifest.states, view.districts],
  );

  if (level === "globe" || level === "state") {
    const c = manifest.meta.counts;
    return (
      <section aria-label="Details" tabIndex={0} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto text-sm leading-6" data-testid="globe-details" data-lens={lens.id}>
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-ink">Trade partners across India</h2>
          <p className="text-ink-muted">
            {n(c.total)} in {plural(c.districts, { one: "district", many: "districts" })} of {plural(c.states, { one: "state", many: "states" })}, from {manifest.meta.fileName}.
          </p>
        </div>
        <BigNumbers items={[{ value: c.total.toLocaleString("en-IN"), label: lens.noun.many }, ...typeTiles(manifest.meta.types)]} />
        {c.notes > 0 ? (
          <div className="rounded-xl bg-[#eda100]/10 p-3 text-xs leading-5 text-ink" data-testid="customer-nb-pointer">
            <strong className="font-semibold">NB:</strong> some firm names appear in both this list and the West Bengal trade partner list, or twice in this list. Every row is kept.{" "}
            <button type="button" onClick={onShowNotes} className="font-semibold text-primary-ink underline-offset-2 hover:underline">
              See the NB box ↓
            </button>
          </div>
        ) : null}
        <RankedList title="States · most trade partners first (trade partners · districts)" rows={stateRows} onSelect={onSelectDistrict} disabled={disabled} />
      </section>
    );
  }

  if (level === "district" && district) {
    const s = stateOf(district.id);
    const districts = view.blocks.filter((b) => b.districtId === district.id);
    return (
      <section aria-label="Details" tabIndex={0} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto text-sm leading-6" data-testid="globe-details" data-lens={lens.id}>
        <div>
          <p className="text-xs font-semibold text-ink-muted">State</p>
          <h2 className="text-xl font-semibold tracking-tight text-ink">{district.name}</h2>
          <p className="text-ink-muted">
            {n(s?.count ?? 0)} in {plural(districts.length, { one: "district", many: "districts" })}. Only districts with a trade partner are drawn.
          </p>
        </div>
        <BigNumbers items={[{ value: (s?.count ?? 0).toLocaleString("en-IN"), label: lens.noun.many }, ...typeTiles(s?.types ?? {})]} />
        <RankedList
          title="Districts · most trade partners first"
          rows={[...districts]
            .sort((a, b) => (placeOf(b.id)?.count ?? 0) - (placeOf(a.id)?.count ?? 0) || a.name.localeCompare(b.name))
            .map((b) => {
              const p = placeOf(b.id);
              return { id: b.id, name: b.name, colour: bandOf(DISTRICT_BANDS, p?.count ?? 0).colour, note: p ? typeLine(p.types) : "" };
            })}
          onSelect={onSelectBlock}
          disabled={disabled}
        />
      </section>
    );
  }

  if (level === "block" && block) {
    const parent = block.districtId ? view.districts.find((d) => d.id === block.districtId) : null;
    const place = placeOf(block.id);
    return (
      <section aria-label="Details" tabIndex={0} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto text-sm leading-6" data-testid="globe-details" data-lens={lens.id}>
        <div>
          <p className="text-xs font-semibold text-ink-muted">District</p>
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
        <p className="flex items-center gap-2 rounded-xl bg-surface-muted px-3 py-2 text-sm text-ink" data-testid="customer-headcount">
          <Swatch colour={bandOf(DISTRICT_BANDS, place?.count ?? 0).colour} />
          <span>
            <strong className="font-semibold">{n(place?.count ?? 0)}</strong>
            {place ? ` · ${typeLine(place.types)}` : ""}
          </span>
        </p>
        <p className="-mt-2 text-[0.6875rem] leading-4 text-ink-subtle">The pins on the map stand somewhere in the district: the list gives towns, not addresses.</p>
        <LookupState lookup={lookup}>
          {(data) => {
            const customers = data.scope === "state" ? (data.places.find((p) => p.placeId === block.id)?.customers ?? []) : [];
            const sorted = [...customers].sort((a, b) => a.type.localeCompare(b.type) * -1 || a.firm.localeCompare(b.firm) || a.sourceRow - b.sourceRow);
            return (
              <div>
                <h3 className="text-xs font-semibold text-ink-muted">Trade partners · distributors first, then by name</h3>
                <ul className="mt-1 divide-y divide-line" data-testid="customer-list">
                  {sorted.map((c) => (
                    <CustomerRow key={c.id} customer={c} lens={lens} districtName={block.name} />
                  ))}
                </ul>
              </div>
            );
          }}
        </LookupState>
      </section>
    );
  }
  return null;
}
