import { readFile } from "node:fs/promises";
import type {
  ManagerSlot,
  SalesTerritory,
  StaffRole,
  StaffSlot,
  TerritoryUnit,
  UnitFlag,
} from "../../src/features/territory/types.ts";
import { readFirstSheet, readSheets, type SheetRow } from "./xlsx.ts";

/**
 * Reads the team sheet (read-only) into territory units. Two layouts are understood:
 *
 *   area-mapping   `AREA MAPPING.xlsx`: first sheet, header in row 1, columns DISTRICT, BLOCK, ASM, PRIMARY ×3,
 *                  SECONDARY ×5, DSO ×3, read by position because header texts repeat.
 *   designation    `District_Person_Designation_Block_Mapping.xlsx`: the block-by-block sheet ("Dump"), header row
 *                  with "District" and "Name of Block", then one column per post (ASM Team 1, PRIMARY Sales Team 2,
 *                  GM 1, AGM, Manager-Secondary, ...). Columns are found by their header text, so a column that moves
 *                  is still read correctly and a column this reader does not know stops the read with its name.
 *                  Its other sheets ("Person wise Mapping", "District wise Mapping") are read too, for cross-checks.
 *
 * Cell text is never altered, except that slot values are trimmed for display; the DISTRICT label is carried verbatim
 * as the sales-territory label. Working roles go to `slots`; managers (GM, DGM, AGM, Consultant, ...) to `managers`.
 */

type Post = { kind: "work"; role: StaffRole; slot: number } | { kind: "manager"; role: string; slot: number };

const AREA_MAPPING_COLUMNS: ReadonlyArray<{ letter: string; header: string; post: Post | null }> = [
  { letter: "A", header: "DISTRICT", post: null },
  { letter: "B", header: "BLOCK", post: null },
  { letter: "C", header: "ASM", post: { kind: "work", role: "ASM", slot: 1 } },
  { letter: "D", header: "PRIMARY", post: { kind: "work", role: "PRIMARY", slot: 1 } },
  { letter: "E", header: "PRIMARY", post: { kind: "work", role: "PRIMARY", slot: 2 } },
  { letter: "F", header: "PRIMARY", post: { kind: "work", role: "PRIMARY", slot: 3 } },
  { letter: "G", header: "SECONDARY", post: { kind: "work", role: "SECONDARY", slot: 1 } },
  { letter: "H", header: "SECONDARY", post: { kind: "work", role: "SECONDARY", slot: 2 } },
  { letter: "I", header: "SECONDARY", post: { kind: "work", role: "SECONDARY", slot: 3 } },
  { letter: "J", header: "SECONDARY", post: { kind: "work", role: "SECONDARY", slot: 4 } },
  { letter: "K", header: "SECONDARY", post: { kind: "work", role: "SECONDARY", slot: 5 } },
  { letter: "L", header: "DSO", post: { kind: "work", role: "DSO", slot: 1 } },
  { letter: "M", header: "DSO", post: { kind: "work", role: "DSO", slot: 2 } },
  { letter: "N", header: "DSO", post: { kind: "work", role: "DSO", slot: 3 } },
];

