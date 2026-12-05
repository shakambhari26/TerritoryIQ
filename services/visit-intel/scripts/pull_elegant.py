"""Pull real sales visits from the Elegant external API and segment them.

This is the production replacement for hand-exported CSVs. It reads the visit
remarks straight from `fapi.elegantsteels.in`, maps them to the Frontier column
layout the pipeline already understands, and (optionally) ingests them into the
database the API serves from — exactly the same `ingest()` the backfill uses, so
behaviour is identical.

Design choices that matter at real scale
-----------------------------------------
* Idempotent. Each visit is keyed on the API's own `visit_id` (-> "Visit ID"),
  so re-running the pull updates visits in place and never duplicates them. Run
  it hourly/daily without fear.
* Resilient. Districts are pulled one at a time with retry + backoff; one bad
  district (or a transient 5xx) never aborts the whole run. The API returns
  HTTP 200 even for errors, so we check the JSON `status`/`message`, not the code.
* Honest about PII. The remarks carry customer names and phone numbers. Nothing
  is printed to stdout except counts. With --no-phones the contact number is
  dropped before it ever reaches the database.
* Safe by default. Writes a CSV. It only touches the database when you pass
  --ingest, and it tells you which database (local SQLite vs the Railway one).

Environment
-----------
  ELEGANT_API_BASE   e.g. https://fapi.elegantsteels.in/api   (https, not http)
  ELEGANT_API_TOKEN  the Sanctum bearer token
  DATABASE_URL       only read when --ingest is used (defaults to local sqlite)

Examples
--------
  # Sanity check: pull one recent week, one district, write a CSV, segment nothing.
  python scripts/pull_elegant.py --days 7 --districts 8 --out /tmp/sample.csv

  # Full history to CSV (no DB writes), then eyeball it before committing.
  python scripts/pull_elegant.py --start 2026-01-01 --end 2026-11-06 --out data/raw/elegant_all.csv

  # Pull last 30 days and ingest into the configured database.
  python scripts/pull_elegant.py --days 30 --ingest --no-phones
"""
from __future__ import annotations

import argparse
import csv
import logging
import os
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "src"))

log = logging.getLogger("pull_elegant")

from visit_intel.elegant import FRONTIER_HEADERS, fetch_visits, store  # noqa: E402


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--state", type=int, default=1)
    p.add_argument("--districts", help="CSV of district IDs; default = all active districts of the state")
    p.add_argument("--start", help="Y-m-d; default = --days before today")
    p.add_argument("--end", help="Y-m-d; default = today")
    p.add_argument("--days", type=int, default=30, help="window size when --start is omitted (default 30)")
    p.add_argument("--chunk-days", type=int, default=31, help="date-window size per API call (default 31)")
    p.add_argument("--out", help="write the mapped visits to this CSV (Frontier layout)")
    p.add_argument("--ingest", action="store_true", help="segment and store into the database (DATABASE_URL)")
    p.add_argument("--no-phones", action="store_true", help="drop contact numbers before storing (recommended)")
    p.add_argument("--sample", type=int, help="keep only the first N visits (quick end-to-end test)")
    p.add_argument("--dry-run", action="store_true", help="fetch and map, but neither write CSV nor ingest")
    args = p.parse_args()

    base = os.environ.get("ELEGANT_API_BASE", "").strip()
    token = os.environ.get("ELEGANT_API_TOKEN", "").strip()
    if not base or not token:
        sys.exit("Set ELEGANT_API_BASE and ELEGANT_API_TOKEN in the environment first.")
    if base.startswith("http://"):
        log.warning("ELEGANT_API_BASE is http:// — the token travels unencrypted. Prefer https://.")

    end = datetime.strptime(args.end, "%Y-%m-%d").date() if args.end else date.today()
    start = datetime.strptime(args.start, "%Y-%m-%d").date() if args.start else end - timedelta(days=args.days - 1)

    if args.districts:
        districts = [(int(x), f"district-{x}") for x in args.districts.split(",") if x.strip()]
    else:
        districts = None  # every active district of the state

    rows, failures = fetch_visits(base, token, args.state, start, end, chunk_days=args.chunk_days,
                                  keep_phone=not args.no_phones, districts=districts)
    if args.sample:
        rows = rows[: args.sample]
    log.info("Total unique visits: %d  (district failures: %d)", len(rows), len(failures))

    if args.dry_run:
        log.info("--dry-run: not writing anything.")
        return

    if args.out:
        Path(args.out).parent.mkdir(parents=True, exist_ok=True)
        with open(args.out, "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=FRONTIER_HEADERS)
            w.writeheader()
            w.writerows(rows)
        log.info("Wrote %d visits -> %s", len(rows), args.out)

    if args.ingest:
        from visit_intel import config
        from visit_intel.db import init_db
        from visit_intel.model import SegmentModel
        init_db()
        model = SegmentModel.load(config.MODEL_PATH)
        target = config.DATABASE_URL.split("@")[-1]
        log.info("Ingesting into: %s  (model: %s)", target, model.version if model else "rules-only")
        totals = store(rows, model)
        stored = totals["stored"] or 1
        log.info("DONE %s", totals)
        log.info("Review rate: %d/%d = %.0f%%  (how many visits the system punted to a human)",
                 totals["needs_review"], stored, 100 * totals["needs_review"] / stored)
        if totals["errored"]:
            log.warning("%d visits failed to analyze and were skipped — check the logs above.", totals["errored"])


if __name__ == "__main__":
    main()
