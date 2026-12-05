"""The automatic pull: every night the service fetches the newest visits from the Elegant (Frontier app) API itself, so
the dashboards never silently stop at the last manual pull again.

On when ELEGANT_API_BASE and ELEGANT_API_TOKEN are set (and VISIT_INTEL_AUTO_PULL is not "0").
  VISIT_INTEL_SYNC_AT    daily run time, India time, HH:MM (default 01:30)
  VISIT_INTEL_SYNC_DAYS  days pulled each night, counted back from today (default 3: late-filed visits are caught too)
If the newest stored visit is older than that window (the service was down, the token expired), the run reaches back
to it, at most VISIT_INTEL_SYNC_MAX_DAYS (default 45). A run is also started shortly after the service starts when the
data is already more than a day behind. Storing is idempotent, so pulling a day twice changes nothing.

Only one run at a time, also across deploys overlapping for a moment: on Postgres a session advisory lock guards it.
"""
from __future__ import annotations

import logging
import os
import threading
import time
from datetime import date, datetime, timedelta, timezone
from typing import Callable

from sqlalchemy import func, select, text

log = logging.getLogger("visit_intel.sync")

IST = timezone(timedelta(hours=5, minutes=30))
_LOCK_ID = 7_340_211  # any fixed number; only this job uses it
_STATE: dict = {"enabled": False, "running": False, "last_started_at": None, "last_finished_at": None,
                "last_result": None, "last_error": None, "next_run_at": None}
_RUN_LOCK = threading.Lock()


def _settings() -> dict:
    return {"base": os.environ.get("ELEGANT_API_BASE", "").strip(), "token": os.environ.get("ELEGANT_API_TOKEN", "").strip(),
            "at": os.environ.get("VISIT_INTEL_SYNC_AT", "01:30"), "days": int(os.environ.get("VISIT_INTEL_SYNC_DAYS", "3")),
            "max_days": int(os.environ.get("VISIT_INTEL_SYNC_MAX_DAYS", "45")), "state": int(os.environ.get("ELEGANT_STATE", "1")),
            "on": os.environ.get("VISIT_INTEL_AUTO_PULL", "1") != "0"}


def enabled() -> bool:
    s = _settings()
    return bool(s["on"] and s["base"] and s["token"])


def status() -> dict:
    """What the dashboards show about the automatic pull (no secrets)."""
    return {**_STATE, "enabled": enabled(), "daily_at_ist": _settings()["at"] if enabled() else None}


def next_run(now: datetime, at: str) -> datetime:
    """The next daily run time (India time) after `now`."""
    hh, mm = (int(x) for x in at.split(":"))
    local = now.astimezone(IST)
    run = local.replace(hour=hh, minute=mm, second=0, microsecond=0)
    if run <= local:
        run += timedelta(days=1)
    return run


def window(newest_visit: datetime | None, today: date, days: int, max_days: int) -> tuple[date, date]:
    """Dates to pull: the last `days` days, reaching back to the newest stored visit if that is older (capped)."""
    start = today - timedelta(days=days - 1)
    if newest_visit is not None:
        start = min(start, newest_visit.date() - timedelta(days=1))
    return max(start, today - timedelta(days=max_days - 1)), today


def _newest_visit():
    from .db import SessionLocal, Visit
    with SessionLocal() as s:
        return s.scalar(select(func.max(Visit.visit_at)))


def run_once(get_model: Callable[[], object]) -> dict:
    """One pull: fetch the window from the API and store it. Returns the totals (or why it did not run)."""
    from . import elegant
    from .db import engine
    s = _settings()
    if not enabled():
        return {"skipped": "automatic pull is off (ELEGANT_API_BASE / ELEGANT_API_TOKEN not set)"}
    if not _RUN_LOCK.acquire(blocking=False):
        return {"skipped": "a pull is already running"}
    conn = None
    try:
        if engine.dialect.name == "postgresql":
            conn = engine.connect()
            if not conn.execute(text("select pg_try_advisory_lock(:k)"), {"k": _LOCK_ID}).scalar():
                return {"skipped": "another instance is pulling"}
        _STATE.update(running=True, last_started_at=datetime.now(timezone.utc).isoformat(timespec="seconds"), last_error=None)
        start, end = window(_newest_visit(), datetime.now(IST).date(), s["days"], s["max_days"])
        rows, failures = elegant.fetch_visits(s["base"], s["token"], s["state"], start, end, chunk_days=7, keep_phone=False)
        totals = elegant.store(rows, get_model())
        result = {"from": start.isoformat(), "to": end.isoformat(), "fetched": len(rows), "district_failures": len(failures), **totals}
        _STATE["last_result"] = result
        log.warning("Automatic pull done: %s", result)
        from .service import warm
        warm()  # the dashboards get the new visits now, not on someone's next click
        return result
    except Exception as e:  # never take the service down; say what happened (without the token)
        msg = str(e).replace(s["token"], "***")[:300] if s["token"] else str(e)[:300]
        _STATE["last_error"] = msg
        log.error("Automatic pull failed: %s", msg)
        return {"error": msg}
    finally:
        _STATE.update(running=False, last_finished_at=datetime.now(timezone.utc).isoformat(timespec="seconds"))
        if conn is not None:
            try:
                conn.execute(text("select pg_advisory_unlock(:k)"), {"k": _LOCK_ID})
                conn.close()
            except Exception:
                pass
        _RUN_LOCK.release()


def run_in_background(get_model: Callable[[], object]) -> bool:
    """Start a pull now without waiting for it. False if one is already running or the pull is off."""
    if not enabled() or _RUN_LOCK.locked():
        return False
    threading.Thread(target=run_once, args=(get_model,), name="elegant-pull-now", daemon=True).start()
    return True


def _loop(get_model: Callable[[], object]) -> None:
    time.sleep(60)  # let the service finish starting
    try:
        newest = _newest_visit()
        if newest is None or datetime.now(IST).date() - newest.date() > timedelta(days=1):
            log.warning("Visits are behind (newest %s): pulling now", newest)
            run_once(get_model)
    except Exception:
        log.exception("start-up catch-up check failed")
    while True:
        nxt = next_run(datetime.now(timezone.utc), _settings()["at"])
        _STATE["next_run_at"] = nxt.isoformat(timespec="minutes")
        time.sleep(max(1.0, (nxt - datetime.now(IST)).total_seconds()))
        run_once(get_model)


def start(get_model: Callable[[], object]) -> bool:
    """Starts the nightly pull in a background thread (the service runs one worker, so one scheduler)."""
    if not enabled():
        log.warning("Automatic pull off: set ELEGANT_API_BASE and ELEGANT_API_TOKEN to turn it on.")
        return False
    threading.Thread(target=_loop, args=(get_model,), name="elegant-nightly-pull", daemon=True).start()
    log.warning("Automatic pull on: daily at %s India time", _settings()["at"])
    return True
