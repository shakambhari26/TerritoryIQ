"""The dashboards keep working at tens of thousands of visits a month: only a recent window is held in memory, rows are
light, nothing is re-read when nothing changed, and the service says how fresh its data is and pulls new visits itself."""
from datetime import date, datetime, timezone

from fastapi.testclient import TestClient

from visit_intel import service, sync
from visit_intel.api import app
from visit_intel.db import Analysis, Label, SessionLocal, latest_label, latest_labels

KEY = {"X-API-Key": "test-key"}


def raw(vid, text, day="01-11-2026", customer="Scale Shop"):
    return {"Visit ID": vid, "Sales Rep Name": "SCALE REP", "Visit Date": day, "Visit Time": "10:00:00 AM",
            "Customer Name": customer, "Contact Person": customer, "Contact Number": "", "Visit Category": "DEALER",
            "Transcript / Remarks": text}


def test_highlights_are_stored_at_ingest_and_rows_are_light():
    with TestClient(app) as c:
        key = c.post("/v1/visits/segment", json=raw("scale-1", "Confirmed 12 MT order of 12mm TMT, payment by Friday."),
                     headers=KEY).json()["visit_key"]
        with SessionLocal() as s:
            full = s.get(Analysis, key).result
            assert "highlights" in full and full["evidence"] and full["explanation"]["steps"]
            rows = {r["visit_key"]: r for r in service.all_rows(s, with_cases=True)}
        light = rows[key]["result"]
        assert set(light["explanation"]) == {"summary"} and set(light["evidence"]) == {"lexicon"}
        assert light["explanation"]["summary"] == full["explanation"]["summary"]
        assert light["highlights"] == full["highlights"] and rows[key]["case"]["status"] == "new"
        assert "raw" not in rows[key]
        listed = next(v for v in c.get("/v1/visits?limit=2000", headers=KEY).json() if v["visit_key"] == key)
        assert listed["highlights"] == full["highlights"] and listed["why"] == full["explanation"]["summary"]
        # The one-visit view still has everything.
        assert c.get(f"/v1/visits/{key}", headers=KEY).json()["result"]["evidence"] == full["evidence"]


def test_an_older_result_without_stored_highlights_still_gets_them():
    from visit_intel import highlight
    from visit_intel.pipeline import analyze, normalize
    visit = normalize(raw("scale-h", "Confirmed 12 MT order of 12mm TMT, payment by Friday."))
    full = analyze(visit, None, None)
    assert "highlights" not in full  # analyze() itself does not add them; storing does
    light = service.light_result(full, visit["transcript"])
    assert light["highlights"] == highlight.spans(visit["transcript"], full)
    assert light["explanation"] == {"summary": full["explanation"]["summary"]}
    assert service.light_result({**full, "evidence": None}, visit["transcript"])["highlights"] == []


def test_only_the_window_is_loaded_but_every_visit_stays_readable(monkeypatch):
    with TestClient(app) as c:
        old = c.post("/v1/visits/segment", json=raw("scale-old", "Old order 3 MT delivered.", "01-01-2020"), headers=KEY).json()["visit_key"]
        new = c.post("/v1/visits/segment", json=raw("scale-new", "New order 4 MT confirmed.", "01-12-2030"), headers=KEY).json()["visit_key"]
        monkeypatch.setattr(service, "WINDOW_DAYS", 90)
        service.invalidate_rows_cache()
        with SessionLocal() as s:
            keys = {r["visit_key"] for r in service.all_rows(s)}
            status = service.data_status(s)
        assert new in keys and old not in keys
        assert status["window_days"] == 90 and status["newest_visit_at"].startswith("2030-12-01")
        assert status["visits_total"] >= 2 and status["visits_in_dashboards"] == len(keys)
        assert c.get(f"/v1/visits/{old}", headers=KEY).status_code == 200
        monkeypatch.setattr(service, "WINDOW_DAYS", 0)
        service.invalidate_rows_cache()
        with SessionLocal() as s:
            assert old in {r["visit_key"] for r in service.all_rows(s)}
        # Leave the test database's newest date where other tests expect it.
        with SessionLocal() as s:
            s.delete(s.get(Analysis, new))
            from visit_intel.db import Visit
            s.delete(s.get(Visit, new))
            s.commit()
        service.invalidate_rows_cache()


def test_nothing_is_re_read_when_nothing_changed(monkeypatch):
    calls = []
    real = service._load_base
    monkeypatch.setattr(service, "_load_base", lambda s, keys=None: calls.append(keys) or real(s, keys))
    monkeypatch.setattr(service, "_ROWS_TTL", 0.0)  # check the fingerprint on every read
    service.invalidate_rows_cache()
    with TestClient(app) as c:
        with SessionLocal() as s:
            service.all_rows(s)
            service.all_rows(s)
        assert len(calls) == 1
        key = c.post("/v1/visits/segment", json=raw("scale-fp", "Payment of 2 lakh collected today."), headers=KEY).json()["visit_key"]
        with SessionLocal() as s:
            assert key in {r["visit_key"] for r in service.all_rows(s)}  # a new visit shows at once...
        assert calls[0] is None and calls[1:] == [[key]]  # ...by fetching just that one, not every visit again


