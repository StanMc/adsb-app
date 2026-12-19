#!/usr/bin/env python3
"""Web-feed bridge for the dump1090 map on Stan's MacBook Air.

Polls free community ADS-B APIs (adsb.lol primary, adsb.fi fallback)
for aircraft near an approximate reference
point and writes them in the aircraft.json format that the
dump1090-mutability map page reads. This is aggregated internet data,
not local reception. Installed Dec 18, 2026 after Stan decided not to
buy RTL-SDR hardware.

Radius: Stan asked for 500 nm Dec 18, 2026, then reduced it to
250 nm the same evening after adsb.lol rate-limited the 7-tile setup.
250 nm is a single API query (the API cap), polled every 20 s
(3 calls/min) -- fewer calls than the tiling made, fresher data.

Rate-limit behavior: cooldowns are PER SOURCE (persisted). On HTTP 429
from one source (10 min, doubling to 30 min, longer if Retry-After
says so) the bridge fails over to the next source immediately instead
of going dark, and retries the primary once its cooldown expires.
airplanes.live was tested Dec 18, 2026 and now requires an API key
(HTTP 403), so it is not a source. While every source is limited it
keeps serving last-known aircraft with honestly aging seen/seen_pos
values, and receiver.json is marked "(stale)".

Stop this service before starting the real dump1090 receiver service:
both write /run/dump1090-mutability/aircraft.json.
"""
import email.utils
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import timezone

LAT = 32.94          # approximate reference point (Rancho Penasquitos area)
LON = -117.14
RADIUS_NM = 250
TILE_RADIUS_NM = 250
TILE_SPACING_SECONDS = 20  # poll interval for the single query
COOLDOWN_BASE_SECONDS = 600     # first 429: pause all queries 10 min
COOLDOWN_MAX_SECONDS = 1800     # repeated 429s double up to 30 min
STALE_AFTER_SECONDS = 180       # mark receiver.json stale past this
# Trail history (Dec 19, 2026, Stan's request): the map page already
# knows how to replay dump1090-style history_N.json snapshots on load
# (receiver.json "history" = snapshot count), but the bridge never
# wrote any, so a page refresh lost every aircraft trail. Snapshot
# slim position records every 30 s, keep 90 (45 minutes), ring-buffer
# style in OUT_DIR so history survives bridge restarts too. Only
# successful fetches are snapshotted -- never stale aged data.
HISTORY_INTERVAL_SECONDS = 30
HISTORY_MAX_SNAPSHOTS = 90      # 90 x 30 s = 45 minutes of trails
OUT_DIR = os.environ.get("ADSB_BRIDGE_OUT", "/run/dump1090-mutability")
USER_AGENT = "stan-adsb-web-bridge/1.0 (personal map)"
# Ordered sources: primary first. Both are tar1090-style JSON; adsb.lol
# uses top-level "ac", adsb.fi uses "aircraft" (and even sends desc).
SOURCES = [
    {"name": "adsb.lol",
     "url": "https://api.adsb.lol/v2/lat/{lat}/lon/{lon}/dist/{dist}"},
    {"name": "adsb.fi",
     "url": "https://opendata.adsb.fi/api/v2/lat/{lat}/lon/{lon}/dist/{dist}"},
]


