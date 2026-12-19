# ADS-B app (MacBook Air)

Local-only git repo for Stan's ADS-B map application. No remote.

## Layout
- `bridge/` — adsb.lol web-feed bridge (live: `~/adsb-web-bridge.py`)
- `proxy/` — LiveATC proxy (live: `~/liveatc-proxy.py`)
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
