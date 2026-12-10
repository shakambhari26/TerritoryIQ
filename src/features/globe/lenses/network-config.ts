/**
 * The shape of a network lens's reviewed rules: how its sheet's columns are read, and how each hand-typed
 * "DISTRICT | BLOCK" pair lands on a place of the shared map. Read by scripts/globe/build-network.mts. Types only.
 *
 * A row is placed by exactly one of, in this order:
 *   1. toConfirm  the row cannot be placed from the data (two candidate blocks, or a likely typo). It stays in its
 *                 district, counted there and listed as "block to confirm", until someone adds a rule for it.
 *   2. towns      a municipal town the map has no outline for. Shown in its district as a town, never given a shape.
 *   3. aliases    a reviewed spelling, a locality inside a block (with its evidence), or a block that lies in another
 *                 district than the sheet says ("moved": the only way a row changes district).
 *   4. automatic  the block label matches exactly one place in the row's own district (sheet-clean.ts matchKey).
 * The build fails on any row that none of these place, on a rule that matches no row, and on a rule that moves a row
 * to another district without saying so.
 */

export interface SheetColumns {
  district: string;
  block: string;
  name: string;
  status?: string;
  employee?: string;
  fy?: string;
  /** The business the row buys from (a retailer's dealer). Shown with the row, never linked to the team. */
  parent?: string;
}

export interface NetworkSheetSpec {
  /** File name under data-source/. */
  file: string;
  /** The worksheet (tab) to read; the first one when absent. */
  sheetName?: string;
  /** The row holding the column headers (1 when absent); rows above it (a title, a totals line) are not read. */
  headerRow?: number;
  /** Header text of each column (row 1, matched after trimming and upper-casing). */
  columns: SheetColumns;
  /**
   * Sales columns, one per month, whose header is the month's name ("APR", "JUNE", "SEPTEMBER"). They must be
   * consecutive months in sheet order; a blank cell is 0. A row's sales for the period is the sum of its months.
   */
  monthHeader?: RegExp | "excel-date";
  /**
   * A column holding each row's total for the period ("APR-NOV"). Not read as data: the build fails on any row whose
   * months do not add up to it, so a sheet whose total and months disagree is never shown.
   */
  totalHeader?: string;
  /** Headers deliberately not read (phone numbers, proprietors' names), so they are never mistaken for a missed column. */
  notRead?: readonly string[];
  /**
   * Headers the sheet leaves blank, given by the sheet's owner: column letter → header text. Applied only while that
   * cell is blank; the build fails once the sheet writes a different header there, and on a rule for an empty column.
   */
  blankHeaders?: Readonly<Record<string, { header: string; note: string }>>;
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"] as const;

/** The calendar month (0 = January) a month header names, or null. Accepts short and full names ("SEPT", "JUNE"). */
export function monthOfHeader(header: string): number | null {
  const h = header.replace(/[\s.]+/g, "").toUpperCase();
  const i = MONTHS.findIndex((m) => h.startsWith(m));
  if (i < 0) return null;
  const full = ["JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"][i];
  return full.startsWith(h) || h === "SEPT" ? i : null;
}

/**
 * The calendar month (0 = January) of a header that Excel stores as a date (a number of days since 1899-12-30, e.g.
 * 46113 for 1 Apr 2026, shown as "Apr-26"), or null when the header is not such a date.
 */
export function monthOfExcelDate(header: string): { month: number; year: number } | null {
  if (!/^\d{5}(\.0+)?$/.test(header)) return null;
  const days = Number(header);
  if (days < 36526 || days > 73051) return null; // 2000..2099
  const date = new Date(Date.UTC(1899, 11, 30) + days * 86_400_000);
  return { month: date.getUTCMonth(), year: date.getUTCFullYear() };
}

/** "Apr", "May", ... for a calendar month (0 = January). */
export const monthLabel = (month: number) => MONTHS[month][0] + MONTHS[month].slice(1).toLowerCase();

export type AliasKind = "spelling" | "locality" | "moved" | "municipal";

export interface PlaceAlias {
  /** The place's name on the map, exactly as the map shows it. */
  place: string;
  /** The administrative district the place is in, when it is not the sheet's district (kind "moved"). */
  district?: string;
  kind: AliasKind;
  note: string;
}

export interface TownRule {
  /** Stable number: the town's ID is `GT-<id>`. Never reuse a number. */
  id: number;
  name: string;
  district: string;
  note: string;
}

export interface PlaceRules {
  /** Sheet DISTRICT label → administrative district name, as on the map. */
  districts: Readonly<Record<string, string>>;
  aliases: Readonly<Record<string, PlaceAlias>>;
  towns: Readonly<Record<string, TownRule>>;
  /** Rows that cannot be placed from the data; the value says what is unclear. */
  toConfirm: Readonly<Record<string, string>>;
}

export interface EmployeeRules {
  /** Sheet spelling (upper case, spaces collapsed) → the name as the area-mapping (team) sheet writes it. */
  aliases: Readonly<Record<string, string>>;
  /** Values that mean "no name given". */
  placeholders: readonly string[];
}

export interface NetworkConfig {
  sheet: NetworkSheetSpec;
  places: PlaceRules;
  employees: EmployeeRules;
}

/** The key a rule is written under: the sheet's DISTRICT and BLOCK cells, trimmed, inner spaces collapsed. */
export const ruleKey = (district: string, block: string) => `${district.replace(/\s+/g, " ").trim()}|${block.replace(/\s+/g, " ").trim()}`;