# ICAO type designator -> make/model. adsb.lol does not send a "desc"
# field (verified Dec 18, 2026), so the bridge derives it from "t".
# Covers the types actually seen near San Diego plus common
# US traffic; unknown codes simply get no desc.
TYPE_DESC = {
    # Airbus / Boeing airliners
    "A19N": "Airbus A319neo", "A20N": "Airbus A320neo", "A21N": "Airbus A321neo",
    "A318": "Airbus A318", "A319": "Airbus A319", "A320": "Airbus A320",
    "A321": "Airbus A321", "A332": "Airbus A330-200", "A333": "Airbus A330-300",
    "A339": "Airbus A330-900neo", "A343": "Airbus A340-300", "A346": "Airbus A340-600",
    "A359": "Airbus A350-900", "A35K": "Airbus A350-1000", "A388": "Airbus A380-800",
    "BCS1": "Airbus A220-100", "BCS3": "Airbus A220-300",
    "B712": "Boeing 717-200", "B721": "Boeing 727-100", "B722": "Boeing 727-200",
    "B732": "Boeing 737-200", "B733": "Boeing 737-300", "B734": "Boeing 737-400",
    "B735": "Boeing 737-500", "B736": "Boeing 737-600", "B737": "Boeing 737-700",
    "B738": "Boeing 737-800", "B739": "Boeing 737-900",
    "B37M": "Boeing 737 MAX 7", "B38M": "Boeing 737 MAX 8",
    "B39M": "Boeing 737 MAX 9", "B3XM": "Boeing 737 MAX 10",
    "B741": "Boeing 747-100", "B742": "Boeing 747-200", "B743": "Boeing 747-300",
    "B744": "Boeing 747-400", "B748": "Boeing 747-8", "BLCF": "Boeing 747 Dreamlifter",
    "B752": "Boeing 757-200", "B753": "Boeing 757-300",
    "B762": "Boeing 767-200", "B763": "Boeing 767-300", "B764": "Boeing 767-400",
    "B772": "Boeing 777-200", "B773": "Boeing 777-300", "B77L": "Boeing 777-200LR",
    "B77W": "Boeing 777-300ER", "B778": "Boeing 777-8", "B779": "Boeing 777-9",
    "B788": "Boeing 787-8", "B789": "Boeing 787-9", "B78X": "Boeing 787-10",
    # Regional / other airliners
    "CRJ1": "Bombardier CRJ100", "CRJ2": "Bombardier CRJ200",
    "CRJ7": "Bombardier CRJ700", "CRJ9": "Bombardier CRJ900", "CRJX": "Bombardier CRJ1000",
    "E135": "Embraer ERJ-135", "E145": "Embraer ERJ-145",
    "E170": "Embraer E170", "E75S": "Embraer E175 (short wing)",
    "E75L": "Embraer E175", "E190": "Embraer E190", "E195": "Embraer E195",
    "E290": "Embraer E190-E2", "E295": "Embraer E195-E2",
    "DH8A": "De Havilland Dash 8-100", "DH8B": "De Havilland Dash 8-200",
    "DH8C": "De Havilland Dash 8-300", "DH8D": "De Havilland Dash 8-400",
    "AT43": "ATR 42-300", "AT45": "ATR 42-500", "AT72": "ATR 72",
    "AT75": "ATR 72-500", "AT76": "ATR 72-600", "SF34": "Saab 340",
    "SW4": "Fairchild Swearingen Metroliner", "J328": "Dornier 328JET",
    "MD11": "McDonnell Douglas MD-11", "MD82": "McDonnell Douglas MD-82",
    "MD83": "McDonnell Douglas MD-83", "MD88": "McDonnell Douglas MD-88",
    "MD90": "McDonnell Douglas MD-90", "DC10": "McDonnell Douglas DC-10",
    # Business jets
    "CL30": "Bombardier Challenger 300", "CL35": "Bombardier Challenger 350",
    "CL60": "Bombardier Challenger 600/604/605", "CL65": "Bombardier Challenger 650",
    "GL5T": "Bombardier Global 5000", "GLEX": "Bombardier Global Express",
    "GL7T": "Bombardier Global 7500",
    "GLF4": "Gulfstream IV", "GLF5": "Gulfstream V", "GLF6": "Gulfstream G650",
    "GA5C": "Gulfstream G500", "GA6C": "Gulfstream G600", "GA7C": "Gulfstream G700",
    "G150": "Gulfstream G150", "G280": "Gulfstream G280",
    "C25A": "Cessna Citation CJ2", "C25B": "Cessna Citation CJ3",
    "C25C": "Cessna Citation CJ4", "C500": "Cessna Citation I",
    "C501": "Cessna Citation I/SP", "C510": "Cessna Citation Mustang",
    "C525": "Cessna CitationJet", "C526": "Cessna CitationJet (525A)",
    "C550": "Cessna Citation II", "C551": "Cessna Citation II/SP",
    "C560": "Cessna Citation V", "C56X": "Cessna Citation Excel/XLS",
    "C650": "Cessna Citation III/VI/VII", "C680": "Cessna Citation Sovereign",
    "C68A": "Cessna Citation Latitude", "C700": "Cessna Citation Longitude",
    "C750": "Cessna Citation X",
    "E50P": "Embraer Phenom 100", "E55P": "Embraer Phenom 300",
    "E545": "Embraer Legacy 450", "E550": "Embraer Legacy 500",
    "E35L": "Embraer Legacy 600/650",
    "F2TH": "Dassault Falcon 2000", "F900": "Dassault Falcon 900",
    "FA50": "Dassault Falcon 50", "FA7X": "Dassault Falcon 7X",
    "FA8X": "Dassault Falcon 8X", "F2EX": "Dassault Falcon 2000EX",
    "H25B": "Hawker 800", "H25C": "Hawker 1000", "HA4T": "Hawker 4000",
    "LJ35": "Learjet 35", "LJ40": "Learjet 40", "LJ45": "Learjet 45",
    "LJ60": "Learjet 60", "LJ70": "Learjet 70", "LJ75": "Learjet 75",
    "GALX": "IAI Galaxy / Gulfstream G200", "ASTR": "IAI Astra",
    "HDJT": "HondaJet", "SF50": "Cirrus Vision Jet",
    "EA50": "Eclipse 500", "PRM1": "Raytheon Premier I",
    "BE40": "Beechjet 400", "MU30": "Mitsubishi MU-300 Diamond",
    # Turboprops / utility
    "PC12": "Pilatus PC-12", "PC24": "Pilatus PC-24",
    "TBM7": "Daher TBM 700/850", "TBM8": "Daher TBM 850",
    "TBM9": "Daher TBM 900/910/930", "TBM10": "Daher TBM 960",
    "BE20": "Beechcraft King Air 200", "B200": "Beechcraft King Air 200",
    "BE30": "Beechcraft King Air 300", "B350": "Beechcraft King Air 350",
    "BE9L": "Beechcraft King Air 90", "BE10": "Beechcraft King Air 100",
    "C208": "Cessna 208 Caravan", "C20B": "Cessna 208B Grand Caravan",
    "C425": "Cessna 425 Conquest I", "C441": "Cessna 441 Conquest II",
    "P06T": "Tecnam P2006T", "P180": "Piaggio Avanti",
    "DHC2": "De Havilland Beaver", "DHC3": "De Havilland Otter",
    "DHC6": "De Havilland Twin Otter", "C212": "CASA C-212 Aviocar",
    "AN12": "Antonov An-12", "AN124": "Antonov An-124", "IL76": "Ilyushin Il-76",
    # GA piston
    "C120": "Cessna 120", "C140": "Cessna 140", "C150": "Cessna 150",
    "C152": "Cessna 152", "C170": "Cessna 170", "C172": "Cessna 172 Skyhawk",
    "C175": "Cessna 175 Skylark", "C177": "Cessna 177 Cardinal",
    "C180": "Cessna 180", "C182": "Cessna 182 Skylane",
    "C185": "Cessna 185 Skywagon", "C188": "Cessna 188 AgWagon",
    "C206": "Cessna 206 Stationair", "C207": "Cessna 207",
    "C210": "Cessna 210 Centurion", "C303": "Cessna 303 Crusader",
    "C310": "Cessna 310", "C335": "Cessna 335", "C336": "Cessna 336 Skymaster",
    "C337": "Cessna 337 Skymaster", "C340": "Cessna 340",
    "C401": "Cessna 401", "C402": "Cessna 402", "C404": "Cessna 404 Titan",
    "C414": "Cessna 414 Chancellor", "C421": "Cessna 421 Golden Eagle",
    "P28A": "Piper PA-28 Cherokee/Warrior/Archer", "P28B": "Piper PA-28 Dakota",
    "P28R": "Piper PA-28R Arrow", "P28T": "Piper PA-28 Turbo Arrow",
    "P32R": "Piper PA-32R Lance/Saratoga", "P32T": "Piper PA-32 Turbo Saratoga",
    "PA18": "Piper PA-18 Super Cub", "PA20": "Piper PA-20 Pacer",
    "PA22": "Piper PA-22 Tri-Pacer", "PA23": "Piper PA-23 Apache/Aztec",
    "PA24": "Piper PA-24 Comanche", "PA30": "Piper PA-30 Twin Comanche",
    "PA31": "Piper PA-31 Navajo", "PA34": "Piper PA-34 Seneca",
    "PA38": "Piper PA-38 Tomahawk", "PA44": "Piper PA-44 Seminole",
    "PA46": "Piper PA-46 Malibu/Meridian/M500", "PA60": "Piper PA-60 Aerostar",
    "M20P": "Mooney M20", "M20T": "Mooney M20 Turbo",
    "BE33": "Beechcraft Bonanza 33", "BE35": "Beechcraft Bonanza 35",
    "BE36": "Beechcraft Bonanza 36", "BE55": "Beechcraft Baron 55",
    "BE58": "Beechcraft Baron 58", "BE60": "Beechcraft Duke",
    "BE76": "Beechcraft Duchess", "BE77": "Beechcraft Skipper",
    "BE23": "Beechcraft Musketeer/Sundowner", "BE24": "Beechcraft Sierra",
    "SR20": "Cirrus SR20", "SR22": "Cirrus SR22", "S22T": "Cirrus SR22T",
    "DA20": "Diamond DA20 Katana", "DA40": "Diamond DA40",
    "DA42": "Diamond DA42 Twin Star", "DA62": "Diamond DA62",
    "DV20": "Diamond DV20", "PIAT": "Piper? (unknown code PIAT)",
    "RV6": "Van's RV-6", "RV7": "Van's RV-7", "RV8": "Van's RV-8",
    "RV9": "Van's RV-9", "RV10": "Van's RV-10", "RV12": "Van's RV-12",
    "RV14": "Van's RV-14", "GLID": "Glider", "ULAC": "Ultralight",
    "GYRO": "Gyrocopter", "BALL": "Balloon", "SHIP": "Airship",
    "SLG2": "Sling 2", "ST75": "Boeing-Stearman Kaydet",
    "T6": "North American T-6 Texan", "P51": "North American P-51 Mustang",
    # Helicopters
    "R22": "Robinson R22", "R44": "Robinson R44", "R66": "Robinson R66",
    "AS50": "Airbus AS350 Ecureuil / H125", "AS55": "Airbus AS355 Ecureuil 2",
    "AS65": "Airbus AS365 Dauphin", "EC20": "Airbus EC120 Colibri",
    "EC30": "Airbus EC130", "EC35": "Airbus EC135 / H135",
    "EC45": "Airbus EC145 / H145", "EC55": "Airbus EC155",
    "EC75": "Airbus H175", "H500": "MD Helicopters MD 500",
    "MD52": "MD Helicopters MD 520N", "MD60": "MD Helicopters MD 600N",
    "EXPL": "MD Helicopters MD 900 Explorer",
    "B06": "Bell 206 JetRanger", "B06T": "Bell 206 TwinRanger",
    "B407": "Bell 407", "B412": "Bell 412", "B429": "Bell 429",
    "B430": "Bell 430", "B505": "Bell 505", "UH1": "Bell UH-1 Iroquois",
    "H47": "Boeing CH-47 Chinook", "H53": "Sikorsky CH-53",
    "H60": "Sikorsky UH-60 Black Hawk", "S61": "Sikorsky S-61",
    "S64": "Sikorsky S-64 Skycrane", "S76": "Sikorsky S-76",
    "S92": "Sikorsky S-92", "AW13": "Leonardo AW139",
    "AW16": "Leonardo AW169", "AW18": "Leonardo AW189",
    "A109": "Leonardo A109", "A119": "Leonardo AW119 Koala",
    "BK17": "MBB/Kawasaki BK 117", "EH10": "Leonardo AW101",
    "V22": "Bell Boeing V-22 Osprey",
    # Military / other common
    "C130": "Lockheed C-130 Hercules", "C30J": "Lockheed C-130J Super Hercules",
    "C17": "Boeing C-17 Globemaster III", "C5M": "Lockheed C-5M Super Galaxy",
    "K35R": "Boeing KC-135 Stratotanker", "KC46": "Boeing KC-46 Pegasus",
    "E3TF": "Boeing E-3 Sentry AWACS", "E6": "Boeing E-6 Mercury",
    "P8": "Boeing P-8 Poseidon", "P3": "Lockheed P-3 Orion",
    "F15": "McDonnell Douglas F-15 Eagle", "F16": "Lockheed Martin F-16 Fighting Falcon",
    "F18": "McDonnell Douglas F/A-18 Hornet", "F18S": "Boeing F/A-18 Super Hornet",
    "F35": "Lockheed Martin F-35 Lightning II", "F22": "Lockheed Martin F-22 Raptor",
    "A10": "Fairchild Republic A-10 Thunderbolt II",
    "B1": "Rockwell B-1 Lancer", "B52": "Boeing B-52 Stratofortress",
    "U2": "Lockheed U-2", "T38": "Northrop T-38 Talon",
    "T6": "North American T-6 Texan", "TEX2": "Beechcraft T-6 Texan II",
    "E2": "Northrop Grumman E-2 Hawkeye", "C2": "Grumman C-2 Greyhound",
    "Q4": "Northrop Grumman RQ-4 Global Hawk",
    "C162": "Cessna 162 Skycatcher", "C82R": "Cessna 182RG Skylane RG",
    "AA1": "Grumman AA-1 Yankee", "AA5": "Grumman AA-5 Tiger/Cheetah",
    "AC50": "Aero Commander 500", "COZY": "Cozy homebuilt",
    "A306": "Airbus A300-600", "E120": "Embraer EMB 120 Brasilia",
    "LGND": "Lancair Legacy", "K100": "Daher Kodiak 100",
    "TWEN": "Tecnam P2010", "AT3T": "Air Tractor AT-300/400",
}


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


