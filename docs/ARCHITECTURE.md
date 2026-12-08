# Architecture

SceneScout is a local-first desktop app: a FastAPI server bound to `127.0.0.1`, a plain-JavaScript single-page UI
(no build step), and SQLite for storage. The same code runs from source in a browser or packaged with PyInstaller
inside a native window (pywebview).

```mermaid
flowchart LR
  subgraph Client["UI (static/app.js, no framework)"]
    ED[Editor: rows, 1–5 picking, drag & drop]
    IN[Insights & pre-export checks]
  end
  subgraph Server["FastAPI (server.py)"]
    API[REST endpoints]
    JOBS[jobs.py: background threads + polling]
  end
  subgraph Core["Domain modules"]
    SIO[script_io: SRT/CSV/TXT → 4–8 s rows]
    QA[analyze_quick: offline keywords]
    AI[ai: provider chain, JSON salvage, retries]
    SRC[sources: Wikimedia, LoC, Openverse, Pexels, Pixabay, Unsplash]
    INS[insights: checks + stats]
    EXP[exporter: downloads, credits.csv, library]
    TL[timeline: MP4, FCPXML, Premiere XML]
  end
  DB[(SQLite: profiles, projects, rows, library + FTS5, search cache)]
  ED --> API
  IN --> API
  API --> JOBS
  JOBS --> SIO & QA & AI & EXP
  EXP --> TL
  API --> SRC & INS
  SIO & AI & SRC & INS & EXP --> DB
```

## Modules

| Module | Responsibility |
|---|---|
| `script_io.py` | Parses SRT/CSV/TXT, merges or splits cues into 4–8 s shots at sentence boundaries, keeps millisecond times. |
| `analyze_quick.py` | Offline keyword writer: finds the visible subject of a sentence, resolves pronouns to the last named person. |
| `ai.py` | One interface over 9 providers (OpenAI, Anthropic, Gemini, DeepSeek, Groq, OpenRouter, Ollama, LM Studio, custom). Tries providers in order, salvages truncated JSON row by row, retries failed rows in smaller batches, falls back to offline mode per row instead of failing the job. Also builds the copy-paste prompt for the "chat AI" mode. |
| `sources.py` | Searches each media source in parallel, widens the query when results are thin, caches responses 24 h (a Pixabay API requirement, applied to all), and cools down a source after a 429. |
| `insights.py` | Pre-export checks and project analytics (see below). |
| `exporter.py` | Downloads the chosen media in a thread pool, names files by timecode, writes `credits.csv`, a manifest and a list of rows that still need work, and adds every file to the shared library. |
| `timeline.py` | Renders an MP4 where every shot sits at its absolute SRT time (frame boundaries are computed from absolute times, so a 30-minute video does not drift), plus FCPXML and Premiere XML. |
| `db.py` | SQLite with WAL, an FTS5 index over the library, and additive migrations. |
| `jobs.py` | Minimal background job runner; the UI polls `/api/jobs/{id}` for progress. |

## Pre-export checks and analytics (`insights.py`)

Both work on the **effective media** of a project: the file the editor picked for a row, or — when nothing was
picked — the default the UI would export. Defaults depend on what the UI has already searched, so the client sends
them with the request (`POST /api/projects/{id}/checks` and `/stats`), the same way the export endpoint receives them.
This keeps the server stateless about search results and guarantees that the checks describe exactly what will be
exported.

Checks return **codes with parameters, not sentences**, e.g.
`{"code": "low_res", "level": "warn", "stts": [4, 9], "params": {"min_width": 640, "target": 1920}}`.
The UI turns codes into Vietnamese or English, so the server has no language logic.

| Check | Level |
|---|---|
| Image from Google Images (usually copyrighted) | error |
| Same file on adjacent shots | warn |
| Shot with no media (becomes a placeholder card) | warn |
| Image narrower than 1000 px | warn |
| CC NonCommercial / NoDerivatives, "check rights", unknown license | warn |
| Same file on non-adjacent shots, CC BY / BY-SA attribution, Envato, looping stock video, unreviewed defaults, media reused from earlier videos | info |

License classification is deliberately conservative: anything it cannot place is `unknown` (a warning), never
"ok". Image width comes from the source API when it reports one, or from the image header for files on disk
(Pillow reads only the header).

## Design decisions

- **Local-first, no accounts.** API keys and projects stay on the user's computer; the server only listens on
  loopback. This removed auth, hosting and data-protection work entirely.
- **No front-end build step.** One `app.js` served as a static file. The app is used by video editors who run it
  from a double-click; fewer moving parts meant fewer support questions.
- **Graceful degradation everywhere.** AI failure → offline keywords for those rows; source failure → other sources
  still return; download failure → a retry list; no media → a labelled placeholder in the timeline.
- **Bilingual UI without a framework.** Each string is written once as `L("vi", "en")` next to where it is used.
  For an app of this size this is easier to keep consistent than a key catalogue in a separate file.
