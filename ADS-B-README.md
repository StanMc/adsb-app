# ADS-B ground station (MacBook Air, Linux Mint)

Set up Dec 17, 2026. Receive-only. No feeding to FlightAware/ADSBExchange/etc. is enabled.

## Map
- From a Tailscale device: http://100.86.171.7:8080/dump1090/
- On the Air itself: http://127.0.0.1:8080/dump1090/
- The web server listens only on Tailscale + localhost, port 8080. Not on the home LAN, not public.
- dump1090 data ports (30002 raw, 30003 SBS, 30005 Beast) bind to 127.0.0.1 only. Input ports are disabled.

## Software
- Mint/Ubuntu packages: rtl-sdr, dump1090-mutability, lighttpd (all from the distro repos).
- Reference location is approximate: 32.94, -117.14. JSON location accuracy is "approximate".
- Gain is set to max and PPM to 0; tune gain after the dongle arrives if strong-signal overload shows up.
- DVB-T kernel modules are blacklisted in /etc/modprobe.d/blacklist-rtl-sdr.conf so they do not claim the dongle.
- A udev rule (/etc/udev/rules.d/99-adsb-dump1090.rules) starts the receiver when a common RTL-SDR (0bda:2838 or 0bda:2832) is plugged in.
- systemd override: /etc/systemd/system/dump1090-mutability.service.d/override.conf
  Runs as user dump1090 (plugdev group), hardened, no auto-restart loop while no dongle is present.

## Useful commands
- rtl_test -t                         # is the dongle seen?
- systemctl status dump1090-mutability lighttpd
- journalctl -u dump1090-mutability -f
- sudo systemctl restart dump1090-mutability
- curl http://127.0.0.1:8080/dump1090/data/aircraft.json

## Hardware still needed
- RTL-SDR USB receiver (RTL-SDR Blog V4 or Nooelec NESDR class; avoid the cheapest generic DVB-T sticks).
- 1090 MHz antenna. Indoor near a window works to start; higher and outdoors is much better.
- Short, low-loss coax if the antenna is remote from the Air. A USB extension can help move the dongle away from laptop noise/heat.

## Notes
- Until a dongle is plugged in, dump1090 exits with "No supported RTLSDR devices found" and aircraft.json returns 404. That is expected.
- Backups of edited configs: /etc/default/dump1090-mutability.bak-20261217 and /etc/lighttpd/lighttpd.conf.bak-20261217

## Web-feed bridge (Dec 18, 2026)
Stan decided not to buy RTL-SDR hardware (cost). Instead, ~/adsb-web-bridge.py
(systemd service adsb-web-bridge, enabled at boot, runs as stanley) polls the
free adsb.lol API every 10 s for aircraft within 75 nm of the approximate
reference point 32.94, -117.14 and writes aircraft.json/receiver.json in
dump1090-mutability format to /run/dump1090-mutability/, so the same map page
shows live aggregated internet traffic. This is NOT local reception; data is
slightly delayed/filtered, and adsb.lol sees the Air's IP + approximate point.
The dump1090-mutability receiver service is disabled. If a dongle is ever
added: sudo systemctl stop adsb-web-bridge && sudo systemctl disable
adsb-web-bridge, then enable/start dump1090-mutability (both write the same
aircraft.json). Bridge logs: journalctl -u adsb-web-bridge -f

Update Dec 18, 2026 evening: radius widened to 500 nm at Stans request.
adsb.lol caps one query at 250 nm ("radius exceeds 250 NM") and rate-limits
bursts (HTTP 429), so the bridge tiles the disc with 7 queries (center + 6
ring centers 433 nm out) spaced 9 s apart; each tile refreshes about once a
minute and the merged aircraft.json is rewritten after each tile. First full
cycle: 953 aircraft, farthest 498 nm.

## LiveATC panel (Phase 1, Dec 18, 2026)
The map sidebar has a LiveATC player: feed picker (Local Towers + SoCal
Approach, 16 feeds), play/pause, volume. Audio comes from ~/liveatc-proxy.py
(systemd liveatc-proxy, enabled at boot, runs as stanley), a Python-stdlib
proxy on port 8081 bound to 127.0.0.1 + 100.86.171.7 (Tailscale) only.
It holds ONE upstream connection per feed to d.liveatc.net, only while a
listener is attached, and fans it out to browsers. Personal listening only;
nothing is recorded and nothing is exposed to LAN/public.
Endpoints: /feeds.json, /health, /stream/<mount>.
Phase 2 tap: on_audio_chunk() in liveatc-proxy.py sees every upstream MP3
chunk in sync with playback; transcription hooks in there.
UI: /usr/share/dump1090-mutability/html/liveatc.js plus one script tag added
to gmap.html (backup gmap.html.bak-20261218-182254 in same directory).
Revert: sudo systemctl disable --now liveatc-proxy; restore gmap.html from
the .bak; sudo rm html/liveatc.js.
Known issue Dec 18 2026: ksna2_twr (KSNA Tower 02L/20R 126.800) returns
404 "Not Available" from the stream server although LiveATC lists it UP;
kept in the picker. The other 15 feeds verified streaming through the proxy.
Logs: journalctl -u liveatc-proxy -f

## Aircraft type / make-model / route (Dec 18, 2026)
- Bridge passes through t (ICAO type), r (registration), squawk, category
  from adsb.lol. adsb.lol sends no desc field, so the bridge derives
  desc (make/model, e.g. "Boeing 737-800") from t via a built-in
  TYPE_DESC table in ~/adsb-web-bridge.py (~320 types).
- Map table has a sortable Type column after Flight (hover shows
  make/model). Selected-plane box shows make/model in bold and, for
  airline callsigns, "Route (scheduled, by callsign)" looked up from
  api.adsbdb.com in the browser, cached per callsign per session.
  Callsign routes can occasionally be wrong (charters/reused numbers).