TILES = [(LAT, LON)]  # single 250 nm query; no tiling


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
    # Aircraft identity / make-model fields (Dec 18, 2026): t = ICAO type
    # code (e.g. B738), r = registration, desc = make/model
    # (e.g. "BOEING 737-800"). Passed through for the map table/infoblock.
    for key in ("t", "r", "desc", "squawk", "category"):
        val = ac.get(key)
        if isinstance(val, str) and val.strip():
            out[key] = val.strip()
    if out.get("t") in TYPE_DESC:
        # Prefer our readable make/model over a source's shouty desc
        # (adsb.fi sends e.g. "AIRBUS A-321neo").
        out["desc"] = TYPE_DESC[out["t"]]
    return out


def fetch_source(source):
    url = source["url"].format(lat=LAT, lon=LON, dist=RADIUS_NM)
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=10) as resp:
        data = json.load(resp)
    return data.get("ac") or data.get("aircraft") or []


def parse_retry_after(value):
    """Retry-After header -> seconds, or None. Handles delta-seconds
    and HTTP-date forms."""
    if not value:
        return None
    value = value.strip()
    if value.isdigit():
        return int(value)
    try:
        when = email.utils.parsedate_to_datetime(value)
        if when.tzinfo is None:
            when = when.replace(tzinfo=timezone.utc)
        return max(0, int(when.timestamp() - time.time()))
    except Exception:
        return None


