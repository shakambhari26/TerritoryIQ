"""Ingest and re-analysis, shared by the API and the backfill script so both behave identically."""
from __future__ import annotations

import logging
import os
import sys
import threading
import time
from datetime import datetime, timedelta, timezone

from sqlalchemy import JSON, func, literal_column, or_, select, text
from sqlalchemy.orm import Session

from . import cases, highlight
from .db import Analysis, Visit, latest_label, latest_labels, visit_dict
from .model import SegmentModel
from .pipeline import analyze, normalize


def _save(session: Session, key: str, result: dict, transcript: str | None = None, row: Analysis | None = None) -> None:
    # The highlighted words are worked out once, here, and stored with the result, so the dashboards can show them
    # without keeping the (large) evidence and explanation of every visit in memory.
    if transcript is not None:
        result["highlights"] = highlight.spans(transcript, result)
    row = row or session.get(Analysis, key) or Analysis(visit_key=key)
    row.segment = result["segment"]["code"]
    row.urgency = result["urgency"]["level"]
    row.confidence = result["segment"]["confidence"]
    row.decided_by = result["segment"]["decided_by"]
    row.needs_review = result["needs_human_review"]
    row.note_score = result["note_quality"]["score"]
    row.model_version = result["model_version"]
    row.result = result
    session.add(row)


def _by_key(session: Session, model, keys: list[str]) -> dict:
    out = {}
    for i in range(0, len(keys), 500):
        out.update({r.visit_key: r for r in session.scalars(select(model).where(model.visit_key.in_(keys[i:i + 500])))})
    return out


def ingest(session: Session, raws: list[dict], model: SegmentModel | None) -> dict:
    """Idempotent: the same Frontier visit sent twice is stored once (keyed on its ID or rep+time+customer+phone).
    The existing visits, analyses and labels of the whole batch are read in three queries, not three per visit:
    against a remote database that is the difference between minutes and hours for a month of visits."""
    stored = skipped = review = errored = 0
    visits = []
    for raw in raws:
        try:
            visit = normalize(raw)
        except Exception:
            logging.getLogger(__name__).exception("ingest: skipping a visit that failed to read")
            errored += 1
            continue
        if not visit["transcript"]:
            skipped += 1
            continue
        visits.append((raw, visit))
    keys = list({v["visit_key"] for _, v in visits})
    with session.no_autoflush:
        labels = latest_labels(session, keys)
        old_visits = _by_key(session, Visit, keys)
        old_analyses = _by_key(session, Analysis, keys)
        for raw, visit in visits:
            key = visit["visit_key"]
            try:
                # Analyze first: only write the visit once its analysis succeeds, so a failed
                # row never leaves a Visit without an Analysis (which the join reads depend on).
                result = analyze(visit, model, labels.get(key))
                row = old_visits.get(key) or Visit(visit_key=key)
                for field in ("rep_name", "visit_at", "customer_name", "contact_person", "contact_number", "visit_category", "transcript"):
                    setattr(row, field, visit[field])
                row.raw = {k: (None if v is None else str(v)) for k, v in raw.items()}
                session.add(row)
                old_visits[key] = row  # the same visit twice in one batch updates one row
                analysis = old_analyses.get(key) or Analysis(visit_key=key)
                _save(session, key, result, visit["transcript"], analysis)
                old_analyses[key] = analysis
                stored += 1
                review += result["needs_human_review"]
            except Exception:  # one malformed visit must never lose the rest of the batch
                logging.getLogger(__name__).exception("ingest: skipping a visit that failed to analyze")
                errored += 1
    session.commit()
    _patch(session, keys)
    return {"received": len(raws), "stored": stored, "skipped_empty": skipped, "needs_review": review, "errored": errored}


def reanalyze(session: Session, model: SegmentModel | None, keys: list[str] | None = None) -> int:
    query = select(Visit) if keys is None else select(Visit).where(Visit.visit_key.in_(keys))
    n = 0
    for v in session.scalars(query):
        _save(session, v.visit_key, analyze(visit_dict(v), model, latest_label(session, v.visit_key)), v.transcript)
        n += 1
    session.commit()
    if keys is None:
        invalidate_rows_cache()
    else:
        _patch(session, keys)
    return n


