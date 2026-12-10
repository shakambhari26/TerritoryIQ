/**
 * Turns a network lens's built file (names) into what the app may use, against the shared places and the team in
 * force. Pure: no file access, so the tests drive it with synthetic data. Used by network.server.ts only.
 *
 *   projectNetwork(...)   the page's NetworkManifest: counts and volumes, built field by field. No names.
 *   lookupNetwork(...)    one district's names (or the whole state's people summary) for POST /api/globe/dealers.
 *
 * A placement whose place is no longer on the map (the sales build changed since this lens was built) is never dropped:
 * its entities are held in their district as "block to confirm", with that reason, so every row stays counted.
 */

import type { BuiltEntity, BuiltNetwork } from "./network-server-types.ts";
import type { HeldEntity, NetworkDistrict, NetworkEntity, NetworkManifest, NetworkPayload, NetworkPerson, TeamLink } from "./network-types.ts";
import type { GlobeManifest } from "../types.ts";
import { DEALER_LENS } from "./registry.ts";

/**
 * Who is in the team in force, and where: lower-cased name → their name, roles, and the place IDs they work in. Built
 * from the team's rows by network.server.ts (the only lens module that reads them).
 */
export type TeamIndex = Map<string, { name: string; roles: Set<string>; places: Set<string> }>;

const round = (n: number) => Math.round(n * 100) / 100;

interface Normalised {
  /** Map place ID or town ID → entities, for every place that is still valid. */
  placed: Array<{ placeId: string; districtId: string; town: boolean; entities: BuiltEntity[] }>;
  held: Array<{ districtId: string; reason: string; entities: BuiltEntity[] }>;
  hasVolume: boolean;
  /** Number of month columns (0 when the sheet has none). */
  months: number;
}

function normalise(built: BuiltNetwork, places: GlobeManifest): Normalised {
  const placeDistrict = new Map(places.blocks.map((b) => [b.id, b.districtId]));
  const townIds = new Set(built.towns.map((t) => t.id));
  const districtIds = new Set(places.districts.map((d) => d.id));
  const placed: Normalised["placed"] = [];
  const held: Normalised["held"] = built.toConfirm.filter((h) => districtIds.has(h.districtId)).map((h) => ({ districtId: h.districtId, reason: h.reason, entities: h.entities }));
  for (const p of built.placements) {
    const town = townIds.has(p.placeId);
    const onMap = !town && placeDistrict.get(p.placeId) === p.districtId;
    if ((town || onMap) && districtIds.has(p.districtId)) placed.push({ placeId: p.placeId, districtId: p.districtId, town, entities: p.entities });
    else if (districtIds.has(p.districtId)) held.push({ districtId: p.districtId, reason: "its place is no longer on the map: rebuild this lens after the map changed", entities: p.entities });
  }
  return { placed, held, hasVolume: built.meta.sheet.period !== null, months: built.meta.sheet.months.length };
}

function linkOf(employee: string | null, placeId: string | null, districtPlaces: ReadonlySet<string>, team: TeamIndex): TeamLink | null {
  if (!employee) return null;
  const person = team.get(employee.toLowerCase());
  if (!person) return "not-in-team";
  if (placeId) return person.places.has(placeId) ? "here" : "elsewhere";
  // A town or a block still to confirm: "here" when the person works anywhere in that district.
  for (const id of person.places) if (districtPlaces.has(id)) return "here";
  return "elsewhere";
}

/** Month-by-month sums of `entities`, or null when the sheet has no month columns. */
function sumMonths(entities: ReadonlyArray<{ monthly: number[] | null }>, months: number): number[] | null {
  if (!months) return null;
  const out = new Array<number>(months).fill(0);
  for (const e of entities) for (let i = 0; i < months; i++) out[i] += e.monthly?.[i] ?? 0;
  return out.map(round);
}

/** The partner type of one built entity: its own, or the lens default when the sheet has no type column. */
const typeOf = (e: BuiltEntity, defaultType: string) => e.type?.trim() || defaultType;