def write_receiver(stale, source_name="adsb.lol", history_count=0):
    version = f"web bridge ({source_name}, 250 nm)" + (" (stale)" if stale else "")
    atomic_write(os.path.join(OUT_DIR, "receiver.json"), {
        "lat": LAT,
        "lon": LON,
        "version": version,
        "refresh": 10000,
        # Number of history_N.json trail snapshots the map should
        # replay on load so trails survive a page refresh.
        "history": history_count,
    })


def write_merged(tile_cache, messages_total):
    """Merge all cached tiles (freshest record per hex wins) and write
    aircraft.json. Tiles never expire into an empty map: while the API
    is rate-limiting us, last-known aircraft keep being served with
    seen/seen_pos aged by how old their tile is, so the map fades them
    honestly instead of pretending they are fresh."""
    now = time.time()
    merged = {}
    for fetched_at, records in tile_cache.values():
        age = now - fetched_at
        for hex_id, rec in records.items():
            aged = dict(rec)
            if "seen" in aged:
                aged["seen"] = aged["seen"] + age
            if "seen_pos" in aged:
                aged["seen_pos"] = aged["seen_pos"] + age
            prev = merged.get(hex_id)
            if prev is None or aged.get("seen_pos", 99999) < prev.get("seen_pos", 99999):
                merged[hex_id] = aged
    messages_total += len(merged)
    atomic_write(os.path.join(OUT_DIR, "aircraft.json"), {
        "now": now,
        "messages": messages_total,
        "aircraft": list(merged.values()),
    })
    return messages_total, len(merged)


