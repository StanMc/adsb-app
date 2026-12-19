#!/usr/bin/env python3
"""Conservative callsign matching for LiveATC transcripts (Phase 2).

Given a Whisper transcript line and the current aircraft list (dump1090
aircraft.json entries: hex / flight / r / t / desc), find aircraft the
transmission was almost certainly talking to/from:

  * Airline spoken name + flight number, digits spoken digit-by-digit,
    grouped ("ninety seventeen" = 9017), or already numeric ("90, 17").
  * GA full tail: "November one two three alpha bravo" / "N123AB".
  * GA abbreviated: type/manufacturer + last 3+ chars of the tail
    ("Cessna eight Quebec Alpha" -> ...8QA), only when unique on the
    map and not contradicted by the known make/model.

Deliberately conservative: a bare number never matches (runways,
altitudes and headings are numbers too), truncated flight numbers do
not match, and ambiguous GA suffixes do not match. Unmatched lines
still display in the transcript; they just get no highlight.
"""
import re

# Spoken airline name (token tuple) -> ICAO prefix. Longest match wins.
AIRLINES = {
    ("southwest",): "SWA", ("south", "west"): "SWA",
    ("united",): "UAL",
    ("american",): "AAL",
    ("alaska",): "ASA",
    ("delta",): "DAL",
    ("frontier",): "FFT",
    ("spirit",): "NKS",
    ("jetblue",): "JBU", ("jet", "blue"): "JBU",
    ("hawaiian",): "HAL",
    ("fedex",): "FDX", ("fed", "ex",): "FDX",
    ("ups",): "UPS",
    ("skywest",): "SKW", ("sky", "west"): "SKW",
    ("horizon",): "QXE",
    ("envoy",): "ENY",
    ("republic",): "RPA",
    ("mesa",): "ASH",
    ("psa",): "JIA",
    ("piedmont",): "PDT",
    ("allegiant",): "AAY",
    ("sun", "country"): "SCX",
    ("air", "canada"): "ACA",
    ("westjet",): "WJA", ("west", "jet"): "WJA",
    ("volaris",): "VOI",
    ("aeromexico",): "AMX",
    ("british", "airways"): "BAW", ("speedbird",): "BAW",
    ("lufthansa",): "DLH",
    ("air", "france",): "AFR",
    ("klm",): "KLM",
    ("virgin",): "VRD",
    ("breeze",): "MXY",
    ("avelo",): "VXP",
    ("cargojet",): "CJT",
    ("atlas",): "GTI",
    ("kalitta",): "CKS", ("connie",): "CKS",
    ("southern", "air"): "SOO",
    ("abx",): "ABX",
    ("empire",): "CFS",
    ("ameriflight",): "AMF",
    ("key", "lime"): "LYM",
    ("cape", "air"): "KAP",
    ("boutique",): "BTQ",
    ("netjets",): "EJA", ("execjet",): "EJA",
    ("flexjet",): "LXJ",
    ("wheels", "up"): "WUP",
    ("jsx",): "JSX",
}

DIGIT_WORDS = {
    "zero": "0", "oh": "0", "o": "0", "one": "1", "two": "2",
    "three": "3", "tree": "3", "four": "4", "five": "5", "fife": "5",
    "six": "6", "seven": "7", "eight": "8", "nine": "9", "niner": "9",
}
TEEN_WORDS = {
    "ten": "10", "eleven": "11", "twelve": "12", "thirteen": "13",
    "fourteen": "14", "fifteen": "15", "sixteen": "16",
    "seventeen": "17", "eighteen": "18", "nineteen": "19",
}
TENS_WORDS = {
    "twenty": "2", "thirty": "3", "forty": "4", "fifty": "5",
    "sixty": "6", "seventy": "7", "eighty": "8", "ninety": "9",
}

PHONETIC = {
    "alpha": "A", "alfa": "A", "bravo": "B", "charlie": "C",
    "delta": "D", "echo": "E", "foxtrot": "F", "golf": "G",
    "hotel": "H", "india": "I", "juliett": "J", "juliet": "J",
    "kilo": "K", "lima": "L", "mike": "M", "november": "N",
    "oscar": "O", "papa": "P", "quebec": "Q", "romeo": "R",
    "sierra": "S", "tango": "T", "uniform": "U", "victor": "V",
    "whiskey": "W", "xray": "X", "x-ray": "X", "yankee": "Y",
    "zulu": "Z",
}

