# ADS-B app (MacBook Air)

Git repo for Stan's ADS-B map application. Public on GitHub:
https://github.com/StanMc/adsb-app (no secrets; approx. coords +
Tailscale IP only).

## Layout
- `bridge/` — adsb.lol web-feed bridge (live: `~/adsb-web-bridge.py`)
- `proxy/` — LiveATC proxy + Phase 2 transcription (live: `~/liveatc-proxy.py`,
  `~/transcribe.py`, `~/callsign_match.py`)
- `tests/` — callsign matcher unit tests (`python3 tests/test_callsign_match.py`)
- `html/` — modified dump1090 map files (live: `/usr/share/dump1090-mutability/html/`, config.js in `/etc/dump1090-mutability/`)
- `systemd/` — service units and drop-ins (live: `/etc/systemd/system/`)
- `config/` — lighttpd, dump1090 defaults, udev rule, modprobe blacklist
- `desktop/` — ADS-B Map desktop shortcut
- `ADS-B-README.md` — operations notes (live copy at `~/ADS-B-README.md`)

## Workflow for future changes
1. Edit files in this repo.
2. Commit with a message explaining why.
3. Run `./deploy.sh` to copy to live locations; add `--restart`
   to restart bridge/proxy/lighttpd and apply code changes.
4. Verify services and map; amend or follow up if needed.
5. `git push origin main` so GitHub stays current.

History before 2026-12-18 20:50 was reconstructed from timestamped
`.bak` files; commit dates reflect when each change originally landed.

- Feed sources (Dec 18, 2026): adsb.lol primary, adsb.fi fallback; per-source persisted 429 cooldowns, immediate failover, primary retried after cooldown; receiver.json names active source. airplanes.live requires an API key (403), not used.
- Trail history (Dec 19, 2026): bridge snapshots slim positions to
  history_N.json every 30 s (ring of 90 = 45 min); map replays them on
  load so trails survive refresh. Trail rendering is Chaikin-smoothed
  (endpoints exact; estimated segments unsmoothed; breaks on >180 s
  gaps / >1000 kt jumps).
- Aircraft colors (Dec 19, 2026): markers colored by category, not
  altitude — steel blue airliner, purple bizjet/turboprop, amber light
  GA, teal helicopter, olive military, gray ground/unknown, red
  emergency squawk; legend in sidebar. Classification is the pure
  classifyAircraft() in html/planeObject.js (emergency > ground >
  military > heli > airliner > bizjet/turboprop > GA > unknown;
  military conservative). Trails unchanged (black air / green ground /
  dashed estimated).

## LiveATC Phase 2: transcription + callsign highlighting (Dec 19, 2026)

Sidebar toggle **"Transcribe & highlight"** (default off). When on, it
transcribes the **same facility/feed being listened to** — there is no
separate selector, and no second upstream LiveATC connection: the proxy
taps the single stream (`on_audio_chunk`) in sync with playback.
Toggling on before Play arms it ("armed — press Play"); switching
facility while playing switches transcription; pausing playback,
toggling off, or closing the tab (30 s heartbeat lease) stops Whisper
and frees the CPU. One transcription session at a time; a second tab
gets a "busy" status instead of double-running.

Pipeline (`proxy/transcribe.py`): MP3 tap → ffmpeg decode 16 kHz PCM →
energy VAD segmentation (~0.7 s silence ends a transmission) → ffmpeg
loudnorm + 300–3400 Hz bandpass → whisper.cpp **base.en** via
whisper-server (model kept loaded, 3 threads, nice 10, 127.0.0.1:8181,
runs only while the toggle is on) with an ATC prompt → conservative
callsign matching (`proxy/callsign_match.py`: airline spoken names,
grouped/digit-word numbers, GA full and abbreviated tails with
make/uniqueness checks; bare numbers never match). Bounded segment
queue drops stale segments instead of falling behind; highlight lands
roughly 6–15 s after a transmission ends, plus LiveATC's own delay.

UI: transcript pane in the sidebar (time + facility + text, matched
callsign in magenta, click a matched line to select that aircraft);
matched aircraft get a pulsing magenta ring on the map for ~18 s,
independent of category colors/selection/route/trails.

**Privacy:** personal listening only. Audio segments are ephemeral
(private temp dir, deleted immediately after transcription); the
transcript is in memory only (last 50 lines) and cleared on toggle
off. Nothing is recorded or redistributed. Proxy binds localhost +
Tailscale only; whisper-server binds 127.0.0.1 only.

API on the proxy (:8081, CORS for the :8080 map origins):
`POST /transcribe/start {mount, session}`,
`POST /transcribe/stop {session}`,
`GET /transcribe/status?session=…&since=<line-id>` (also the heartbeat).

