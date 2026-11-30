import "server-only";

/**
 * The dealer list's EMPLOYEE names are Primary Sales Officers: each one works, as PRIMARY, every block where they have a
 * dealer (the user's rule, 2026-11-24). This adds to the team list whatever that rule needs and nothing else: nobody is
 * removed, no role is taken away, and someone already Primary in a block is left as they are. A Primary slot written
 * "Vacant" in that block is filled first; otherwise the person gets the block's next Primary slot.
 *
 * Only places of the shared map count. A dealer in a town without an outline, or with a block still to confirm, has no
 * block of the sales team to work in, so it adds nobody. Pure (scripts/globe/dealer-primaries.mts saves the result).
 */

import type { BuiltNetwork } from "../lenses/network-server-types.ts";
import type { Roster } from "./roster.server.ts";

export interface PrimaryAddition {
  blockId: string;
  name: string;
  /** Their dealers in that block. */
  dealers: number;
  /** True when it filled a Primary slot written "Vacant". */
  filledVacancy: boolean;
}

export interface DealerPrimaries {
  roster: Roster;
  added: PrimaryAddition[];
  /** (block, person) pairs already Primary there. */
  alreadyPrimary: number;
  /** Dealers with a name that is in no block of the sales team (towns, blocks to confirm, places not in the roster). */
  noBlock: number;
}

export function dealerPrimaries(roster: Roster, built: BuiltNetwork): DealerPrimaries {
  const towns = new Set(built.towns.map((t) => t.id));
  const next: Roster = { ...roster };
  const added: PrimaryAddition[] = [];
  let alreadyPrimary = 0;
  let noBlock = built.toConfirm.reduce((n, h) => n + h.entities.filter((e) => e.employee).length, 0);

  for (const placement of [...built.placements].sort((a, b) => a.placeId.localeCompare(b.placeId))) {
    const named = placement.entities.filter((e) => e.employee);
    if (towns.has(placement.placeId) || !next[placement.placeId]) {
      noBlock += named.length;
      continue;
    }
    // Each person once per block: most dealers first, then by name, so slots are given in a stable order.
    const dealers = new Map<string, { name: string; count: number }>();
    for (const e of named) {
      const key = e.employee!.toLowerCase();
      dealers.set(key, { name: e.employee!, count: (dealers.get(key)?.count ?? 0) + 1 });
    }
    for (const { name, count } of [...dealers.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))) {
      const rows = next[placement.placeId];
      const people = rows.flatMap((r) => r.people);
      if (people.some((p) => p.role === "PRIMARY" && !p.vacant && p.name?.toLowerCase() === name.toLowerCase())) {
        alreadyPrimary++;
        continue;
      }
      const vacantRow = rows.findIndex((r) => r.people.some((p) => p.role === "PRIMARY" && p.vacant));
      if (vacantRow >= 0) {
        const row = rows[vacantRow];
        const at = row.people.findIndex((p) => p.role === "PRIMARY" && p.vacant);
        const filled = { ...row, people: row.people.map((p, i) => (i === at ? { ...p, name, vacant: false } : p)) };
        next[placement.placeId] = rows.map((r, i) => (i === vacantRow ? filled : r));
        added.push({ blockId: placement.placeId, name, dealers: count, filledVacancy: true });
        continue;
      }
      // The block's first row (a new one when the block has no row yet, as roster.server.ts addPerson does).
      const first = rows[0] ?? { unitId: `TU-M-${placement.placeId}`, blockLabel: "", territory: "Added in TerritoryIQ", people: [], namedPeople: 0 };
      const slot = first.people.filter((p) => p.role === "PRIMARY").reduce((n, p) => Math.max(n, p.slot), 0) + 1;
      next[placement.placeId] = [{ ...first, people: [...first.people, { role: "PRIMARY", slot, name, vacant: false }] }, ...rows.slice(1)];
      added.push({ blockId: placement.placeId, name, dealers: count, filledVacancy: false });
    }
  }
  return { roster: next, added, alreadyPrimary, noBlock };
}
