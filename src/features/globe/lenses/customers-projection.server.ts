/**
 * Turns the customer lens's built file (firms, owners, phones) into what the app may use, against the India map. Pure:
 * no file access, so the tests drive it with synthetic data. Used by customers.server.ts only.
 *
 *   projectCustomers(...)   the page's CustomerManifest: counts per state and district, by type. No names.
 *   lookupCustomers(...)    one state's customers, or the India-wide NB notes, for POST /api/globe/customers.
 *
 * A built file whose districts no longer match the India map (the map was rebuilt since) is refused as a whole, never
 * shown with some customers missing: customers.server.ts then offers no customer lens until it is rebuilt.
 */

import type { BuiltCustomers } from "./customer-server-types.ts";
import type { CustomerEntity, CustomerManifest, CustomerPayload } from "./customer-types.ts";
import type { GlobeManifest } from "../types.ts";

/** The India-wide scope ID (the India map's `state.id`). */
export const INDIA_SCOPE = "IN";

const addType = (types: Record<string, number>, type: string) => {
  types[type] = (types[type] ?? 0) + 1;
};

function placementsOn(built: BuiltCustomers, map: GlobeManifest) {
  const placeState = new Map(map.blocks.map((b) => [b.id, b.districtId]));
  const stateIds = new Set(map.districts.map((d) => d.id));
  const lost = built.placements.filter((p) => placeState.get(p.placeId) !== p.stateId || !stateIds.has(p.stateId));
  // A stale build (the map changed since): refuse to show partial counts rather than hide anyone.
  if (lost.length) throw new Error(`The customer list was built against another India map (${lost.length} districts no longer match). Rebuild it.`);
  return built.placements;
}

export function projectCustomers(built: BuiltCustomers, map: GlobeManifest): CustomerManifest {
  const placements = placementsOn(built, map);
  const types: Record<string, number> = {};
  const states = map.districts.map((s) => {
    const mine = placements.filter((p) => p.stateId === s.id);
    const t: Record<string, number> = {};
    for (const p of mine) for (const c of p.customers) addType(t, c.type);
    return { id: s.id, count: mine.reduce((n, p) => n + p.customers.length, 0), types: t, districts: mine.length };
  });
  const places = placements.map((p) => {
    const t: Record<string, number> = {};
    for (const c of p.customers) {
      addType(t, c.type);
      addType(types, c.type);
    }
    return { id: p.placeId, stateId: p.stateId, count: p.customers.length, types: t };
  });
  return {
    lens: "customers",
    meta: {
      generatedAt: built.meta.generatedAt,
      fileName: built.meta.sheet.fileName,
      counts: {
        total: places.reduce((n, p) => n + p.count, 0),
        states: states.filter((s) => s.count > 0).length,
        districts: places.length,
        notes: built.notes.length,
      },
      types,
    },
    states,
    places,
  };
}

const copyEntity = (c: CustomerEntity): CustomerEntity => ({
  id: c.id,
  sourceRow: c.sourceRow,
  erpId: c.erpId,
  parentId: c.parentId,
  firm: c.firm,
  owner: c.owner,
  phone: c.phone,
  type: c.type,
  sheetDistrict: c.sheetDistrict,
  sheetBlock: c.sheetBlock,
  team: { stateHead: c.team.stateHead, rsmAsm: c.team.rsmAsm, soAso: c.team.soAso, meSe: c.team.meSe },
  dealerSales: c.dealerSales ? { dealerName: c.dealerSales.dealerName, volume: c.dealerSales.volume, period: c.dealerSales.period } : null,
  inNotes: c.inNotes,
});

/** One state's customers (`IS-…`), or the NB notes for India (`IN`); null for any other ID. Copied field by field. */
export function lookupCustomers(built: BuiltCustomers, map: GlobeManifest, id: string): CustomerPayload | null {
  const placements = placementsOn(built, map);
  if (id === INDIA_SCOPE) {
    return {
      scope: "india",
      dealerPeriod: built.meta.builtAgainst.dealerPeriod,
      notes: built.notes.map((n) => ({
        kind: n.kind,
        match: n.match,
        sameDistrict: n.sameDistrict,
        customers: n.customers.map((c) => ({ id: c.id, firm: c.firm, type: c.type, state: c.state, district: c.district, placeId: c.placeId })),
        dealers: n.dealers.map((d) => ({ id: d.id, name: d.name, district: d.district, block: d.block, volume: d.volume })),
      })),
    };
  }
  if (!map.districts.some((d) => d.id === id)) return null;
  return {
    scope: "state",
    stateId: id,
    places: placements.filter((p) => p.stateId === id).map((p) => ({ placeId: p.placeId, customers: p.customers.map(copyEntity) })),
  };
}