# Loading every visit + analysis is the heavy read behind the role/explore dashboards and the chat. It is identical
# across viewers and only changes on ingest/reanalyze/label, so it is cached in-process. Three things keep it small
# enough for tens of thousands of visits a month:
#   1. a window: only the newest VISIT_INTEL_WINDOW_DAYS days (default 90, the longest range the dashboards offer;
#      0 = everything) are loaded. Older visits stay in the database, and one visit is always readable by its key.
#   2. light rows: the evidence and step-by-step explanation (about 90% of a stored result) are left out; what the
#      dashboards use from them (the summary, ambiguous lexicon terms, the highlighted words) is kept.
#   3. no needless reloads: when the TTL runs out, a two-number fingerprint of the visits table (count, newest
#      ingest) is checked, and the rows are re-read only if it changed. Case state (small, changes often) is
#      re-attached on every TTL.
WINDOW_DAYS = int(os.environ.get("VISIT_INTEL_WINDOW_DAYS", "90"))
_ROWS_TTL = float(os.environ.get("VISIT_INTEL_ROWS_TTL", "120"))
_ROWS_LOCK = threading.Lock()
_BASE: dict = {}   # {"fingerprint": ..., "rows": [...], "loaded_at": float}
_CASED: dict = {}  # {"at": float, "rows": [...]}


def invalidate_rows_cache() -> None:
    with _ROWS_LOCK:
        _BASE.clear()
        _CASED.clear()


def forget_case_state() -> None:
    """A case was marked seen/resolved/noted: re-attach case state on the next read (the visits themselves stay)."""
    with _ROWS_LOCK:
        _CASED.clear()


def light_result(result: dict, transcript: str | None = None) -> dict:
    """The stored result without the heavy evidence and explanation, keeping exactly what the dashboards read."""
    out = {k: v for k, v in result.items() if k not in ("evidence", "explanation")}
    out["explanation"] = {"summary": (result.get("explanation") or {}).get("summary")}
    out["evidence"] = {"lexicon": {"lex_ambiguous": ((result.get("evidence") or {}).get("lexicon") or {}).get("lex_ambiguous", [])}}
    if "highlights" not in result:
        # Stored before highlights were kept: work them out now from the full result (scripts/add_highlights.py stores them).
        out["highlights"] = highlight.spans(transcript, result) if transcript and result.get("evidence") else []
    return out


def _share(o):
    """Repeated short strings (field names, segment names, flags) are stored once, not once per visit."""
    if isinstance(o, dict):
        return {sys.intern(k): _share(v) for k, v in o.items()}
    if isinstance(o, list):
        return [_share(v) for v in o]
    if isinstance(o, str) and len(o) <= 60:
        return sys.intern(o)
    return o


def _fingerprint(session: Session) -> tuple:
    n, newest = session.execute(select(func.count(Visit.visit_key), func.max(Visit.ingested_at))).one()
    return (n, str(newest))


def window_start(session: Session) -> datetime | None:
    """The oldest visit time the dashboards load: WINDOW_DAYS before the newest visit (None = no window)."""
    if WINDOW_DAYS <= 0:
        return None
    newest = session.scalar(select(func.max(Visit.visit_at)))
    return newest - timedelta(days=WINDOW_DAYS) if newest else None


# On Postgres the heavy parts never leave the database: it sends the result without evidence and explanation, plus the
# three small pieces the dashboards read from them (about a tenth of the bytes of the full result).
_LIGHT_PG = text("""(analyses.result::jsonb - 'evidence' - 'explanation')
    || jsonb_build_object('explanation', jsonb_build_object('summary', analyses.result::jsonb #> '{explanation,summary}'),
                          'evidence', jsonb_build_object('lexicon', jsonb_build_object('lex_ambiguous',
                              coalesce(analyses.result::jsonb #> '{evidence,lexicon,lex_ambiguous}', '[]'::jsonb))))""")


def _load_base(session: Session, keys: list[str] | None = None) -> list[dict]:
    cols = (Visit.visit_key, Visit.rep_name, Visit.visit_at, Visit.customer_name, Visit.contact_person,
            Visit.contact_number, Visit.visit_category, Visit.transcript)  # not Visit.raw: the API record is never needed here
    on_pg = session.get_bind().dialect.name == "postgresql"
    result_col = literal_column(_LIGHT_PG.text, type_=JSON).label("result") if on_pg else Analysis.result
    query = select(*cols, result_col).join(Analysis, Analysis.visit_key == Visit.visit_key)
    since = window_start(session)
    if since is not None:
        query = query.where(or_(Visit.visit_at >= since, Visit.visit_at.is_(None)))  # an undated visit is never hidden
    if keys is not None:
        query = query.where(Visit.visit_key.in_(keys))
    out = []
    for row in session.execute(query.execution_options(yield_per=2000)):
        d = {"visit_key": row.visit_key, "rep_name": row.rep_name, "visit_at": row.visit_at, "customer_name": row.customer_name,
             "contact_person": row.contact_person, "contact_number": row.contact_number,
             "visit_category": row.visit_category, "transcript": row.transcript}
        result = row.result
        if on_pg:
            result.setdefault("highlights", [])  # stored at ingest; scripts/add_highlights.py fills older visits
        else:
            result = light_result(result, row.transcript)
        d["result"] = _share(result)
        out.append(d)
    return out