- Backups of stock map files: gmap.html/script.js/planeObject.js
  .bak-20261219-023317 in /usr/share/dump1090-mutability/html/;
  bridge backup ~/adsb-web-bridge.py.bak-20261218.

Update Dec 18, 2026 evening (Stan feedback): Type column removed from
the aircraft table (it could show squawk values with a stale cached
script.js). Type now shown only in the selected-plane box as
"Type: C172 — Cessna 172 Skyhawk" (code + make/model; code only if
desc unknown; row hidden if both unknown). Registration and route
line unchanged. Local script tags in gmap.html carry cache-busting
?v=20261218-1847 (config.js, planeObject.js, script.js, liveatc.js),
so a normal refresh picks up changes. Backups:
gmap.html.bak-20261218-184732, script.js.bak-20261218-184732.

Update Dec 18, 2026 evening (route line): selecting an aircraft with a
published route now draws a blue great-circle line on the map from
origin to destination airport, with labeled endpoint markers (ICAO
code). Line is for the selected aircraft only; it clears on deselect
or when the selected plane has no route (GA/N-number/unknown), and
does not move/zoom the map. Implemented in script.js
(drawRouteLine/greatCirclePoints, RouteFeatures layer
"selected_route"); route cache now stores origin/destination
coordinates from api.adsbdb.com. Cache-bust bumped to
?v=20261218-1851. Backups: gmap.html.bak-20261219-025117,
script.js.bak-20261219-025117.

## Rate-limit fix (Dec 18, 2026 evening)
adsb.lol began returning HTTP 429 on every tile ~20:07 PT; the old
backoff kept querying every 120 s, likely extending the limit, and the
300 s tile expiry emptied the map. Bridge updated:
- Tile spacing 9 s -> 15 s (full 500 nm cycle ~105 s).
- On HTTP 429: pause ALL queries 10 min, doubling on repeated 429s up
  to 30 min; Retry-After honored if sent.
- Last-known aircraft keep being served (seen/seen_pos age honestly);
  tiles no longer expire into an empty map. Tile cache persists in
  /run/dump1090-mutability/tile-cache.json across restarts
  (RuntimeDirectoryPreserve=yes drop-in for adsb-web-bridge).
- receiver.json version gains "(stale)" when data is >3 min old.
Backup of previous script: ~/adsb-web-bridge.py.bak-20261218-2035

Update Dec 18, 2026 20:38 PT: radius reduced 500 -> 250 nm at Stan's
direction after the rate limit. Single adsb.lol query (dist/250) polled
every 20 s (3 calls/min), no tiling. Rate-limit cooldown is now
persisted in /run/dump1090-mutability/cooldown.json so restarts cannot
break it; deployment preserved the cooldown running until 20:46 PT.

## LiveATC fix Dec 18 20:42 PT
Feed selector was empty: proxy lacked CORS header, browser blocked feeds.json fetch (:8080 -> :8081 cross-origin), Play then requested empty mount. Fixed: Access-Control-Allow-Origin on all proxy responses, read1() prompt flushing, panel guards empty selection, cache-bust bumped.

## Source control (Dec 18, 2026)
Local git repo at ~/adsb-app (no remote). Edit there, commit with
why, then ./deploy.sh [--restart] to copy to live locations.
History before Dec 18 20:50 reconstructed from .bak files.

- Feed sources (Dec 18, 2026): adsb.lol primary, adsb.fi fallback; per-source persisted 429 cooldowns, immediate failover, primary retried after cooldown; receiver.json names active source. airplanes.live requires an API key (403), not used.

Update Dec 19, 2026 (route source + plausibility): route lookup now
uses VRS standing data via adsb.lol first
(https://vrs-standing-data.adsb.lol/routes/<XX>/<CALLSIGN>.json,
CORS *, multi-leg routes supported) with adsbdb as fallback only.
Reason: adsbdb had a stale KGSP-KBWI for SWA4772 while the aircraft
was landing at KSAN from KBNA; standing data had KBNA-KSAN correct,
and also beat adsbdb on ASA2625/SWA4991/UAL729 spot checks that
night. A plausibility check now measures the selected aircraft's
distance to the nearest leg of the claimed route (great-circle
segment distance, re-evaluated on every refresh as it moves): within
200 nm the blue line draws for that leg; farther away the line is
suppressed and the route text says it doesn't match the aircraft
position, with the off-route distance. script.js cache-bust
20261219-0145.

## Trail history + smoothing (Dec 19, 2026)
- Bridge writes slim `history_N.json` snapshots (position-only records)
  every 30 s into /run/dump1090-mutability/, ring of 90 = 45 minutes.
  receiver.json carries `"history": <count>`; the map replays the
  snapshots on load, so aircraft trails survive a page refresh (and
  exist even if the page was closed). Only successful fetches are
  snapshotted; a stale/non-contiguous set is discarded on startup.
- Trails render smoothed (Chaikin corner-cutting, 2 iterations,
  endpoints exact) so 20 s sampling no longer draws unnatural corners.
  Estimated (dashed) segments stay unsmoothed. Trails break instead of
  connecting across gaps >180 s or implausible jumps (>1000 kt).

## Aircraft colors by category (Dec 19, 2026)
Markers are colored by aircraft category instead of altitude (Stan's
choice): steel blue = airliner/large jet, purple = bizjet/turboprop,
amber = light GA, teal = helicopter, olive = military, gray = ground
or unknown, red = emergency squawk (7500/7600/7700). Legend is at the
bottom of the sidebar. Selected aircraft brightens; stale positions
pale. Altitude remains in the table and selected box. Trails keep
their existing colors (black air / green ground / dashed estimated).
