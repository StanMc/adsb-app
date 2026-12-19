#!/usr/bin/env python3
"""Web-feed bridge for the dump1090 map on Stan's MacBook Air.

Polls the free adsb.lol API for aircraft near an approximate reference
point and writes them in the aircraft.json format that the
dump1090-mutability map page reads. This is aggregated internet data,
not local reception. Installed Dec 18, 2026 after Stan decided not to
buy RTL-SDR hardware.

Radius: Stan asked for 500 nm. The API caps one query at 250 nm, so
the disc is tiled with 7 queries (center + 6 ring centers 433 nm out,
hexagonal tiling) spaced 9 s apart to stay under the API rate limit
(a rapid burst earned HTTP 429 on Dec 18, 2026). Each tile refreshes
about once a minute; the merged map file is rewritten after each tile.

Stop this service before starting the real dump1090 receiver service:
both write /run/dump1090-mutability/aircraft.json.
"""
import json
import math
import os
import sys
import time
import urllib.error
import urllib.request

LAT = 32.94          # approximate reference point (Rancho Penasquitos area)
LON = -117.14
RADIUS_NM = 500
TILE_RADIUS_NM = 250
TILE_SPACING_SECONDS = 9
TILE_MAX_AGE_SECONDS = 300
OUT_DIR = os.environ.get("ADSB_BRIDGE_OUT", "/run/dump1090-mutability")
USER_AGENT = "stan-adsb-web-bridge/1.0 (personal map)"


def log(msg):
    print(msg, flush=True)


def atomic_write(path, payload):
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(payload, f)
    os.chmod(tmp, 0o644)
    os.replace(tmp, path)


def destination(lat, lon, bearing_deg, dist_nm):
    d = dist_nm / 3440.065
    b = math.radians(bearing_deg)
    p1 = math.radians(lat)
    l1 = math.radians(lon)
    p2 = math.asin(math.sin(p1) * math.cos(d)
                   + math.cos(p1) * math.sin(d) * math.cos(b))
    l2 = l1 + math.atan2(math.sin(b) * math.sin(d) * math.cos(p1),
                         math.cos(d) - math.sin(p1) * math.sin(p2))
    return round(math.degrees(p2), 4), round(math.degrees(l2), 4)


def distance_nm(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 3440.065 * 2 * math.asin(math.sqrt(a))


TILES = [(LAT, LON)] + [destination(LAT, LON, b, 433) for b in range(0, 360, 60)]


def convert(ac):
    """adsb.lol (tar1090-style) record -> dump1090-mutability record."""
    out = {"hex": ac.get("hex", "")}
    flight = (ac.get("flight") or "").strip()
    if flight:
        out["flight"] = flight
    if ac.get("lat") is not None and ac.get("lon") is not None:
        out["lat"] = ac["lat"]
        out["lon"] = ac["lon"]
    alt = ac.get("alt_baro")
    if isinstance(alt, (int, float)):
        out["altitude"] = int(alt)
    elif alt == "ground":
        out["altitude"] = 0
    rate = ac.get("baro_rate", ac.get("geom_rate"))
    if isinstance(rate, (int, float)):
        out["vert_rate"] = int(rate)
    if isinstance(ac.get("track"), (int, float)):
        out["track"] = int(round(ac["track"])) % 360
    if isinstance(ac.get("gs"), (int, float)):
        out["speed"] = int(round(ac["gs"]))
    if isinstance(ac.get("seen"), (int, float)):
        out["seen"] = ac["seen"]
    if isinstance(ac.get("seen_pos"), (int, float)):
        out["seen_pos"] = ac["seen_pos"]
    if isinstance(ac.get("messages"), (int, float)):
        out["messages"] = int(ac["messages"])
    if isinstance(ac.get("rssi"), (int, float)):
        out["rssi"] = ac["rssi"]
    return out


def fetch_tile(lat, lon):
    url = f"https://api.adsb.lol/v2/lat/{lat}/lon/{lon}/dist/{TILE_RADIUS_NM}"
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.load(resp)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    atomic_write(os.path.join(OUT_DIR, "receiver.json"), {
        "lat": LAT,
        "lon": LON,
        "version": "web bridge (adsb.lol, 500 nm)",
        "refresh": 10000,
    })
    log(f"adsb web bridge: {len(TILES)} tiles x {TILE_RADIUS_NM} nm covering "
        f"{RADIUS_NM} nm around {LAT},{LON}, {TILE_SPACING_SECONDS}s apart -> {OUT_DIR}")
    tile_cache = {}   # tile index -> (fetched_at, {hex: record})
    messages_total = 0
    tile_idx = 0
    spacing = TILE_SPACING_SECONDS
    while True:
        started = time.time()
        lat, lon = TILES[tile_idx]
        try:
            data = fetch_tile(lat, lon)
            records = {}
            for ac in data.get("ac") or []:
                if not ac.get("hex"):
                    continue
                if ac.get("lat") is not None and ac.get("lon") is not None:
                    if distance_nm(LAT, LON, ac["lat"], ac["lon"]) > RADIUS_NM:
                        continue
                records[ac["hex"]] = convert(ac)
            tile_cache[tile_idx] = (time.time(), records)
            spacing = TILE_SPACING_SECONDS
        except urllib.error.HTTPError as e:
            spacing = min(spacing * 2, 120)
            log(f"tile {tile_idx} ({lat},{lon}) HTTP {e.code}; spacing now {spacing}s")
        except Exception as e:
            log(f"tile {tile_idx} ({lat},{lon}) failed: {e}")
        # Merge fresh tiles, freshest record per hex wins.
        now = time.time()
        merged = {}
        for fetched_at, records in tile_cache.values():
            if now - fetched_at > TILE_MAX_AGE_SECONDS:
                continue
            for hex_id, rec in records.items():
                prev = merged.get(hex_id)
                if prev is None or rec.get("seen_pos", 999) < prev.get("seen_pos", 999):
                    merged[hex_id] = rec
        if merged:
            messages_total += len(merged)
            atomic_write(os.path.join(OUT_DIR, "aircraft.json"), {
                "now": now,
                "messages": messages_total,
                "aircraft": list(merged.values()),
            })
        tile_idx = (tile_idx + 1) % len(TILES)
        elapsed = time.time() - started
        time.sleep(max(1.0, spacing - elapsed))


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(0)