def test_case_actions_show_on_the_dashboards_at_once():
    with TestClient(app) as c:
        key = c.post("/v1/visits/segment", json=raw("scale-case", "Complaint: bars rusted, customer angry."), headers=KEY).json()["visit_key"]
        with SessionLocal() as s:
            assert next(r for r in service.all_rows(s, True) if r["visit_key"] == key)["case"]["status"] == "new"
        c.post(f"/v1/cases/{key}", json={"action": "seen", "actor": "HO"}, headers=KEY)
        with SessionLocal() as s:
            assert next(r for r in service.all_rows(s, True) if r["visit_key"] == key)["case"]["status"] == "seen"


def test_batch_label_lookup_follows_the_same_rule_as_one_by_one():
    with TestClient(app) as c:
        a = c.post("/v1/visits/segment", json=raw("scale-l1", "Order 5 MT."), headers=KEY).json()["visit_key"]
        b = c.post("/v1/visits/segment", json=raw("scale-l2", "Site visit, slab next month."), headers=KEY).json()["visit_key"]
        with SessionLocal() as s:
            s.add_all([Label(visit_key=a, segment="PAYMENT", labeller="ai:x"), Label(visit_key=a, segment="HOT_ORDER", labeller="asha"),
                       Label(visit_key=a, segment="NEW_LEAD", labeller="ai:y")])
            s.commit()
            batch = latest_labels(s, [a, b, a])
            assert batch[a] == latest_label(s, a) and batch[a]["segment"] == "HOT_ORDER" and b not in batch


def test_the_same_visit_twice_in_one_batch_is_stored_once():
    from visit_intel.db import Visit, init_db
    from visit_intel.pipeline import normalize
    init_db()
    first, second = raw("scale-dup", "Order 6 MT."), raw("scale-dup", "Order 7 MT.")
    with SessionLocal() as s:
        assert service.ingest(s, [first, second], None)["errored"] == 0
        key = normalize(first)["visit_key"]
        assert s.query(Visit).filter(Visit.visit_key == key).count() == 1
        assert s.get(Visit, key).transcript == "Order 7 MT." and s.get(Analysis, key) is not None


def test_data_status_endpoint_says_how_fresh_the_data_is(monkeypatch):
    monkeypatch.delenv("ELEGANT_API_TOKEN", raising=False)
    with TestClient(app) as c:
        assert c.get("/v1/data-status").status_code == 401
        st = c.get("/v1/data-status", headers=KEY).json()
        assert {"visits_total", "newest_visit_at", "last_ingested_at", "window_days", "auto_pull"} <= set(st)
        assert st["auto_pull"]["enabled"] is False
        assert c.post("/v1/sync/run", headers=KEY).json()["started"] is False
        assert "data_status" in c.get("/v1/explore", headers=KEY).json()
        assert "data_status" in c.get("/v1/insights/md", headers=KEY).json()


def test_nightly_pull_window_and_time():
    today = date(2026, 12, 5)
    assert sync.window(datetime(2026, 12, 5, 9), today, 3, 45) == (date(2026, 12, 3), today)
    # Data a month behind: reach back to it (the day before the newest visit), but never past the cap.
    assert sync.window(datetime(2026, 11, 7, 7), today, 3, 45) == (date(2026, 11, 6), today)
    assert sync.window(datetime(2025, 1, 1), today, 3, 45) == (date(2026, 10, 22), today)
    assert sync.window(None, today, 3, 45) == (date(2026, 12, 3), today)
    # 01:30 India time = 20:00 UTC the evening before.
    nxt = sync.next_run(datetime(2026, 12, 5, 10, 0, tzinfo=timezone.utc), "01:30")
    assert nxt.astimezone(timezone.utc) == datetime(2026, 12, 5, 20, 0, tzinfo=timezone.utc)
    nxt = sync.next_run(datetime(2026, 12, 5, 19, 0, tzinfo=timezone.utc), "01:30")
    assert nxt.astimezone(timezone.utc) == datetime(2026, 12, 5, 20, 0, tzinfo=timezone.utc)


def test_pull_is_off_without_a_token_and_never_logs_it(monkeypatch):
    monkeypatch.delenv("ELEGANT_API_TOKEN", raising=False)
    assert sync.enabled() is False and sync.run_once(lambda: None).get("skipped")
    monkeypatch.setenv("ELEGANT_API_BASE", "https://example.invalid/api")
    monkeypatch.setenv("ELEGANT_API_TOKEN", "secret|token")
    monkeypatch.setenv("VISIT_INTEL_AUTO_PULL", "1")
    monkeypatch.setattr("visit_intel.elegant.fetch_visits", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("bad secret|token")))
    out = sync.run_once(lambda: None)
    assert "secret|token" not in out["error"] and "***" in out["error"]
    assert "secret|token" not in str(sync.status())