# ---- Trail history snapshots (history_N.json) ----
# The map loads data/history_0.json .. history_{count-1}.json in
# sequence and replays them through the same code path as live data,
# rebuilding each aircraft's trail before live updates append to it.
# Files form a ring: once full, each new snapshot overwrites the
# oldest slot, so the set is always exactly 0..count-1 with no gaps
# (the loader stops at the first missing file). The map sorts the
# snapshots by their "now" timestamp, so slot order does not matter.

def history_path(index):
    return os.path.join(OUT_DIR, f"history_{index}.json")


def load_history_state():
    """Scan existing snapshots after a restart. Returns state dict
    {count, next_index, last_snapshot}. A non-contiguous or entirely
    stale set is discarded rather than replayed misleadingly."""
    found = {}
    try:
        names = os.listdir(OUT_DIR)
    except Exception:
        names = []
    for name in names:
        m = re.fullmatch(r"history_(\d+)\.json", name)
        if not m:
            continue
        index = int(m.group(1))
        try:
            with open(os.path.join(OUT_DIR, name)) as f:
                found[index] = float(json.load(f)["now"])
        except Exception:
            pass
    window = HISTORY_INTERVAL_SECONDS * HISTORY_MAX_SNAPSHOTS
    if (not found or set(found) != set(range(len(found)))
            or time.time() - max(found.values()) > window):
        for index in found:
            try:
                os.remove(history_path(index))
            except Exception:
                pass
        return {"count": 0, "next_index": 0, "last_snapshot": 0.0}
    oldest = min(found, key=found.get)
    state = {"count": len(found),
             "next_index": oldest if len(found) >= HISTORY_MAX_SNAPSHOTS
                           else len(found),
             "last_snapshot": max(found.values())}
    log(f"restored {state['count']} trail history snapshot(s), newest "
        f"{int(time.time() - state['last_snapshot'])}s old")
    return state


