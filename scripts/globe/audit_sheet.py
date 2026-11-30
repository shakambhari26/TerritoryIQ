#!/usr/bin/env python3
"""
Independent audit: does the globe show exactly what the team sheet says, and nothing else?

This shares NO code with the app. It reads the .xlsx itself (Python standard library only: zipfile + XML) and checks
data/generated/globe-overlay.json against it, row by row and person by person. It exits 1 on any mismatch.

    python3 scripts/globe/audit_sheet.py [path/to/team-sheet.xlsx] [path/to/globe-overlay.json]

Two sheet layouts are read: AREA MAPPING.xlsx (first sheet, DISTRICT, BLOCK, ASM, PRIMARY x3, SECONDARY x5, DSO x3) and
District_Person_Designation_Block_Mapping.xlsx (its "Dump" sheet: District, Name of Block, one column per post with
managers such as GM, DGM, AGM). Managers must be on the globe like everyone else, but are never counted in a headcount.

What it checks
  1. Rows      every sheet row is on the globe exactly once, in its own row order, with its own DISTRICT label;
               the only row left out is the one outside West Bengal (Jharkhand-W).
  2. People    every name and every "vacant" in every row is shown in the same role and slot; nobody is added. A name
               may differ from the cell only by a cleaning this audit re-derives from the sheet itself (capitals and
               spaces, an accidentally doubled surname, a first name written alone that is the one full name in that
               territory starting with it, or one letter different from another spelling in that territory). Every
               such correction is printed.
  3. District  each row is shown in the district its DISTRICT column names. The only exceptions are the rows listed in
               MOVED_BY_OUTLINE here, and each must be a block with a real outline (map evidence).
  4. Counts    every headcount on the globe (per place, per district, the state total, roles, vacancies) is recounted
               from the rows and must match. Headcounts are the working team (ASM, Primary, Secondary, DSO) only.
               With the designation layout, each row's own "No. of Team Members in Block" must equal its filled posts.
  5. Nothing invented: a place or district with no sheet row has no people.
"""
import json
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
XLSX = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "data-source" / "District_Person_Designation_Block_Mapping.xlsx"
OVERLAY = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "data" / "generated" / "globe-overlay.json"

# The sheet's DISTRICT label -> the administrative district. Written out again here on purpose (not imported).
TERRITORY_DISTRICT = {
    "EAST MIDNAPORE": "Purba Medinipur", "WEST MIDNAPORE": "Paschim Medinipur", "JHARGRAM": "Jhargram",
    "WEST BURDWAN": "Paschim Bardhaman", "EAST BURDWAN": "Purba Bardhaman", "BANKURA": "Bankura", "PURULIA": "Purulia",
    "North 24 PGS": "North 24 Parganas", "Nadia": "Nadia", "South 24 PGS": "South 24 Parganas", "Howrah": "Howrah",
    "Hooghly": "Hooghly", "Birbhum": "Birbhum", "Murshidabad": "Murshidabad", "Alipurduar": "Alipurduar",
    "Coochbehar": "Cooch Behar", "Darjeeling": "Darjeeling", "Jalpaiguri": "Jalpaiguri", "UDP": "Uttar Dinajpur",
    "DDP": "Dakshin Dinajpur", "Malda": "Malda",
}
# Rows shown in another district because their block's real outline lies there. Nothing else may move.
MOVED_BY_OUTLINE = {
    "WEST MIDNAPORE|Binpur-I": "Jhargram", "WEST MIDNAPORE|Binpur-II": "Jhargram",
    "WEST BURDWAN|Ausgram-II": "Purba Bardhaman", "WEST BURDWAN|Galsi-W": "Purba Bardhaman",
    "Howrah|Jangipara": "Hooghly", "Howrah|Khanakul-I": "Hooghly", "Howrah|Khanakul-II": "Hooghly",
}
OUTSIDE_STATE = {"WEST BURDWAN|Jharkhand-W"}
ROLE_COLUMNS = [("C", "ASM", 1), ("D", "PRIMARY", 1), ("E", "PRIMARY", 2), ("F", "PRIMARY", 3), ("G", "SECONDARY", 1),
                ("H", "SECONDARY", 2), ("I", "SECONDARY", 3), ("J", "SECONDARY", 4), ("K", "SECONDARY", 5),
                ("L", "DSO", 1), ("M", "DSO", 2), ("N", "DSO", 3)]