# Spoken GA type/manufacturer -> substrings expected in desc (lowercase).
# Empty tuple = generic, no make check. If desc is known and none of the
# substrings appear, the suffix match is rejected (wrong airplane).
GA_TYPES = {
    "cessna": ("cessna",), "skyhawk": ("cessna", "skyhawk"),
    "skylane": ("cessna", "skylane"), "stationair": ("cessna",),
    "caravan": ("cessna", "caravan"), "citation": ("cessna", "citation"),
    "piper": ("piper",), "cherokee": ("piper", "cherokee"),
    "warrior": ("piper", "warrior"), "archer": ("piper", "archer"),
    "arrow": ("piper", "arrow"), "seneca": ("piper", "seneca"),
    "seminole": ("piper", "seminole"), "malibu": ("piper", "malibu"),
    "meridian": ("piper", "meridian"), "cub": ("piper", "cub"),
    "beechcraft": ("beech",), "beech": ("beech",),
    "bonanza": ("beech", "bonanza"), "baron": ("beech", "baron"),
    "kingair": ("beech", "king air"), "king": ("beech", "king air"),
    "mooney": ("mooney",),
    "diamond": ("diamond",), "da40": ("diamond",), "da42": ("diamond",),
    "cirrus": ("cirrus",),
    "vans": ("van",), "rv": ("van",),
    "grumman": ("grumman",), "tiger": ("grumman", "tiger"),
    "maule": ("maule",), "husky": ("aviators", "husky"),
    "robinson": ("robinson",), "bell": ("bell",),
    "gulfstream": ("gulfstream",), "learjet": ("lear", "bombardier"),
    "challenger": ("bombardier", "challenger"),
    "phenom": ("embraer", "phenom"), "pilatus": ("pilatus",),
    "tbm": ("socata", "tbm", "daher"),
    "helicopter": (), "gyro": (), "glider": (), "experimental": (),
}


def tokenize(text):
    text = text.lower().replace("-", " ")
    return re.findall(r"[a-z0-9]+", text)


def _parse_number_groups(tokens, i):
    """Parse a spoken flight number starting at tokens[i].

    Returns (digits_string, next_index). Groups concatenate:
    "ninety seventeen" -> "90"+"17", "fifteen thirty six" -> "15"+"36",
    "five zero six" -> "5"+"0"+"6", "90 17" -> "90"+"17".
    Stops at the first non-number token. A trailing single phonetic
    letter is returned separately by the caller if wanted.
    """
    parts = []
    n = len(tokens)
    while i < n:
        tok = tokens[i]
        if tok.isdigit():
            parts.append(tok)
            i += 1
        elif tok in DIGIT_WORDS:
            parts.append(DIGIT_WORDS[tok])
            i += 1
        elif tok in TEEN_WORDS:
            parts.append(TEEN_WORDS[tok])
            i += 1
        elif tok in TENS_WORDS:
            # "twenty three" is the group 23; "twenty" alone is 20.
            if i + 1 < n and tokens[i + 1] in DIGIT_WORDS \
                    and DIGIT_WORDS[tokens[i + 1]] != "0":
                parts.append(TENS_WORDS[tok] + DIGIT_WORDS[tokens[i + 1]])
                i += 2
            else:
                parts.append(TENS_WORDS[tok] + "0")
                i += 1
        elif tok == "hundred" and parts:
            # "seven hundred" -> 700 (only as a whole-number form)
            if len(parts) == 1 and len(parts[0]) == 1:
                parts[0] = parts[0] + "00"
                i += 1
            else:
                break
        else:
            break
    return "".join(parts), i


