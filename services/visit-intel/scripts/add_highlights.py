"""Store the highlighted words with every analysed visit that does not have them yet (visits stored before highlights
were kept at ingest). The dashboards read them from the stored result instead of keeping each visit's full evidence
in memory. Safe to re-run: visits that already have them are skipped.

  set -a; . ../../.env.supabase; set +a          # or any DATABASE_URL
  python scripts/add_highlights.py [--batch 500]
"""
from __future__ import annotations

import argparse
import logging
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))

from sqlalchemy import select  # noqa: E402
from sqlalchemy.orm.attributes import flag_modified  # noqa: E402

from visit_intel import config, highlight  # noqa: E402
from visit_intel.db import Analysis, SessionLocal, Visit, engine, init_db  # noqa: E402

log = logging.getLogger("add_highlights")


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--batch", type=int, default=500)
    args = p.parse_args()
    init_db()
    log.info("Database: %s", config.DATABASE_URL.split("@")[-1])
    with SessionLocal() as s:
        if engine.dialect.name == "postgresql":
            from sqlalchemy import text
            keys = s.scalars(select(Analysis.visit_key).where(text("not (analyses.result::jsonb ? 'highlights')"))).all()
        else:
            keys = [a.visit_key for a in s.scalars(select(Analysis)) if "highlights" not in (a.result or {})]
    log.info("%d visits need highlights", len(keys))
    done = 0
    for i in range(0, len(keys), args.batch):
        chunk = keys[i:i + args.batch]
        with SessionLocal() as s:
            transcripts = dict(s.execute(select(Visit.visit_key, Visit.transcript).where(Visit.visit_key.in_(chunk))).all())
            for a in s.scalars(select(Analysis).where(Analysis.visit_key.in_(chunk))):
                result = dict(a.result)
                result["highlights"] = highlight.spans(transcripts.get(a.visit_key) or "", result)
                a.result = result
                flag_modified(a, "result")
            s.commit()
        done += len(chunk)
        log.info("%d/%d", done, len(keys))
    log.info("Done. Restart or wait for the service to reload to see them.")


if __name__ == "__main__":
    main()