export function projectNetwork(built: BuiltNetwork, places: GlobeManifest, team: TeamIndex, defaultType: string = DEALER_LENS.defaultType): NetworkManifest {
  const { placed, held, hasVolume, months } = normalise(built, places);
  const sum = (entities: readonly BuiltEntity[]) => (hasVolume ? round(entities.reduce((n, e) => n + (e.volume ?? 0), 0)) : null);
  const monthly = (entities: readonly BuiltEntity[]) => sumMonths(entities, months);
  const districtPlaces = new Map<string, Set<string>>(places.districts.map((d) => [d.id, new Set<string>()]));
  for (const b of places.blocks) if (b.districtId) districtPlaces.get(b.districtId)?.add(b.id);

  const onPlaces = placed.filter((p) => !p.town);
  const inTowns = placed.filter((p) => p.town);
  const districts: NetworkDistrict[] = places.districts.map((d) => {
    const mine = placed.filter((p) => p.districtId === d.id);
    const heldHere = held.filter((h) => h.districtId === d.id);
    const entities = [...mine.flatMap((p) => p.entities), ...heldHere.flatMap((h) => h.entities)];
    return {
      id: d.id,
      count: entities.length,
      volume: sum(entities),
      monthly: monthly(entities),
      places: districtPlaces.get(d.id)?.size ?? 0,
      covered: new Set(mine.filter((p) => !p.town).map((p) => p.placeId)).size,
      toConfirm: heldHere.reduce((n, h) => n + h.entities.length, 0),
    };
  });

  // How the primary-sales names link to the team in force.
  const employees = { inTeam: 0, notInTeam: 0, notGiven: 0, people: 0, peopleNotInTeam: 0 };
  const names = new Map<string, boolean>();
  const tally = (e: BuiltEntity) => {
    if (!e.employee) return void employees.notGiven++;
    const inTeam = team.has(e.employee.toLowerCase());
    if (inTeam) employees.inTeam++;
    else employees.notInTeam++;
    names.set(e.employee.toLowerCase(), inTeam);
  };
  for (const p of placed) p.entities.forEach(tally);
  for (const h of held) h.entities.forEach(tally);
  employees.people = names.size;
  employees.peopleNotInTeam = [...names.values()].filter((v) => !v).length;

  const all = [...placed.flatMap((p) => p.entities), ...held.flatMap((h) => h.entities)];
  const types: Record<string, number> = {};
  for (const e of all) types[typeOf(e, defaultType)] = (types[typeOf(e, defaultType)] ?? 0) + 1;
  const coveredPlaces = new Set(onPlaces.map((p) => p.placeId)).size;
  return {
    lens: built.meta.lens,
    meta: {
      generatedAt: built.meta.generatedAt,
      period: built.meta.sheet.period,
      months: [...built.meta.sheet.months],
      fy: [...built.meta.sheet.fy],
      fileName: built.meta.sheet.fileName,
      types,
      counts: {
        total: all.length,
        onPlaces: onPlaces.reduce((n, p) => n + p.entities.length, 0),
        inTowns: inTowns.reduce((n, p) => n + p.entities.length, 0),
        toConfirm: held.reduce((n, h) => n + h.entities.length, 0),
        places: places.blocks.length,
        covered: coveredPlaces,
      },
      volume: sum(all),
      monthly: monthly(all),
      employees,
    },
    places: onPlaces.map((p) => ({ id: p.placeId, count: p.entities.length, volume: sum(p.entities), monthly: monthly(p.entities) })),
    towns: inTowns.map((p) => {
      const town = built.towns.find((t) => t.id === p.placeId)!;
      return { id: town.id, name: town.name, districtId: town.districtId, note: town.note, count: p.entities.length, volume: sum(p.entities), monthly: monthly(p.entities) };
    }),
    districts,
  };
}

/**
 * The names for one district (`districtId`), or the state's people summary and every block still to confirm
 * (`stateId`). Null for an ID that is neither. Entities are copied field by field.
 */
export function lookupNetwork(built: BuiltNetwork, places: GlobeManifest, team: TeamIndex, id: string, defaultType: string = DEALER_LENS.defaultType): NetworkPayload | null {
  const isState = id === places.state.id;
  if (!isState && !places.districts.some((d) => d.id === id)) return null;
  const { placed, held, hasVolume, months } = normalise(built, places);
  const districtPlaces = new Map<string, Set<string>>(places.districts.map((d) => [d.id, new Set<string>()]));
  for (const b of places.blocks) if (b.districtId) districtPlaces.get(b.districtId)?.add(b.id);
  const townIds = new Set(built.towns.map((t) => t.id));

  const entityOf = (e: BuiltEntity, placeId: string | null, districtId: string): NetworkEntity => {
    const link = linkOf(e.employee, placeId && !townIds.has(placeId) ? placeId : null, districtPlaces.get(districtId) ?? new Set(), team);
    return {
      id: e.id,
      name: e.name,
      type: typeOf(e, defaultType),
      volume: hasVolume ? e.volume : null,
      monthly: months && e.monthly ? [...e.monthly] : null,
      employee: e.employee && link ? { name: team.get(e.employee.toLowerCase())?.name ?? e.employee, link } : null,
      parent: e.parent ?? null,
      sheetBlock: e.sheetBlock,
    };
  };
  const heldOf = (h: Normalised["held"][number]): HeldEntity[] => h.entities.map((e) => ({ ...entityOf(e, null, h.districtId), districtId: h.districtId, reason: h.reason }));

  const scopePlaced = isState ? placed : placed.filter((p) => p.districtId === id);
  const scopeHeld = isState ? held : held.filter((h) => h.districtId === id);

  // People: each primary-sales name with the entities the sheet gives them, in this scope.
  const people = new Map<string, NetworkPerson & { districts: Set<string> }>();
  const addPerson = (entity: NetworkEntity, districtId: string) => {
    if (!entity.employee) return;
    const key = entity.employee.name.toLowerCase();
    const member = team.get(key);
    const person = people.get(key) ?? {
      name: entity.employee.name,
      inTeam: Boolean(member),
      roles: member ? [...member.roles].sort() : [],
      count: 0,
      volume: hasVolume ? 0 : null,
      monthly: months ? new Array<number>(months).fill(0) : null,
      outside: 0,
      districtIds: [],
      districts: new Set<string>(),
    };
    person.count++;
    if (person.volume !== null) person.volume = round(person.volume + (entity.volume ?? 0));
    if (person.monthly) person.monthly = person.monthly.map((v, i) => round(v + (entity.monthly?.[i] ?? 0)));
    if (entity.employee.link === "elsewhere") person.outside++;
    person.districts.add(districtId);
    people.set(key, person);
  };

  const placesOut = scopePlaced.map((p) => {
    const entities = p.entities.map((e) => entityOf(e, p.placeId, p.districtId));
    entities.forEach((e) => addPerson(e, p.districtId));
    return { placeId: p.placeId, entities };
  });
  const toConfirm = scopeHeld.flatMap(heldOf);
  toConfirm.forEach((e) => addPerson(e, e.districtId));
  const peopleOut: NetworkPerson[] = [...people.values()]
    .map(({ districts, ...rest }) => ({ ...rest, districtIds: [...districts].sort() }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return isState ? { scope: "state", people: peopleOut, toConfirm } : { scope: "district", districtId: id, places: placesOut, toConfirm, people: peopleOut };
}