def maybe_snapshot_history(state, records, messages_total):
    """Write one slim snapshot if the interval has elapsed. Returns
    True if the snapshot count changed (receiver.json needs update).
    Records without a position cannot contribute to a trail and are
    skipped; identity fields are omitted because the live fetch that
    follows history replay fills them in."""
    now = time.time()
    if now - state["last_snapshot"] < HISTORY_INTERVAL_SECONDS:
        return False
    slim = []
    for rec in records.values():
        if "lat" not in rec or "lon" not in rec:
            continue
        entry = {"hex": rec["hex"],
                 "lat": round(rec["lat"], 5),
                 "lon": round(rec["lon"], 5),
                 "seen": round(rec.get("seen", 0), 1),
                 "seen_pos": round(rec.get("seen_pos", 0), 1)}
        for key in ("flight", "altitude", "track", "speed"):
            if key in rec:
                entry[key] = rec[key]
        slim.append(entry)
    try:
        atomic_write(history_path(state["next_index"]), {
            "now": now,
            "messages": messages_total,
            "aircraft": slim,
        })
    except Exception as e:
        log(f"could not write trail history snapshot: {e}")
        return False
    state["next_index"] = (state["next_index"] + 1) % HISTORY_MAX_SNAPSHOTS
    state["last_snapshot"] = now
    if state["count"] < HISTORY_MAX_SNAPSHOTS:
        state["count"] += 1
        return True
    return False


