"""Pre-export checks and project analytics.

Both work on the *effective* media of a project: the image the editor picked for a row, or, when nothing was
picked, the default the UI would export (sent by the client, because the default depends on what the UI has
already searched). Issues are returned as codes with parameters; the UI turns them into text in its own language.
"""
import json
import statistics
from collections import Counter
from pathlib import Path

from . import db
from .exporter import uploads_dir

TARGET_WIDTH = 1920       # timeline export width; anything well below it will look soft on a 1080p timeline
LOW_RES_WIDTH = 1000    # below this an image is upscaled ~2x on a 1080p timeline
LENGTH_BUCKETS = [(0, 2), (2, 4), (4, 6), (6, 8), (8, 10), (10, None)]

# license class -> risk level ("ok", "info", "warn", "high")
LICENSE_RISK = {
    "public": "ok", "stock": "ok", "envato": "info", "cc-by": "info", "cc-by-sa": "info",
    "cc-nd": "warn", "cc-nc": "warn", "check": "warn", "unknown": "warn", "copyrighted": "high",
}


# ---------------- helpers ----------------
def _secs(row):
    if row.get("t0") is not None:
        return float(row["t0"])
    h, m, s = (row.get("start") or "00:00:00")[:8].split(":")
    return int(h) * 3600 + int(m) * 60 + int(s)


def _secs_end(row):
    if row.get("t1") is not None:
        return float(row["t1"])
    if row.get("end"):
        h, m, s = row["end"][:8].split(":")
        return int(h) * 3600 + int(m) * 60 + int(s)
    return _secs(row) + 4


def _parse_sel(sel):
    if isinstance(sel, dict):
        return sel
    if not sel:
        return None
    try:
        return json.loads(sel)
    except (TypeError, ValueError):
        return None


def effective_rows(project, defaults=None):
    """Each row with `media` (chosen or default candidate, or None), `status` and its duration in seconds.
    status: picked | auto | ai | envato | missing"""
    defaults = {int(k): v for k, v in (defaults or {}).items()}
    out = []
    for r in project["rows"]:
        sel = _parse_sel(r.get("sel"))
        flag = r.get("flag") or ""
        if flag == "AI":
            status, media = "ai", None
        elif flag == "ENVATO":
            status, media = "envato", None
        elif sel:
            status, media = "picked", sel
        elif defaults.get(r["stt"]):
            status, media = "auto", defaults[r["stt"]]
        else:
            status, media = "missing", None
        t0, t1 = _secs(r), _secs_end(r)
        out.append({"stt": r["stt"], "t0": t0, "t1": t1, "dur": max(0.0, t1 - t0), "status": status,
                    "media": media, "text": r.get("loidan") or r.get("text") or ""})
    return out


def media_source(c):
    return (c.get("orig_source") or c.get("source") or "").strip() or "Manual"


def license_class(c):
    """Sort a candidate into a coarse license class. Conservative: when in doubt it is not 'ok'."""
    src = media_source(c).lower()
    lic = (c.get("license") or "").lower().replace("-", " ")
    if "google" in src:
        return "copyrighted"
    if "envato" in src:
        return "envato"
    if src in ("pexels", "pixabay", "unsplash") or any(x in lic for x in ("pexels", "pixabay", "unsplash")):
        return "stock"
    if any(x in lic for x in ("fair use", "non free", "all rights reserved")):
        return "copyrighted"
    if any(x in lic for x in ("public domain", "cc0", "pdm", "no known copyright", "no restrictions")) or lic.strip() in ("pd", "cc pd"):
        return "public"
    if "check rights" in lic:
        return "check"
    words = lic.split()
    if "nc" in words or "noncommercial" in lic:
        return "cc-nc"
    if "nd" in words or "noderivs" in lic or "noderivatives" in lic:
        return "cc-nd"
    if "sa" in words or "sharealike" in lic:
        return "cc-by-sa"
    if "by" in words or lic.startswith("cc by") or "attribution" in lic:
        return "cc-by"
    return "unknown"


def _local_path(url):
    if url.startswith("/api/uploads/"):
        return uploads_dir() / Path(url).name
    if url.startswith("/api/library/file/"):
        try:
            r = db.q1("SELECT path FROM library WHERE id=?", (int(url.rsplit("/", 1)[1]),))
        except ValueError:
            return None
        return Path(r["path"]) if r else None
    return None


def media_width(c):
    """Pixel width if the source told us, or if the file is on this computer; otherwise None."""
    if c.get("w"):
        return int(c["w"])
    if c.get("kind") == "video":
        return None
    p = _local_path(c.get("full") or "")
    if p and p.exists():
        try:
            from PIL import Image
            with Image.open(p) as im:
                return im.size[0]
        except Exception:
            return None
    return None