# Designation layout: header text (letters and digits, lower case) -> (role, slot). Written out again here on purpose.
WORK = ("ASM", "PRIMARY", "SECONDARY", "DSO")
DESIGNATION_COLUMNS = {
    **{f"asmteam{n}": ("ASM", n) for n in range(1, 10)},
    **{f"primarysalesteam{n}": ("PRIMARY", n) for n in range(1, 10)},
    **{f"secondarysalesteam{n}": ("SECONDARY", n) for n in range(1, 10)},
    **{f"dsoteam{n}": ("DSO", n) for n in range(1, 10)},
    **{f"gm{n}": ("GM", n) for n in range(1, 10)},
    "consultantadvisor": ("CONSULTANT", 1), "snrdgm": ("SR_DGM", 1), "dgm": ("DGM", 1), "agm": ("AGM", 1),
    "snrasm": ("SR_ASM", 1), "snrmanager": ("SR_MANAGER", 1), "managerprimary": ("MANAGER_PRIMARY", 1),
    "deputymanagerprimary": ("DY_MANAGER_PRIMARY", 1), "managersecondary": ("MANAGER_SECONDARY", 1),
    "dymanagersecondary": ("DY_MANAGER_SECONDARY", 1),
}
NOT_POSTS = {"sl", "district", "nameofblock", "noofteammembersinblock"}
# One person written differently in two territories, confirmed by the user (2026-11-25). Nothing else may be merged.
REVIEWED_SAME_PERSON = {"kaushik sen": "koushik sen"}
NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
RNS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"

problems = []
def problem(text):
    problems.append(text)


# ------------------------------------------------------------------ read the sheet --
def read_sheets(path):
    """Every worksheet, by tab name, in tab order: {name: {row number: {column: text}}}."""
    with zipfile.ZipFile(path) as z:
        shared = []
        if "xl/sharedStrings.xml" in z.namelist():
            for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", NS):
                shared.append("".join(t.text or "" for t in si.iter(f"{{{NS['m']}}}t")))
        targets = {}
        rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
        for rel in rels:
            targets[rel.get("Id")] = rel.get("Target")
        out = {}
        for sh in ET.fromstring(z.read("xl/workbook.xml")).iter(f"{{{NS['m']}}}sheet"):
            target = re.sub(r"^/?(xl/)?", "", targets[sh.get(RNS)])
            out[sh.get("name")] = read_rows(ET.fromstring(z.read(f"xl/{target}")), shared)
    return out


def read_rows(sheet, shared):
    rows = {}
    for row in sheet.iter(f"{{{NS['m']}}}row"):
        cells = {}
        for c in row.findall("m:c", NS):
            col = re.match(r"[A-Z]+", c.get("r")).group(0)
            t = c.get("t")
            if t == "inlineStr":
                value = "".join(x.text or "" for x in c.iter(f"{{{NS['m']}}}t"))
            else:
                v = c.find("m:v", NS)
                if v is None:
                    continue
                value = shared[int(v.text)] if t == "s" else v.text
            cells[col] = value
        rows[int(row.get("r"))] = cells
    return rows


def clean(s):
    return re.sub(r"\s+", " ", (s or "").replace(" ", " ")).strip()


def fold(s):
    return clean(s).lower()


def letters_apart(a, b):
    """Edit distance, capped at 2."""
    if abs(len(a) - len(b)) > 1:
        return 2
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return min(prev[-1], 2)


def key_of(text):
    return re.sub(r"[^a-z0-9]", "", (text or "").lower())


sheets = read_sheets(XLSX)
# The designation layout: the "Dump" sheet (or any sheet) whose header row has "Name of Block".
layout, sheet, first_row, columns, district_col, block_col, count_col = None, None, 2, [], "A", "B", None
for name in sorted(sheets, key=lambda n: key_of(n) != "dump"):
    for r in sorted(k for k in sheets[name] if k <= 5):
        if any(key_of(v) == "nameofblock" for v in sheets[name][r].values()):
            layout, sheet, first_row = "designation", sheets[name], r + 1
            for col, text in sheets[name][r].items():
                k = key_of(text)
                if not k:
                    continue
                if k == "district":
                    district_col = col
                elif k == "nameofblock":
                    block_col = col
                elif k == "noofteammembersinblock":
                    count_col = col
                if k in DESIGNATION_COLUMNS:
                    columns.append((col, *DESIGNATION_COLUMNS[k]))
                elif k not in NOT_POSTS:
                    problem(f"sheet '{name}': unknown column '{text}' ({col})")
            break
    if layout:
        break
if not layout:
    layout, sheet, columns = "area-mapping", next(iter(sheets.values())), ROLE_COLUMNS
    header = sheet.get(1, {})
    expected_header = {"A": "DISTRICT", "B": "BLOCK", **{c: r for c, r, _ in ROLE_COLUMNS}}
    for col, name in expected_header.items():
        if clean(header.get(col)) != name:
            problem(f"header {col}: '{header.get(col)}' (expected {name})")