/** Header text, letters and digits only, lower case: "Dy Manager- Secondary" → "dymanagersecondary". */
const headerKey = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The designation layout's post columns, by header key. Manager role keys are MANAGER_ROLES in features/globe/staffing.ts. */
function designationPost(key: string): Post | null | undefined {
  const numbered = (pattern: RegExp) => Number(pattern.exec(key)?.[1] ?? 0);
  if (/^asmteam\d$/.test(key)) return { kind: "work", role: "ASM", slot: numbered(/(\d)$/) };
  if (/^primarysalesteam\d$/.test(key)) return { kind: "work", role: "PRIMARY", slot: numbered(/(\d)$/) };
  if (/^secondarysalesteam\d$/.test(key)) return { kind: "work", role: "SECONDARY", slot: numbered(/(\d)$/) };
  if (/^dsoteam\d$/.test(key)) return { kind: "work", role: "DSO", slot: numbered(/(\d)$/) };
  if (/^gm\d$/.test(key)) return { kind: "manager", role: "GM", slot: numbered(/(\d)$/) };
  const manager: Record<string, string> = {
    consultantadvisor: "CONSULTANT",
    snrdgm: "SR_DGM",
    srdgm: "SR_DGM",
    dgm: "DGM",
    agm: "AGM",
    snrmanager: "SR_MANAGER",
    srmanager: "SR_MANAGER",
    snrasm: "SR_ASM",
    srasm: "SR_ASM",
    managerprimary: "MANAGER_PRIMARY",
    deputymanagerprimary: "DY_MANAGER_PRIMARY",
    dymanagerprimary: "DY_MANAGER_PRIMARY",
    managersecondary: "MANAGER_SECONDARY",
    deputymanagersecondary: "DY_MANAGER_SECONDARY",
    dymanagersecondary: "DY_MANAGER_SECONDARY",
  };
  if (manager[key]) return { kind: "manager", role: manager[key], slot: 1 };
  // Known columns that are not posts.
  if (["sl", "district", "nameofblock", "noofteammembersinblock"].includes(key)) return null;
  return undefined;
}

const NBSP = String.fromCharCode(0x00a0);
const EN_DASH = String.fromCharCode(0x2013);

/** A row of the "Person wise Mapping" sheet: one person in one district, with the blocks it lists for them. */
export interface PersonSheetRow {
  sourceRow: number;
  territory: string;
  name: string;
  designation: string;
  blockCount: number;
  blocks: string[];
}

/** A row of the "District wise Mapping" sheet: its block and team-member totals for one district. */
export interface DistrictSheetRow {
  sourceRow: number;
  territory: string;
  blocks: number;
  members: number;
}

export interface WorkbookRead {
  layout: "area-mapping" | "designation";
  /** The worksheet the units were read from. */
  sheetName: string;
  salesTerritories: SalesTerritory[];
  units: TerritoryUnit[];
  /** The sheet's own "No. of Team Members in Block" per unit ID (designation layout only), for a cross-check. */
  memberCounts: Record<string, number>;
  /** The "Person wise Mapping" sheet, when the workbook has one. */
  personRows: PersonSheetRow[];
  /** The "District wise Mapping" sheet, when the workbook has one. */
  districtRows: DistrictSheetRow[];
  /** Counts used for cross-checks against the Phase 0B inventory. */
  stats: {
    dataRows: number;
    vacantCells: number;
    whitespaceOnlyCells: number;
    namedSlots: number;
    distinctNames: number;
  };
}

const pad = (n: number, width: number) => String(n).padStart(width, "0");

export async function readWorkbook(file: string): Promise<WorkbookRead> {
  return parseWorkbook(await readFile(file));
}

/** The same, from the bytes of an .xlsx file (an upload). Throws with a plain message if the sheet is neither layout. */
export function parseWorkbook(bytes: Buffer): WorkbookRead {
  const sheets = readSheets(bytes);
  const findHeader = (rows: SheetRow[]) => rows.filter((r) => r.row <= 5).find((r) => Object.values(r.cells).some((v) => headerKey(v) === "nameofblock"));
  const designation =
    sheets.find((s) => headerKey(s.name) === "dump" && findHeader(s.rows)) ?? sheets.find((s) => findHeader(s.rows));
  if (designation) return parseDesignation(designation.name, designation.rows, findHeader(designation.rows)!, sheets);
  return parseAreaMapping(readFirstSheet(bytes));
}

function parseAreaMapping(rows: SheetRow[]): WorkbookRead {
  const header = rows.find((r) => r.row === 1);
  if (!header) throw new Error("Workbook has no header row");
  for (const column of AREA_MAPPING_COLUMNS) {
    const actual = (header.cells[column.letter] ?? "").trim();
    if (actual !== column.header) {
      throw new Error(`Unexpected header in column ${column.letter}: "${actual}" (expected "${column.header}")`);
    }
  }
  const posts = AREA_MAPPING_COLUMNS.filter((c) => c.post).map((c) => ({ letter: c.letter, post: c.post! }));
  return readUnits("area-mapping", "Sheet1", rows.filter((r) => r.row > 1), "A", "B", posts, null, [], []);
}