CACHE_FILE = os.path.join(OUT_DIR, "tile-cache.json")
COOLDOWN_FILE = os.path.join(OUT_DIR, "cooldown.json")


def save_cooldowns(cooldowns):
    """Persist per-source rate-limit cooldowns so a service restart
    cannot break them and poke an API early (extending its limit)."""
    try:
        atomic_write(COOLDOWN_FILE, {"sources": cooldowns})
    except Exception as e:
        log(f"could not save cooldown state: {e}")


def load_cooldowns():
    """Returns {source_name: {cooldown_until, consecutive_429}}.
    Migrates the pre-fallback single-source format to adsb.lol."""
    try:
        with open(COOLDOWN_FILE) as f:
            raw = json.load(f)
        if "sources" in raw:
            return {k: {"cooldown_until": float(v.get("cooldown_until", 0)),
                        "consecutive_429": int(v.get("consecutive_429", 0))}
                    for k, v in raw["sources"].items()}
        return {"adsb.lol": {
            "cooldown_until": float(raw.get("cooldown_until", 0)),
            "consecutive_429": int(raw.get("consecutive_429", 0))}}
    except Exception:
        return {}


def save_tile_cache(tile_cache):
    """Persist last-known tiles so a service restart during a rate
    limit does not empty the map. The systemd unit sets
    RuntimeDirectoryPreserve=yes so this survives restarts."""
    try:
        atomic_write(CACHE_FILE,
                     {str(k): [v[0], v[1]] for k, v in tile_cache.items()})
    except Exception as e:
        log(f"could not save tile cache: {e}")