data_rows = []
for n in sorted(k for k in sheet if k >= first_row):
    cells = sheet[n]
    if not clean(cells.get(district_col)) and not clean(cells.get(block_col)):
        continue
    people = []
    for col, role, slot in columns:
        raw = clean(cells.get(col))
        if not raw:
            continue
        if raw.lower() == "vacant":
            people.append((role, slot, None))
            continue
        for part in (raw.split("/") if role == "ASM" else [raw]):
            if clean(part):
                people.append((role, slot, clean(part)))
    if count_col and re.fullmatch(r"\d+", clean(cells.get(count_col))) and int(clean(cells.get(count_col))) != len(people):
        problem(f"sheet row {n}: the sheet says {clean(cells.get(count_col))} team members, the row has {len(people)} filled posts")
    data_rows.append({"row": n, "territory": cells.get(district_col, ""), "label": clean(cells.get(block_col)), "people": people})

# Every name written in each territory: what a correction may legitimately resolve to.
names_in_territory = defaultdict(set)
for r in data_rows:
    for _, _, name in r["people"]:
        if name:
            names_in_territory[r["territory"]].add(fold(name))


def allowed_correction(raw, shown, territory):
    """Is `shown` a cleaning of `raw` that the sheet itself justifies? Returns the reason, or None."""
    a, b = fold(raw), fold(shown)
    if a == b:
        return "same"
    words = a.split(" ")
    if len(words) >= 3 and words[-1] == words[-2] and " ".join(words[:-1]) == b:
        return "doubled surname dropped"
    if REVIEWED_SAME_PERSON.get(a) == b:
        return "the same person in another territory (reviewed with the user)"
    pool = names_in_territory[territory]
    if " " not in a and b.startswith(a + " ") and b in pool:
        matches = [n for n in pool if n.startswith(a + " ")]
        if len(matches) == 1:
            return "first name written alone, the one full name in this territory starting with it"
    if letters_apart(a, b) == 1 and b in pool:
        return "one letter different from another spelling in this territory"
    return None


# ------------------------------------------------------------------ read the globe --
overlay = json.loads(OVERLAY.read_text())
district_name = {d["id"]: d["name"] for d in overlay["districts"]}
records = {}
for block in overlay["blocks"]:
    for rec in block.get("records", []):
        if rec["unitId"] in records:
            problem(f"{rec['unitId']} is on two places")
        records[rec["unitId"]] = (block, rec)

# ------------------------------------------------------------------ 1-3: row by row --
corrections = {}
entries = 0
seen_units = set()
for index, r in enumerate(data_rows):
    unit = f"TU-{index + 1:03d}"
    key = f"{r['territory']}|{r['label']}"
    where = f"sheet row {r['row']} ({r['territory']} / {r['label']})"
    if key in OUTSIDE_STATE:
        if unit in records:
            problem(f"{where} is outside West Bengal but is on the globe")
        continue
    if unit not in records:
        problem(f"{where} is not on the globe")
        continue
    seen_units.add(unit)
    block, rec = records[unit]
    if rec["territory"] != r["territory"]:
        problem(f"{where}: shown with territory '{rec['territory']}'")
    # 3. district
    shown = district_name.get(block["districtId"])
    want = MOVED_BY_OUTLINE.get(key, TERRITORY_DISTRICT.get(r["territory"]))
    if shown != want:
        problem(f"{where}: shown in {shown}, the sheet says {TERRITORY_DISTRICT.get(r['territory'])}")
    if key in MOVED_BY_OUTLINE and not block.get("geometry"):
        problem(f"{where}: moved to {shown} without an outline (no map evidence)")
    # 2. people, slot by slot
    want_people = sorted((role, slot, name) for role, slot, name in r["people"])
    got_people = sorted((p["role"], p["slot"], None if p["vacant"] else p["name"]) for p in rec["people"])
    if len(want_people) != len(got_people):
        problem(f"{where}: {len(want_people)} entries in the sheet, {len(got_people)} on the globe")
        continue
    by_slot = defaultdict(list)
    for role, slot, name in got_people:
        by_slot[(role, slot)].append(name)
    for role, slot, name in want_people:
        shown_names = by_slot[(role, slot)]
        if name is None:
            if None in shown_names:
                shown_names.remove(None)
                entries += 1
            else:
                problem(f"{where}: {role} {slot} is vacant in the sheet but not on the globe")
            continue
        match = next((s for s in shown_names if s is not None and allowed_correction(name, s, r["territory"])), None)
        if match is None:
            problem(f"{where}: {role} {slot} '{name}' is not shown (globe has {shown_names})")
            continue
        shown_names.remove(match)
        entries += 1
        reason = allowed_correction(name, match, r["territory"])
        if reason != "same":
            corrections[(name, match)] = reason

