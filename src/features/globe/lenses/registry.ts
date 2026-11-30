/**
 * The globe's lenses: one map of West Bengal's places, seen through different business questions, and one map of India.
 *
 *   sales      the sales team (area-mapping sheet): who works where, and where to hire.
 *   dealers    the dealer network (dealer list sheet): how many dealers each place has, and where to add one.
 *   customers  the customer list (dealers and distributors across India), on its own map of India (CustomerLens).
 *
 * Every lens shares the same places (the district and block IDs and outlines built by scripts/globe/build-area-map.mts),
 * so switching lens keeps the camera and the selection: a block is the same block in every lens. A lens only brings its
 * own numbers, its map colours, its panel and its insights.
 *
 * Adding a lens (retailers, masons, engineers, ...) that is "a list of businesses or people, each in a district and
 * block": give it a sheet spec and place rules (see lenses/dealers.config.ts), build it with
 * `node scripts/globe/build-network.mts <id>`, and add an entry here with `kind: "network"`. The network lens UI, the
 * server projection and the map colours are shared; only the words change. Pure data: safe for client and server.
 */

export type LensId = "sales" | "dealers" | "customers";

interface LensBase {
  id: LensId;
  /** The switch label. */
  label: string;
  /** One line under the switch: the question this lens answers. */
  question: string;
  /** How to read the colours, in one sentence. */
  colourHint: string;
}

export interface TeamLens extends LensBase {
  kind: "team";
}

export interface NetworkLens extends LensBase {
  kind: "network";
  /** Built file under data/generated (server only: it holds names). */
  file: string;
  noun: { one: string; many: string };
  /** Who the entity is linked to in the team, as the sheet names the column. */
  employeeLabel: string;
  /** Pin colour on the map for one entity. */
  pinColour: string;
  /**
   * The partner type when the sheet has no type column ("Dealer" for the West Bengal dealer sheet). A sheet that mixes
   * types (dealers and distributors, later influencers) gives each row its own `type` in the built file instead.
   */
  defaultType: string;
  /** Tag and pin colour per partner type; anything else is grey. */
  typeColours: Record<string, string>;
}

/**
 * The customer list (dealers and distributors across India). Unlike the other lenses it has its own map: the states and
 * districts of India where the list has customers (india-overlay.json), so switching to it flies to India.
 */
export interface CustomerLens extends LensBase {
  kind: "customers";
  noun: { one: string; many: string };
  /** Pin colour per customer type as the sheet writes it; anything else is grey. */
  typeColours: Record<string, string>;
}

export type Lens = TeamLens | NetworkLens | CustomerLens;

/** One colour per partner type, the same in every lens, so a dealer looks the same in West Bengal and across India. */
export const PARTNER_TYPE_COLOURS: Record<string, string> = { Dealer: "#5b21b6", Distributor: "#0f766e" };

export const SALES_LENS: TeamLens = {
  id: "sales",
  kind: "team",
  label: "Sales team",
  question: "Who works where, and where to hire.",
  colourHint: "Red means few people: hire there.",
};

export const DEALER_LENS: NetworkLens = {
  id: "dealers",
  kind: "network",
  label: "Trade partners – West Bengal",
  question: "How many trade partners each place in West Bengal has, and where to add one.",
  colourHint: "Red means no trade partner yet: a gap to fill.",
  file: "dealers.json",
  noun: { one: "trade partner", many: "trade partners" },
  employeeLabel: "Primary sales",
  pinColour: "#5b21b6",
  defaultType: "Dealer",
  typeColours: PARTNER_TYPE_COLOURS,
};

export const CUSTOMER_LENS: CustomerLens = {
  id: "customers",
  kind: "customers",
  label: "Trade partners – Pan India",
  question: "Where the dealers and distributors are across India.",
  colourHint: "Darker means more trade partners.",
  noun: { one: "trade partner", many: "trade partners" },
  typeColours: PARTNER_TYPE_COLOURS,
};

export const OTHER_TYPE_COLOUR = "#64748b";

export const LENSES: readonly Lens[] = [SALES_LENS, DEALER_LENS, CUSTOMER_LENS];

/** Planned next, in this order, once their sheets exist. Not shown in the app until they are built. */
export const PLANNED_LENSES = ["retailers", "masons", "engineers"] as const;

export function lensById(id: LensId): Lens {
  return LENSES.find((l) => l.id === id) ?? SALES_LENS;
}

/** A `?lens=` value from the URL, or the sales team for anything else. */
export function parseLensId(value: unknown): LensId {
  return typeof value === "string" && LENSES.some((l) => l.id === value) ? (value as LensId) : "sales";
}

export const plural = (n: number, noun: { one: string; many: string }) => `${n.toLocaleString("en-IN")} ${n === 1 ? noun.one : noun.many}`;