def load_tile_cache():
    try:
        with open(CACHE_FILE) as f:
            raw = json.load(f)
        cache = {int(k): (float(v[0]), v[1]) for k, v in raw.items()}
        if cache:
            newest = max(v[0] for v in cache.values())
            log(f"restored {len(cache)} cached tile(s), newest "
                f"{int(time.time() - newest)}s old")
        return cache
    except Exception:
        return {}


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    tile_cache = load_tile_cache()  # 0 -> (fetched_at, {hex: record})
    history_state = load_history_state()
    messages_total = 0
    started_at = time.time()
    last_success = None
    cooldowns = load_cooldowns()
    for src in SOURCES:
        cd = cooldowns.setdefault(src["name"],
                                  {"cooldown_until": 0.0, "consecutive_429": 0})
        if cd["cooldown_until"] > time.time():
            log(f"restored {src['name']} rate-limit cooldown: no queries "
                f"to it for {int(cd['cooldown_until'] - time.time())}s "
                f"({cd['consecutive_429']} rate-limit(s) in a row)")
    # Active source = first not cooling down; receiver.json names it.
    active_source = next(
        (s["name"] for s in SOURCES
         if cooldowns[s["name"]]["cooldown_until"] <= time.time()),
        SOURCES[0]["name"])
    write_receiver(stale=False, source_name=active_source,
                   history_count=history_state["count"])
    log(f"adsb web bridge: sources {[s['name'] for s in SOURCES]}, "
        f"{RADIUS_NM} nm around {LAT},{LON}, poll every "
        f"{TILE_SPACING_SECONDS}s -> {OUT_DIR}")
    stale_shown = False
    if not tile_cache:
        started_at -= STALE_AFTER_SECONDS + 1
    messages_total, _ = write_merged(tile_cache, messages_total)
    while True:
        now = time.time()
        stale = (now - (last_success or started_at)) > STALE_AFTER_SECONDS
        if stale != stale_shown:
            write_receiver(stale=stale, source_name=active_source,
                           history_count=history_state["count"])
            stale_shown = stale
            log("data is stale; receiver.json marked (stale)" if stale
                else "data fresh again; stale marker cleared")
        available = [s for s in SOURCES
                     if cooldowns[s["name"]]["cooldown_until"] <= now]
        if not available:
            # Every source limited: serve last-known, wait for earliest.
            messages_total, _ = write_merged(tile_cache, messages_total)
            wait = min(cooldowns[s["name"]]["cooldown_until"]
                       for s in SOURCES) - now
            time.sleep(max(1.0, min(10.0, wait)))
            continue
        started = time.time()
        served = False
        for src in available:
            name = src["name"]
            try:
                aircraft = fetch_source(src)
            except urllib.error.HTTPError as e:
                if e.code == 429:
                    cd = cooldowns[name]
                    cd["consecutive_429"] += 1
                    cooldown = min(
                        COOLDOWN_BASE_SECONDS * (2 ** (cd["consecutive_429"] - 1)),
                        COOLDOWN_MAX_SECONDS)
                    retry_after = parse_retry_after(
                        e.headers.get("Retry-After") if e.headers else None)
                    if retry_after:
                        cooldown = max(cooldown, min(retry_after, 3600))
                    cd["cooldown_until"] = time.time() + cooldown
                    save_cooldowns(cooldowns)
                    log(f"{name} HTTP 429 (#{cd['consecutive_429']} in a "
                        f"row); cooling it down {cooldown}s"
                        + (f" (Retry-After: {retry_after}s)" if retry_after else "")
                        + "; failing over" )
                    continue
                log(f"{name} HTTP {e.code}; trying next source")
                cooldowns[name]["cooldown_until"] = time.time() + 60
                save_cooldowns(cooldowns)
                continue
            except Exception as e:
                log(f"{name} failed: {e}; trying next source")
                cooldowns[name]["cooldown_until"] = time.time() + 60
                save_cooldowns(cooldowns)
                continue
            records = {}
            for ac in aircraft:
                if not ac.get("hex"):
                    continue
                if ac.get("lat") is not None and ac.get("lon") is not None:
                    if distance_nm(LAT, LON, ac["lat"], ac["lon"]) > RADIUS_NM:
                        continue
                records[ac["hex"]] = convert(ac)
            tile_cache[0] = (time.time(), records)
            save_tile_cache(tile_cache)
            last_success = time.time()
            if cooldowns[name]["consecutive_429"]:
                log(f"{name} OK after "
                    f"{cooldowns[name]['consecutive_429']} rate-limit(s)")
                cooldowns[name] = {"cooldown_until": 0.0, "consecutive_429": 0}
                save_cooldowns(cooldowns)
            if name != active_source:
                log(f"active source now {name} ({len(records)} aircraft)")
                active_source = name
                write_receiver(stale=False, source_name=active_source,
                               history_count=history_state["count"])
                stale_shown = False
            served = True
            break
        if not served:
            messages_total, count = write_merged(tile_cache, messages_total)
            log(f"all sources unavailable; last-known aircraft: {count}")
        else:
            messages_total, _ = write_merged(tile_cache, messages_total)
            # Snapshot trails from the fresh fetch only (tile 0 is the
            # single 250 nm query). No extra upstream calls.
            if maybe_snapshot_history(history_state,
                                      tile_cache[0][1], messages_total):
                write_receiver(stale=False,  # just served fresh data
                               source_name=active_source,
                               history_count=history_state["count"])
        elapsed = time.time() - started
        time.sleep(max(1.0, TILE_SPACING_SECONDS - elapsed))


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(0)
