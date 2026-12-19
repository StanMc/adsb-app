#!/usr/bin/env python3
"""Unit tests for proxy/callsign_match.py. Run: python3 -m pytest tests/
or plain: python3 tests/test_callsign_match.py"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "proxy"))
from callsign_match import match_callsigns  # noqa: E402

AC = [
    {"hex": "aaa001", "flight": "SWA9017", "r": "N8571Z", "t": "B738",
     "desc": "Boeing 737-800"},
    {"hex": "aaa002", "flight": "UAL1536", "r": "N123UA", "t": "A320",
     "desc": "Airbus A320"},
    {"hex": "aaa003", "flight": "AAL2353", "r": "N456AA", "t": "B738",
     "desc": "Boeing 737-800"},
    {"hex": "aaa004", "flight": "ASA506", "r": "N789AS", "t": "B739",
     "desc": "Boeing 737-900"},
    {"hex": "aaa005", "flight": "N738QA", "r": "N738QA", "t": "C172",
     "desc": "Cessna 172 Skyhawk"},
    {"hex": "aaa006", "flight": "N2425M", "r": "N2425M", "t": "PA28",
     "desc": "Piper PA-28 Warrior"},
    {"hex": "aaa007", "flight": "SKW5656", "r": "N111SK", "t": "E175",
     "desc": "Embraer E175"},
    {"hex": "aaa008", "flight": "N123AB", "r": "N123AB", "t": "C182",
     "desc": "Cessna 182 Skylane"},
    # Second ...8QA tail makes the abbreviated suffix ambiguous.
    {"hex": "aaa009", "flight": "N998QA", "r": "N998QA", "t": "PA28",
     "desc": "Piper PA-28 Cherokee"},
]


def hexes(text, ac=AC):
    return [m["hex"] for m in match_callsigns(text, ac)]


def test_spike_examples():
    assert hexes("Southwest, 90, 17, contact departure") == ["aaa001"]
    assert hexes("going ground, United, 1536") == ["aaa002"]
    assert hexes("American, 2353, wind calm, runway 27, "
                 "cleared for takeoff") == ["aaa003"]
    assert hexes("Alaska, five, zero, six, contact ground") == ["aaa004"]


def test_spoken_grouped_numbers():
    assert hexes("Southwest ninety seventeen, contact SoCal") == ["aaa001"]
    assert hexes("United fifteen thirty-six, descend and maintain") == ["aaa002"]
    assert hexes("American twenty three fifty three, line up and wait") == ["aaa003"]
    assert hexes("SkyWest fifty six fifty six, cleared to land") == ["aaa007"]


def test_digit_words():
    assert hexes("United one five three six, roger") == ["aaa002"]
    assert hexes("Alaska five oh six") == ["aaa004"]


def test_ga_full_tail():
    assert hexes("November one two three alpha bravo, tower") == ["aaa008"]
    assert hexes("N123AB, cleared to land runway two eight right") == ["aaa008"]
    assert hexes("Cessna seven three eight quebec alpha, downwind") == ["aaa005"]


def test_ga_abbreviated_unique():
    # 25M is unique; Piper matches the Warrior's desc.
    assert hexes("Piper two five mike, extend downwind") == ["aaa006"]
    assert hexes("Warrior 25M, report final") == ["aaa006"]


def test_ga_ambiguous_suffix_no_match():
    # Both N738QA (Cessna) and N998QA (Piper) end in 8QA. The spoken
    # type disambiguates; a generic type must not guess.
    assert hexes("Cessna eight quebec alpha, say position") == ["aaa005"]
    assert hexes("Helicopter eight quebec alpha, say position") == []


def test_ga_wrong_make_no_match():
    # 3AB is unique to the Cessna 182; calling it a Piper must not match.
    assert hexes("Piper three alpha bravo, cleared for takeoff") == []


def test_no_false_positives():
    # Runway / altitude / heading numbers alone never match.
    assert hexes("wind calm, runway two seven, cleared for takeoff") == []
    assert hexes("descend and maintain three thousand, heading two seven zero") == []
    assert hexes("contact tower on one one eight point three") == []
    # Airline name with no number, or a truncated number, must not match.
    assert hexes("Southwest, contact ground") == []
    assert hexes("Tower, Southwest 44, requesting pushback") == []
    # Type with only a runway number after it.
    assert hexes("Cessna, runway two seven, cleared to land") == []
    # Flight number of an airline not on the map.
    assert hexes("Delta ninety seventeen, contact departure") == []


def test_multiple_in_one_line():
    got = hexes("Southwest ninety seventeen, traffic is a Cessna, "
                "November one two three alpha bravo on final")
    assert got == ["aaa001", "aaa008"]


if __name__ == "__main__":
    for name, fn in sorted(dict(globals()).items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
    print("all callsign matcher tests passed")
