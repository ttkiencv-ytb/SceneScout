# Case study: SceneScout

## The problem

Documentary and history channels on YouTube cut a narration of 20–40 minutes into hundreds of 4–8 second shots,
and each shot needs a picture that matches the sentence being spoken. Doing this by hand means reading the script,
guessing a search keyword, searching several archives and stock sites, downloading, renaming the file to its
timecode and keeping track of licenses. At the company where I built it, the team that sells compilation-footage
videos finished **one clip per day**; the slowest steps were finding footage and editing it to match the narration.

## What I built

A desktop app that takes the narration script (SRT) and:

1. Splits it into shots of 4–8 seconds at sentence boundaries, with shorter shots in the first minute.
2. Writes a shot description and search keywords for every shot, offline or with an AI provider of the user's
   choice (9 supported, tried in order with automatic fallback). A "chat AI" mode works with no API key: the app
   builds the prompt, the user pastes it into a chat assistant and pastes the answer back.
3. Searches six image and video sources in parallel plus the user's own library of previously used files.
4. Lets the editor pick one file per shot with the keyboard (1–5), with a sensible default that avoids repeating
   the previous shot.
5. **Checks the selection before export**: copyrighted sources, duplicates, low resolution, risky Creative Commons
   terms, empty shots.
6. Exports files named by timecode, `credits.csv` with source and license for every file, and a ready-made MP4,
   FCPXML (DaVinci Resolve / Final Cut) and Premiere XML timeline.
7. Shows **project insights**: coverage, shot length distribution, sources and licenses, AI usage, and a timeline
   strip you can click to jump to any shot.

Stack: Python, FastAPI, SQLite (FTS5), Pillow, ffmpeg, vanilla JavaScript, pywebview + PyInstaller for the
macOS and Windows apps, GitHub Actions for tests and builds.

## Interesting problems

**Unreliable AI output.** Free and small models often return JSON that is cut off or malformed. Instead of
failing a 400-row job, `ai.py` salvages every complete row from a broken answer, re-asks only the missing rows in
smaller batches (three rounds), and finally fills anything still missing with the offline writer. The report says
which rows fell back, and the insights screen links to them.

**Timeline drift.** Placing 400 shots by adding rounded durations drifts by seconds over half an hour. Frame
boundaries are computed from each shot's absolute start time instead, so the last shot lands on the same frame as
in the SRT (covered by a test with 300 shots of 4.37 s).

**Licensing.** Editors were exporting images without knowing where they came from. Every candidate now carries its
source and license through to `credits.csv`, and the pre-export check classifies licenses conservatively:
anything it cannot place is a warning, never "ok".

**Checks that match the export exactly.** The default file for a shot depends on what the UI has searched so far,
which the server does not track. The client sends its defaults with the check request, the same payload the
export uses, so the checks always describe the files that will be written.

## Results

- **Output went from 1 clip per day to 5 clips per day** with the same team: roughly a fifth of the time per clip.
- The two bottlenecks it removed were the slowest ones: searching for footage, and placing it in sync with the
  narration (now an MP4 / FCPXML / Premiere timeline generated from the SRT times).
- 2,400 lines of Python, 950 lines of JavaScript/CSS, tests for parsing, AI fallback, timeline timing, checks,
  analytics and the API, run on Linux, macOS and Windows in CI.

## What I would do next

- CapCut project export, on-screen text cards.
- Signed and notarized builds so first launch has no security prompt.
- Measure picking speed per shot inside the app, to show where editors still lose time.
