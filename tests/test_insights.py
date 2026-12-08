"""Pre-export checks, analytics and their API endpoints.  Run with:  python -m pytest -q"""
import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.environ.setdefault("SCENESCOUT_DATA", tempfile.mkdtemp())

from scenescout import db, insights  # noqa: E402


def cand(full, source="Wikimedia", license="Public domain", kind="image", **kw):
    return {"full": full, "source": source, "license": license, "kind": kind, **kw}


def make_project(name="Insights test"):
    rows = [{"stt": i + 1, "start": f"00:00:{i * 5:02d}", "end": f"00:00:{i * 5 + 5:02d}", "t0": i * 5.0,
             "t1": i * 5.0 + 5, "text": f"line {i + 1}", "loidan": f"line {i + 1} has five words"} for i in range(8)]
    pid = db.create_project(name, None, rows)
    a = cand("https://x/a.jpg", w=3000)
    db.update_row(pid, 1, sel=json.dumps(a))
    db.update_row(pid, 2, sel=json.dumps(a))                                                   # adjacent duplicate
    db.update_row(pid, 3, sel=json.dumps(cand("https://x/g.jpg", source="Google", license="")))  # copyrighted
    db.update_row(pid, 4, sel=json.dumps(cand("https://x/s.jpg", license="CC BY-NC-SA 4.0", w=640)))  # nc + low res
    db.update_row(pid, 5, flag="AI")
    db.update_row(pid, 6, flag="ENVATO")
    # row 7: nothing at all; row 8: only a UI default
    return pid


def test_license_classes():
    lc = insights.license_class
    assert lc(cand("u", license="Public domain")) == "public"
    assert lc(cand("u", license="cc0 1.0", source="Openverse")) == "public"
    assert lc(cand("u", license="CC BY-SA 4.0")) == "cc-by-sa"
    assert lc(cand("u", license="by 4.0", source="Openverse")) == "cc-by"
    assert lc(cand("u", license="CC BY-NC-SA 4.0")) == "cc-nc"
    assert lc(cand("u", license="by-nd 2.0")) == "cc-nd"
    assert lc(cand("u", license="Pexels License", source="Pexels")) == "stock"
    assert lc(cand("u", license="", source="Google")) == "copyrighted"
    assert lc(cand("u", license="Check rights on item page", source="Library of Congress")) == "check"
    assert lc(cand("u", license="", source="Thủ công")) == "unknown"
    assert lc({"full": "u", "source": "Đã dùng", "orig_source": "Pexels", "license": "Pexels License"}) == "stock"


def test_checks_find_each_problem():
    pid = make_project()
    res = insights.run_checks(db.get_project(pid), {"8": cand("https://x/d.jpg", w=2000)})
    by = {i["code"]: i for i in res["issues"]}
    assert by["duplicate"]["stts"] == [1, 2] and by["duplicate"]["level"] == "warn"
    assert by["license_copyrighted"]["stts"] == [3] and by["license_copyrighted"]["level"] == "error"
    assert by["license_cc_nc"]["stts"] == [4]
    assert by["low_res"]["stts"] == [4] and by["low_res"]["params"]["min_width"] == 640
    assert by["missing"]["stts"] == [7]
    assert by["auto_picked"]["stts"] == [8]
    assert res["ready"] is False and res["summary"]["error"] == 1
    assert res["issues"][0]["level"] == "error"  # most severe first


def test_stats_counts_and_timeline():
    pid = make_project("Stats test")
    st = insights.project_stats(db.get_project(pid), {"8": cand("https://x/d.jpg")})
    assert st["shots"] == 8 and st["duration"] == 40
    assert st["status"] == {"picked": 4, "auto": 1, "ai": 1, "envato": 1, "missing": 1}
    assert st["coverage"] == 62.5
    assert st["shot_length"]["avg"] == 5 and sum(b["count"] for b in st["shot_length"]["buckets"]) == 8
    assert dict(st["sources"])["Wikimedia"] == 4 and dict(st["sources"])["Google"] == 1
    assert st["wpm"] == 60.0  # 8 lines x 5 words over 40 seconds
    assert [t["status"] for t in st["timeline"]][:3] == ["picked", "picked", "picked"]


def test_api_endpoints():
    try:
        from fastapi.testclient import TestClient
    except Exception:  # httpx missing: skip quietly in the bare runner
        return
    from scenescout.server import app
    pid = make_project("API test")
    c = TestClient(app)
    r = c.post(f"/api/projects/{pid}/checks", json={"defaults": {}})
    assert r.status_code == 200 and r.json()["summary"]["error"] == 1
    r = c.post(f"/api/projects/{pid}/stats", json={})
    assert r.status_code == 200 and r.json()["shots"] == 8
    assert c.post("/api/projects/999999/checks", json={}).status_code == 404
    ov = c.get("/api/stats/overview").json()
    assert ov["projects"] >= 1 and ov["shots"] >= 8


def test_placeholder_card_follows_ui_language():
    from scenescout import timeline
    row = {"stt": 3, "start": "00:00:09", "end": "00:00:15", "flag": "AI", "loidan": "Soldiers waded ashore.", "keyword": "Omaha"}
    assert timeline.placeholder(row, 640, 360, "en").size == (640, 360)
    assert timeline.PLACEHOLDER_TEXT["en"]["AI"] == "NEEDS AI IMAGE"


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