# ---------------- pre-export checks ----------------
def run_checks(project, defaults=None):
    rows = effective_rows(project, defaults)
    issues = []

    def add(code, level, stts, **params):
        if stts:
            issues.append({"code": code, "level": level, "stts": sorted(set(stts)), "params": params})

    # 1. the same file on several shots (viewers notice repeats quickly)
    by_url = {}
    for r in rows:
        if r["media"]:
            by_url.setdefault(r["media"].get("full"), []).append(r["stt"])
    for url, stts in by_url.items():
        if len(stts) > 1:
            adjacent = any(b - a == 1 for a, b in zip(stts, stts[1:]))
            add("duplicate", "warn" if adjacent else "info", stts, count=len(stts), adjacent=adjacent)

    # 2. nothing to show
    add("missing", "warn", [r["stt"] for r in rows if r["status"] == "missing"])

    # 3. resolution
    low = []
    for r in rows:
        if r["media"] and r["media"].get("kind", "image") == "image":
            w = media_width(r["media"])
            if w and w < LOW_RES_WIDTH:
                low.append((r["stt"], w))
    if low:
        add("low_res", "warn", [s for s, _ in low], min_width=min(w for _, w in low), target=TARGET_WIDTH)

    # 4. licenses, grouped by class
    by_class = {}
    for r in rows:
        if r["media"]:
            by_class.setdefault(license_class(r["media"]), []).append(r["stt"])
    for cls, stts in by_class.items():
        level = LICENSE_RISK[cls]
        if level != "ok":
            add("license_" + cls.replace("-", "_"), "error" if level == "high" else level, stts)

    # 5. stock videos shorter than their shot get looped
    short = [r["stt"] for r in rows if r["media"] and r["media"].get("kind") == "video"
             and r["media"].get("duration") and float(r["media"]["duration"]) + 0.2 < r["dur"]]
    add("video_loops", "info", short)

    # 6. defaults nobody looked at
    add("auto_picked", "info", [r["stt"] for r in rows if r["status"] == "auto"])

    # 7. images reused from earlier videos
    used = db.library_used_map()
    reused = [r["stt"] for r in rows if r["media"] and [p for p in used.get(r["media"].get("full"), [])
                                                          if p != project.get("name")]]
    add("reused", "info", reused)

    order = {"error": 0, "warn": 1, "info": 2}
    issues.sort(key=lambda x: (order[x["level"]], -len(x["stts"])))
    summary = Counter(i["level"] for i in issues)
    return {"issues": issues, "summary": {k: summary.get(k, 0) for k in ("error", "warn", "info")},
            "rows": len(rows), "ready": summary.get("error", 0) == 0}


# ---------------- analytics ----------------
def _bucket_label(lo, hi):
    return f"{lo}–{hi}s" if hi is not None else f"{lo}s+"


def project_stats(project, defaults=None):
    rows = effective_rows(project, defaults)
    durs = [r["dur"] for r in rows if r["dur"] > 0]
    total = (max(r["t1"] for r in rows) - min(r["t0"] for r in rows)) if rows else 0.0
    words = sum(len(r["text"].split()) for r in rows)
    with_media = [r for r in rows if r["media"]]

    buckets = []
    for lo, hi in LENGTH_BUCKETS:
        n = sum(1 for d in durs if d >= lo and (hi is None or d < hi))
        buckets.append({"label": _bucket_label(lo, hi), "count": n})

    status = Counter(r["status"] for r in rows)
    status_secs = Counter()
    for r in rows:
        status_secs[r["status"]] += r["dur"]

    used = db.library_used_map()
    reused = sum(1 for r in with_media if [p for p in used.get(r["media"].get("full"), []) if p != project.get("name")])
    ctx = project.get("context") or {}
    report = ctx.get("report") or {}
    return {
        "shots": len(rows),
        "duration": round(total, 2),
        "shot_length": {
            "avg": round(statistics.fmean(durs), 2) if durs else 0,
            "median": round(statistics.median(durs), 2) if durs else 0,
            "min": round(min(durs), 2) if durs else 0,
            "max": round(max(durs), 2) if durs else 0,
            "buckets": buckets,
        },
        "words": words,
        "wpm": round(words / (total / 60), 1) if total > 0 else 0,
        "status": {k: status.get(k, 0) for k in ("picked", "auto", "ai", "envato", "missing")},
        "status_seconds": {k: round(status_secs.get(k, 0), 1) for k in ("picked", "auto", "ai", "envato", "missing")},
        "coverage": round(100 * len(with_media) / len(rows), 1) if rows else 0,
        "sources": Counter(media_source(r["media"]) for r in with_media).most_common(),
        "licenses": Counter(license_class(r["media"]) for r in with_media).most_common(),
        "kinds": Counter(r["media"].get("kind", "image") for r in with_media).most_common(),
        "reused": reused,
        "analysis": {"mode": report.get("mode") or project.get("analysis") or "", "calls": report.get("calls") or 0,
                     "providers": report.get("providers") or {}, "fallback_rows": report.get("fallback_rows") or []},
        "characters": (ctx.get("characters") or [])[:8],
        "timeline": [{"stt": r["stt"], "t0": round(r["t0"], 2), "t1": round(r["t1"], 2), "status": r["status"]} for r in rows],
    }


def overview(profile_id=None):
    """Totals across projects and the shared library, for the home screen."""
    projects = db.list_projects(profile_id)
    lib = db.q("SELECT source, license, kind, used_in FROM library")
    lib_sources = Counter((r["source"] or "Manual") for r in lib)
    lib_licenses = Counter(license_class({"source": r["source"], "license": r["license"]}) for r in lib)
    multi = sum(1 for r in lib if len(json.loads(r["used_in"] or "[]")) > 1)
    return {
        "projects": len(projects),
        "shots": sum(p["n_rows"] for p in projects),
        "done": sum(p["n_done"] for p in projects),
        "library": len(lib),
        "library_reused": multi,
        "library_sources": lib_sources.most_common(8),
        "library_licenses": lib_licenses.most_common(),
    }