_LOAD_LOCK = threading.Lock()  # one reload at a time: concurrent first requests must not each load every visit


def _reload(fp: tuple) -> list[dict]:
    from .db import SessionLocal
    with _LOAD_LOCK:
        with _ROWS_LOCK:
            if _BASE.get("fingerprint") == fp:
                return _BASE["rows"]
        with SessionLocal() as s:
            rows = _load_base(s)
        with _ROWS_LOCK:
            _BASE.update(fingerprint=fp, rows=rows, loaded_at=time.time())
            _CASED.clear()
        return rows


def _reload_in_background(fp: tuple) -> None:
    def run():
        try:
            _reload(fp)
        except Exception:
            logging.getLogger(__name__).exception("background reload of the visits failed")
    if not _LOAD_LOCK.locked():
        threading.Thread(target=run, name="visits-reload", daemon=True).start()


def _patch(session: Session, keys: list[str]) -> None:
    """After visits were stored or re-analysed: swap just those rows into the cached ones (one small query), instead
    of reloading every visit. A visit that fell out of the window (a newer one moved it) goes at the next full load."""
    keys = list(dict.fromkeys(keys))
    with _ROWS_LOCK:
        base = _BASE.get("rows")
    if base is None or not keys:
        return
    if len(keys) > 2000:
        invalidate_rows_cache()
        return
    fresh = {r["visit_key"]: r for r in _load_base(session, keys)}
    with _LOAD_LOCK, _ROWS_LOCK:
        if _BASE.get("rows") is not base:  # a full reload happened meanwhile; it already has these
            return
        rows = [fresh.pop(r["visit_key"], r) for r in base] + list(fresh.values())
        _BASE.update(rows=rows, fingerprint=None, loaded_at=time.time())
        _CASED.clear()
    with _ROWS_LOCK:
        _BASE["fingerprint"] = _fingerprint(session) if _BASE.get("rows") is rows else _BASE.get("fingerprint")


def warm() -> None:
    """Load the visits now (at start-up and after a pull), so no dashboard request waits for it."""
    from .db import SessionLocal
    with SessionLocal() as s:
        all_rows(s, with_cases=True)


def all_rows(session: Session, with_cases: bool = False) -> list[dict]:
    """The visits the dashboards work on (the newest WINDOW_DAYS days), light, with case state attached.
    When new visits have arrived, the previous rows keep being served while the new ones load in the background;
    only the very first load is waited for."""
    now = time.monotonic()
    with _ROWS_LOCK:
        cased = _CASED.get("rows") if now - _CASED.get("at", -1e9) < _ROWS_TTL else None
    if cased is not None:
        return cased
    fp = _fingerprint(session)
    with _ROWS_LOCK:
        have = _BASE.get("rows")
        fresh = _BASE.get("fingerprint") == fp
    if have is None:
        base = _reload(fp)
    else:
        base = have
        if not fresh:
            _reload_in_background(fp)
    state = cases.for_visits(session, base)
    rows = [{**r, "case": state[r["visit_key"]]} for r in base]
    with _ROWS_LOCK:
        if _BASE.get("rows") is base:  # a reload that finished meanwhile is not overwritten with older rows
            _CASED.update(at=time.monotonic(), rows=rows)
    return rows


def data_status(session: Session) -> dict:
    """How fresh the visits are: what the dashboards say as "Visits updated up to ..."."""
    total, newest, oldest, last_in = session.execute(
        select(func.count(Visit.visit_key), func.max(Visit.visit_at), func.min(Visit.visit_at), func.max(Visit.ingested_at))).one()
    since = window_start(session)
    iso = lambda d: d.isoformat() if d else None  # noqa: E731
    with _ROWS_LOCK:
        loaded = len(_BASE.get("rows") or [])
    from . import sync  # local: sync imports this module
    return {"visits_total": total, "newest_visit_at": iso(newest), "oldest_visit_at": iso(oldest),
            "last_ingested_at": iso(last_in), "window_days": WINDOW_DAYS or None, "window_start": iso(since),
            "visits_in_dashboards": loaded or None, "auto_pull": sync.status(),
            "checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