# ------------------------------------------------------------------ 4-5: counts --
all_people = set()
all_managers = set()
for block in overlay["blocks"]:
    names = {fold(p["name"]) for rec in block.get("records", []) for p in rec["people"] if not p["vacant"] and p["role"] in WORK}
    all_managers |= {fold(p["name"]) for rec in block.get("records", []) for p in rec["people"] if not p["vacant"] and p["role"] not in WORK}
    all_people |= names
    if block["staff"] != len(names):
        problem(f"place {block['name']}: headcount {block['staff']}, recount {len(names)}")
    roles = defaultdict(set)
    for rec in block.get("records", []):
        for p in rec["people"]:
            if not p["vacant"]:
                roles[p["role"]].add(fold(p["name"]))
    for role, count in (block.get("roleCounts") or {}).items():
        if count != len(roles[role]):
            problem(f"place {block['name']}: {role} count {count}, recount {len(roles[role])}")
    vacant = sum(1 for rec in block.get("records", []) for p in rec["people"] if p["vacant"] and p["role"] in WORK)
    if block.get("vacancies", 0) != vacant:
        problem(f"place {block['name']}: vacancies {block.get('vacancies')}, recount {vacant}")
    if not block.get("records") and block["staff"]:
        problem(f"place {block['name']} has people but no sheet row")
for d in overlay["districts"]:
    mine = [b for b in overlay["blocks"] if b.get("districtId") == d["id"] and b.get("records")]
    names = {fold(p["name"]) for b in mine for rec in b["records"] for p in rec["people"] if not p["vacant"] and p["role"] in WORK}
    if d["staff"] != len(names) or d["blockCount"] != len(mine):
        problem(f"district {d['name']}: shows {d['staff']} people / {d['blockCount']} places, recount {len(names)} / {len(mine)}")
sheet_people = {fold(n) for r in data_rows if f"{r['territory']}|{r['label']}" not in OUTSIDE_STATE for role, _, n in r["people"] if n and role in WORK}
sheet_managers = {fold(n) for r in data_rows if f"{r['territory']}|{r['label']}" not in OUTSIDE_STATE for role, _, n in r["people"] if n and role not in WORK}
corrected_away = {fold(raw) for raw, _ in corrections} - {fold(shown) for _, shown in corrections}
meta = overlay["meta"]["sheet"]
if meta["rows"] != len(data_rows):
    problem(f"the globe says the sheet has {meta['rows']} rows; it has {len(data_rows)}")
if meta["staff"] != len(all_people):
    problem(f"the globe's total {meta['staff']} people, recount {len(all_people)}")
if meta.get("managers", 0) != len(all_managers):
    problem(f"the globe's total {meta.get('managers')} managers, recount {len(all_managers)}")
if len(sheet_managers - corrected_away) != len(all_managers):
    problem(f"{len(sheet_managers - corrected_away)} distinct managers in the sheet (after the corrections below), {len(all_managers)} on the globe")
if len(sheet_people - corrected_away) != len(all_people):
    problem(f"{len(sheet_people - corrected_away)} distinct people in the sheet (after the corrections below), {len(all_people)} on the globe")
extra = (all_people | all_managers) - (sheet_people | sheet_managers)
unexplained = {n for n in extra if not any(fold(shown) == n for _, shown in corrections)}
if unexplained:
    problem(f"people on the globe who are not in the sheet: {sorted(unexplained)}")

# ------------------------------------------------------------------ report --
print(f"Sheet: {XLSX.name} ({layout} layout), {len(data_rows)} rows. Globe: {len(seen_units)} rows placed, {entries} names/vacancies checked, {len(all_people)} people, {len(all_managers)} managers.")
moved = [f"{k.split('|')[1]} -> {v}" for k, v in MOVED_BY_OUTLINE.items()]
print(f"Rows shown in another district (real outline there): {', '.join(moved)}")
print("Name corrections (each justified by the sheet itself):")
for (raw, shown), reason in sorted(corrections.items()):
    print(f"  {raw!r} -> {shown!r}: {reason}")
if problems:
    print(f"\nFAIL: {len(problems)} mismatch(es)")
    for p in problems:
        print(f"  - {p}")
    sys.exit(1)
print("\nPASS: the globe matches the sheet exactly. No row, person or number that is not in the sheet.")