### Whisper install (not in git)
Model + binaries (~150 MB) live outside the repo at
`~/.local/share/adsb-whisper/` (`bin/whisper-cli`, `bin/whisper-server`
+ `libwhisper`/`libggml` .so files, `models/ggml-base.en.bin`,
sha256 `a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002`).
To rebuild from scratch:

    sudo apt install ffmpeg cmake build-essential
    git clone https://github.com/ggml-org/whisper.cpp
    cd whisper.cpp && cmake -B build && cmake --build build -j
    ./models/download-ggml-model.sh base.en
    mkdir -p ~/.local/share/adsb-whisper/{bin,models}
    cp build/bin/whisper-cli build/bin/whisper-server \
       build/bin/libwhisper.so* build/bin/libggml*.so* \
       ~/.local/share/adsb-whisper/bin/
    cp models/ggml-base.en.bin ~/.local/share/adsb-whisper/models/

## FAA chart layers (Dec 19, 2026)

Sidebar **Map** picker: Current map (streets, default) / FAA
Sectional / FAA TAC. Choice persists in `localStorage['ChartLayer']`
and is restored on refresh. Chart tiles come from FAA Aeronautical
Information Services via ArcGIS (`VFR_Sectional` / `VFR_Terminal`
MapServer tile services, updated 09-03-2026 per service metadata),
loaded directly by the browser over HTTPS — never proxied through
the Air. Attribution: "FAA Aeronautical Information Services".

Chart tiles draw **over** the street base map, so areas without
chart coverage (Mexico, ocean edges — sectional tiles there are
transparent PNGs, TAC tiles 404 and render blank) show streets
underneath. Tile requests are clamped to the published LOD ranges
(sectional z8–12, TAC z10–12; ArcGIS 404s outside them), so
OpenLayers up/downscales the nearest chart tiles: sectional is
shown at map zoom 7–14, TAC at zoom 9–14 (try TAC at zoom 11 over
San Diego); outside those zooms the street map shows and the picker
hint says which way to zoom. Aircraft icons/trails/route/highlight
draw above the chart. **Not for navigation.**

## Modern UI prototype (Dec 20, 2026)

Stan-approved concept built alongside the classic UI, which is
untouched: **http://100.86.171.7:8080/dump1090/modern.html**
(Tailscale; `http://127.0.0.1:8080/dump1090/modern.html` on the Air).
Dark, map-first layout with floating panels: header with live count,
data source/age and search (callsign/tail/airport); category filter
chips with counts; selected-aircraft card (type/make/model, route
with the same VRS/adsbdb lookup and 200 nm plausibility rule, four
big stats, details expand); LiveATC player card with the same
transcribe-and-highlight behavior (magenta ring, click-to-select,
one session, busy in a second tab); Streets / FAA Sectional / FAA
TAC / Dark layer switcher (charts over streets, persisted); legend,
range rings, smoothed selected trail (all-aircraft trails behind a
toggle), nearest-to-KMYF list, responsive bottom-sheet rail.
Files: `html/modern.html`, `html/modern.css`, `html/modern.js`
(reuses bundled OpenLayers 3.17, `config.js` palette,
`planeObject.js` classify/smooth). Pure helpers are unit-tested:
`node tests/test_modern_ui.js`. `modern.html?selftest=1` exercises
selection plus two successive highlight rings and reports in-page.

## Plus One Flyers red (Dec 20, 2026)

Plus One Flyers fleet aircraft are colored **red on both maps**
(classic and modern), overriding category color; emergency squawk
is also red and the magenta transcription ring stays distinct.
The 80-tail fleet list lives in one shared file, `html/plusone.js`
(ScheduleMaster, extracted 2026-12-20), loaded by both
`gmap.html` and `modern.html`; matching is on registration, then
callsign (GA callsign = tail). Classic: palette entry in
`config.js`, override in `planeObject.js` getMarkerColor, legend
entry in `gmap.html`. Modern: red markers, "Plus One" filter chip
with live count, legend entry, selected-card badge.

## Auto-tune on aircraft select (Dec 20, 2026)

Both maps have an **"Auto-tune on select"** toggle in the LiveATC
player (default off, persisted in `localStorage['AutoTuneOnSelect']`,
shared by classic + modern). ADS-B does not broadcast the frequency
an aircraft is on, so shared `html/autotune.js` infers the likely
facility from position, altitude, vertical rate, heading and ground
state: ground/pattern/final at SAN/MYF/SEE/CRQ/SNA -> that tower
(SAN ground uses the combined ramp/del/gnd/twr feed; SNA uses
119.900, never the dead 126.800 feed); San Diego terminal traffic ->
SoCal sector by bearing from KSAN (East 124.350, NW 125.300, West
119.600, Del Mar 127.300, South Bay 125.150); above FL180, GA
enroute, low near a no-feed tower (Miramar/Brown/Oceanside), or
outside the terminal area -> **no switch**, with the reason shown in
the player. Selecting an aircraft (map, search, transcript line,
nearest list, classic table) retunes the feed if playing
(transcription follows) or sets the picker if not (no autoplay).
Manual feed change wins until the next selection. Sector boundaries
are approximations; handoffs can precede/follow the switch.
Tests: `node tests/test_autotune.js`.