function parseDesignation(sheetName: string, rows: SheetRow[], header: SheetRow, sheets: ReturnType<typeof readSheets>): WorkbookRead {
  let district = "";
  let block = "";
  let count: string | null = null;
  const posts: Array<{ letter: string; post: Post }> = [];
  for (const [letter, text] of Object.entries(header.cells)) {
    const key = headerKey(text);
    if (!key) continue;
    if (key === "district") district = letter;
    else if (key === "nameofblock") block = letter;
    else if (key === "noofteammembersinblock") count = letter;
    const post = designationPost(key);
    if (post === undefined) throw new Error(`Sheet "${sheetName}" has a column this app does not know: "${text.trim()}" (column ${letter})`);
    if (post) posts.push({ letter, post });
  }
  if (!district || !block) throw new Error(`Sheet "${sheetName}" needs a "District" and a "Name of Block" column`);
  if (!posts.some((p) => p.post.kind === "work")) throw new Error(`Sheet "${sheetName}" has no ASM, Primary, Secondary or DSO column`);
  const seen = new Set<string>();
  for (const { post } of posts) {
    const key = `${post.role}:${post.slot}`;
    if (seen.has(key)) throw new Error(`Sheet "${sheetName}" has two columns for ${post.role} ${post.slot}`);
    seen.add(key);
  }
  return readUnits("designation", sheetName, rows.filter((r) => r.row > header.row), district, block, posts, count, personSheet(sheets), districtSheet(sheets));
}

function readUnits(
  layout: WorkbookRead["layout"],
  sheetName: string,
  rows: SheetRow[],
  districtColumn: string,
  blockColumn: string,
  posts: ReadonlyArray<{ letter: string; post: Post }>,
  countColumn: string | null,
  personRows: PersonSheetRow[],
  districtRows: DistrictSheetRow[],
): WorkbookRead {
  const dataRows = rows.sort((a, b) => a.row - b.row);
  const territoryByLabel = new Map<string, SalesTerritory>();
  const units: TerritoryUnit[] = [];
  const memberCounts: Record<string, number> = {};
  const names = new Set<string>();
  let vacantCells = 0;
  let whitespaceOnlyCells = 0;
  let namedSlots = 0;

  for (const row of dataRows) {
    const label = row.cells[districtColumn] ?? "";
    const blockLabel = row.cells[blockColumn] ?? "";
    if (label.trim() === "" && blockLabel.trim() === "" && layout === "designation") continue;
    if (label.trim() === "" || blockLabel.trim() === "") {
      throw new Error(`Row ${row.row} has a blank DISTRICT or BLOCK cell`);
    }

    let territory = territoryByLabel.get(label);
    if (!territory) {
      territory = { id: `ST-${pad(territoryByLabel.size + 1, 2)}`, label, unitIds: [] };
      territoryByLabel.set(label, territory);
    }

    const id = `TU-${pad(units.length + 1, 3)}`;
    const slots: StaffSlot[] = [];
    const managers: ManagerSlot[] = [];
    const flags = new Set<UnitFlag>();

    for (const { letter, post } of posts) {
      const raw = row.cells[letter];
      if (raw === undefined) continue;
      const trimmed = raw.replaceAll(NBSP, " ").trim();
      if (trimmed === "") {
        // Stored with no visible text (an empty or whitespace-only string): blank, never vacant.
        whitespaceOnlyCells++;
        flags.add("whitespace-only-cells");
        continue;
      }
      if (/^vacant$/i.test(trimmed)) {
        vacantCells++;
        if (post.kind === "work") slots.push({ role: post.role, slot: post.slot, status: "vacant", names: [] });
        else managers.push({ role: post.role, slot: post.slot, status: "vacant", names: [] });
        continue;
      }
      const people =
        post.kind === "work" && post.role === "ASM"
          ? trimmed.split("/").map((part) => part.trim()).filter((part) => part.length > 0)
          : [trimmed];
      if (people.length > 1) flags.add("asm-two-names");
      namedSlots++;
      for (const person of people) names.add(person.replace(/\s+/g, " ").toLowerCase());
      if (post.kind === "work") slots.push({ role: post.role, slot: post.slot, status: "named", names: people });
      else managers.push({ role: post.role, slot: post.slot, status: "named", names: people });
    }

    if (blockLabel.includes(EN_DASH)) flags.add("label-en-dash");
    if (blockLabel.includes(NBSP)) flags.add("label-nbsp");
    if (countColumn !== null && /^\d+$/.test((row.cells[countColumn] ?? "").trim())) memberCounts[id] = Number(row.cells[countColumn]);

    units.push({
      id,
      sourceRow: row.row,
      salesTerritoryId: territory.id,
      blockLabel,
      slots,
      ...(layout === "designation" ? { managers } : {}),
      flags: [...flags],
    });
    territory.unitIds.push(id);
  }

  return {
    layout,
    sheetName,
    salesTerritories: [...territoryByLabel.values()],
    units,
    memberCounts,
    personRows,
    districtRows,
    stats: {
      dataRows: units.length,
      vacantCells,
      whitespaceOnlyCells,
      namedSlots,
      distinctNames: names.size,
    },
  };
}

