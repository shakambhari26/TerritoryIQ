"""The Elegant (Frontier app) external API: fetch visit remarks and store them. Used by scripts/pull_elegant.py and by
the nightly automatic pull (sync.py). The token comes from the environment (ELEGANT_API_TOKEN) and is never logged."""
from __future__ import annotations

import json
import logging
import time
import urllib.error
import urllib.request
from datetime import date, timedelta

log = logging.getLogger("visit_intel.elegant")

FRONTIER_HEADERS = [
    "Visit ID", "Sales Rep Name", "Visit Date", "Visit Time",
    "Customer Name", "Contact Person", "Contact Number",
    "Visit Category", "Transcript / Remarks",
]


def _post(base: str, token: str, path: str, body: dict, retries: int = 4, timeout: int = 60) -> dict:
    """POST JSON with retry/backoff. Raises on give-up. Treats non-JSON / status:false as failure."""
    url = f"{base.rstrip('/')}/{path.lstrip('/')}"
    data = json.dumps(body).encode()
    last = None
    for attempt in range(retries):
        req = urllib.request.Request(url, data=data, method="POST", headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/json",
            "Content-Type": "application/json",
        })
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                text = resp.read().decode("utf-8", "replace").strip()
            if not text:
                raise ValueError("empty body (the server timed out on this query — narrow the date range or district)")
            payload = json.loads(text)
            return payload
        except (urllib.error.URLError, ValueError, json.JSONDecodeError) as e:
            last = e
            wait = 2 ** attempt
            log.warning("%s failed (attempt %d/%d): %s — retrying in %ss", path, attempt + 1, retries, e, wait)
            time.sleep(wait)
    raise RuntimeError(f"{path} failed after {retries} attempts: {last}")


def _get(base: str, token: str, path: str, timeout: int = 60) -> dict:
    url = f"{base.rstrip('/')}/{path.lstrip('/')}"
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", "replace"))


def fetch_districts(base: str, token: str, state: int) -> list[tuple[int, str]]:
    payload = _get(base, token, "emp-states")
    out = []
    for st in payload.get("data", []):
        if int(st.get("state_id")) == state:
            for d in st.get("districts", []):
                out.append((int(d["district_id"]), d["district_name"]))
    return out


def fetch_remarks(base: str, token: str, state: int, district: int, start: date, end: date) -> list[dict]:
    payload = _post(base, token, "get-visit-remarks", {
        "inputState": state,
        "inputDistrict": district,
        "start-date": start.isoformat(),
        "end-date": end.isoformat(),
    })
    if payload.get("status") is False:
        return []  # "No visit remarks found" — a legitimate empty, not an error
    return payload.get("remarks", []) or []


def to_frontier(r: dict, keep_phone: bool) -> dict:
    """Map one get-visit-remarks record to the Frontier columns the pipeline reads."""
    vt = (r.get("visit_time") or "").split(" - ")[0].strip()
    if vt in ("", "-", "In Progress"):
        vt = ""
    return {
        "Visit ID": r.get("visit_id"),
        "Sales Rep Name": r.get("mo_name"),
        "Visit Date": r.get("visit_date") or r.get("visit_date_raw"),
        "Visit Time": vt,
        "Customer Name": r.get("firm_name") or r.get("customer_name"),
        "Contact Person": r.get("customer_name"),
        "Contact Number": (r.get("contact_no") if keep_phone else ""),
        "Visit Category": r.get("type") or "",
        "Transcript / Remarks": r.get("remarks") or "",
    }


def date_chunks(start: date, end: date, days: int):
    cur = start
    while cur <= end:
        stop = min(cur + timedelta(days=days - 1), end)
        yield cur, stop
        cur = stop + timedelta(days=1)


def fetch_visits(base: str, token: str, state: int, start: date, end: date, *, chunk_days: int = 7, keep_phone: bool = False,
                 districts: list[tuple[int, str]] | None = None) -> tuple[list[dict], list[tuple[int, str]]]:
    """Every visit of the state's districts between start and end (inclusive), de-duplicated on the visit ID."""
    districts = districts if districts is not None else fetch_districts(base, token, state)
    log.info("Pulling state=%s, %d district(s), %s..%s", state, len(districts), start, end)
    by_key: dict[str, dict] = {}
    failures: list[tuple[int, str]] = []
    for did, dname in districts:
        got = 0
        for c0, c1 in date_chunks(start, end, chunk_days):
            try:
                recs = fetch_remarks(base, token, state, did, c0, c1)
            except RuntimeError as e:
                log.error("district %s (%s) %s..%s: %s", did, dname, c0, c1, e)
                failures.append((did, str(e)))
                continue
            for r in recs:
                row = to_frontier(r, keep_phone=keep_phone)
                key = str(row["Visit ID"] or "")
                by_key[key or f"_nokey_{len(by_key)}"] = row  # de-dup across overlapping windows
            got += len(recs)
        log.info("district %s (%s): %d visits", did, dname, got)
    return list(by_key.values()), failures


def store(rows: list[dict], model, batch: int = 200) -> dict:
    """Segment and store visits (idempotent). Small batches + retry-with-backoff + pool recycle: a remote DB (e.g. the
    Supabase pooler) drops SSL connections under a long bulk load; a failed batch recycles the pool and retries
    instead of taking down the run."""
    from .db import SessionLocal, engine
    from .service import ingest
    totals = {"received": 0, "stored": 0, "skipped_empty": 0, "needs_review": 0, "errored": 0}
    for i in range(0, len(rows), batch):
        chunk = rows[i:i + batch]
        for attempt in range(4):
            try:
                with SessionLocal() as s:
                    res = ingest(s, chunk, model)
                for k in totals:
                    totals[k] += res.get(k, 0)
                break
            except Exception as e:  # transient DB/connection failure: recycle pool and retry
                wait = 2 ** attempt
                log.warning("batch at %d failed (attempt %d/4): %s; recycling pool, retry in %ss",
                            i, attempt + 1, str(e).splitlines()[0][:120], wait)
                engine.dispose()
                time.sleep(wait)
        else:
            log.error("batch at %d gave up after 4 attempts; continuing with the rest", i)
            totals["errored"] += len(chunk)
        log.info("ingested %d/%d", min(i + batch, len(rows)), len(rows))
    return totals