def _parse_tail_chars(tokens, i, max_chars=8):
    """Parse alphanumeric tail characters (digit words, phonetic
    letters, digit/letter tokens) starting at tokens[i].
    Returns (chars, next_index)."""
    chars = []
    n = len(tokens)
    while i < n and len("".join(chars)) < max_chars:
        tok = tokens[i]
        if tok in DIGIT_WORDS:
            chars.append(DIGIT_WORDS[tok])
            i += 1
        elif tok in PHONETIC:
            chars.append(PHONETIC[tok])
            i += 1
        elif re.fullmatch(r"[a-z0-9]{1,3}", tok) and any(c.isdigit() for c in tok):
            chars.append(tok.upper())
            i += 1
        elif re.fullmatch(r"[a-z]", tok):
            chars.append(tok.upper())
            i += 1
        else:
            break
    return "".join(chars), i


def match_callsigns(text, aircraft):
    """Return [{hex, callsign, matched, kind}] for confident matches."""
    if not text or not aircraft:
        return []
    tokens = tokenize(text)
    by_flight = {}
    tails = []  # (tail, aircraft)
    for ac in aircraft:
        flight = (ac.get("flight") or "").strip().upper()
        if flight:
            by_flight.setdefault(flight, []).append(ac)
        for key in ("r", "flight"):
            tail = (ac.get(key) or "").strip().upper()
            if re.fullmatch(r"N[0-9][A-Z0-9]{0,4}", tail):
                tails.append((tail, ac))
                break

    matches = []
    seen_hex = set()

    def add(ac, matched, kind):
        hexid = ac.get("hex")
        if hexid and hexid not in seen_hex:
            seen_hex.add(hexid)
            matches.append({
                "hex": hexid,
                "callsign": (ac.get("flight") or ac.get("r") or "").strip(),
                "matched": matched,
                "kind": kind,
            })

    i = 0
    while i < len(tokens):
        # --- airline name + flight number ---
        hit = None
        for span in (2, 1):
            name = tuple(tokens[i:i + span])
            if name in AIRLINES:
                hit = (name, AIRLINES[name])
                break
        if hit:
            name, icao = hit
            digits, j = _parse_number_groups(tokens, i + len(name))
            # Optional trailing letter suffix: "Southwest 123 alpha"
            suffix = ""
            if digits and j < len(tokens) and tokens[j] in PHONETIC \
                    and tokens[j] != "november":
                suffix = PHONETIC[tokens[j]]
                j += 1
            if digits:
                for cand in (icao + digits + suffix, icao + digits):
                    for ac in by_flight.get(cand, []):
                        add(ac, " ".join(tokens[i:j]), "airline")
                    if cand in by_flight:
                        break
                i = max(j, i + 1)
                continue
            i += len(name)
            continue

        tok = tokens[i]

        # --- full N-number: "november ..." or literal N123AB ---
        if tok == "november":
            chars, j = _parse_tail_chars(tokens, i + 1)
            if len(chars) >= 2:
                tail = "N" + chars
                for t, ac in tails:
                    if t == tail:
                        add(ac, " ".join(tokens[i:j]), "tail")
                i = max(j, i + 1)
                continue
        if re.fullmatch(r"n[0-9][a-z0-9]{1,4}", tok):
            tail = tok.upper()
            for t, ac in tails:
                if t == tail:
                    add(ac, tok, "tail")
            i += 1
            continue

        # --- GA type + abbreviated tail suffix ---
        if tok in GA_TYPES:
            chars, j = _parse_tail_chars(tokens, i + 1)
            if len(chars) >= 3:
                cands = [(t, ac) for t, ac in tails
                         if t.endswith(chars) and t != chars]
                # Full-tail-after-type also lands here (chars == tail[1:]
                # or chars == whole tail); both are fine.
                if not cands:
                    cands = [(t, ac) for t, ac in tails
                             if t[1:] == chars or t == chars]
                # Drop candidates whose known make contradicts the
                # spoken type, then require a unique survivor.
                expect = GA_TYPES[tok]
                if expect:
                    cands = [(t, ac) for t, ac in cands
                             if not (ac.get("desc") or "")
                             or any(e in ac["desc"].lower() for e in expect)]
                hexes = {ac.get("hex") for _, ac in cands}
                if len(hexes) == 1:
                    add(cands[0][1], " ".join(tokens[i:j]), "ga")
                i = max(j, i + 1)
                continue
        i += 1
    return matches