/** Finds a sheet whose header row (within its first five rows) has every one of `keys`; returns it with its columns. */
function sheetWith(sheets: ReturnType<typeof readSheets>, keys: string[]) {
  for (const sheet of sheets) {
    const header = sheet.rows.filter((r) => r.row <= 5).find((r) => keys.every((k) => Object.values(r.cells).some((v) => headerKey(v) === k)));
    if (!header) continue;
    const column = (key: string) => Object.entries(header.cells).find(([, v]) => headerKey(v) === key)?.[0] ?? "";
    return { rows: sheet.rows.filter((r) => r.row > header.row), column };
  }
  return null;
}

function personSheet(sheets: ReturnType<typeof readSheets>): PersonSheetRow[] {
  const found = sheetWith(sheets, ["sl", "district", "nameofperson", "designation", "namesofblocks"]);
  if (!found) return [];
  const [sl, district, name, designation, blocks, count] = ["sl", "district", "nameofperson", "designation", "namesofblocks", "countofblockallotted"].map(found.column);
  // Numbered rows only: the sheet's "Total" row has no number.
  return found.rows
    .filter((r) => /^\d+$/.test((r.cells[sl] ?? "").trim()) && (r.cells[district] ?? "").trim() && (r.cells[name] ?? "").trim())
    .map((r) => ({
      sourceRow: r.row,
      territory: r.cells[district]!,
      name: r.cells[name]!,
      designation: (r.cells[designation] ?? "").trim(),
      blockCount: count ? Number(r.cells[count] ?? 0) : 0,
      blocks: (r.cells[blocks] ?? "").split(",").map((b) => b.trim()).filter(Boolean),
    }));
}

function districtSheet(sheets: ReturnType<typeof readSheets>): DistrictSheetRow[] {
  const found = sheetWith(sheets, ["sl", "district", "totalnoofblock", "totalnoofteammembers"]);
  if (!found) return [];
  const [sl, district, blocks, members] = ["sl", "district", "totalnoofblock", "totalnoofteammembers"].map(found.column);
  // Numbered rows only: the sheet's own total rows ("Sum of District Counts", "Overall Unique") have no number.
  return found.rows
    .filter((r) => /^\d+$/.test((r.cells[sl] ?? "").trim()) && /^\d+$/.test((r.cells[blocks] ?? "").trim()))
    .map((r) => ({ sourceRow: r.row, territory: r.cells[district] ?? "", blocks: Number(r.cells[blocks]), members: Number(r.cells[members] ?? 0) }));
}
