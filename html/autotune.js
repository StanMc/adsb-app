/* Auto-tune on aircraft select (Dec 20, 2026, Stan's request).
 *
 * ADS-B does not broadcast the frequency an aircraft is on, so this
 * infers the most likely ATC facility from position, altitude,
 * vertical rate, heading, ground state and airport proximity, and
 * maps it to one of the 16 LiveATC feeds the proxy carries. Pure
 * function, shared by classic (liveatc.js) and modern (modern.js),
 * unit-tested in tests/test_autotune.js.
 *
 * infer(ac) -> { mount, facility, freq, confidence, reason }
 *           or { mount: null, confidence: 'none', reason }
 * ac fields (dump1090 aircraft.json shape): lat, lon, altitude
 * (ft MSL or 'ground'/0), speed (kt), track (deg), vert_rate
 * (fpm), flight, category, t. Any may be missing.
 *
 * Rules, in order (prefer NO switch over a wrong switch):
 *  1. Ground at SAN/MYF/SEE/CRQ/SNA -> that airport's ground/tower
 *     feed (SAN ground uses the combined ramp/del/gnd/twr feed,
 *     which is what a taxiing airliner is actually on; SNA ground
 *     uses ksna4; MYF/SEE primary tower).
 *  2. Above FL180 -> Los Angeles Center, no feed -> no switch.
 *  3. Low + close to a towered airport with a feed (pattern /
 *     final / initial climb) -> tower. A fast-climbing departure
 *     already above pattern altitude is handed to departure, so
 *     it falls through to the sector rule. Low + close to a
 *     towered airport WITHOUT a feed (Miramar, Brown, Oceanside)
 *     -> no switch, rather than guessing a neighbor's tower.
 *  4. KSNA terminal arrivals/departures (<=12 nm, <=5,000 ft,
 *     climbing/descending) -> KSNA Tower 119.900. Never the
 *     126.800 feed: it 404s on LiveATC's side.
 *  5. San Diego terminal area (<=65 nm of KSAN, <=14,000 ft):
 *     SoCal Approach/Departure sector by position bearing from
 *     KSAN — East 124.350, NW 125.300, West 119.600, Del Mar
 *     127.300 (north coastal), South Bay 125.150 (south).
 *     Jets/turboprops climbing or descending are high confidence;
 *     level GA farther out may be on CTAF or flight following,
 *     so GA only auto-tunes closer in / clearly in the terminal
 *     flow, at medium confidence.
 *  6. Everything else (GA enroute low, other metro areas, high
 *     enroute) -> no switch with the reason shown.
 *
 * Sector boundaries are approximations of SoCal TRACON sectors;
 * controller handoffs can precede/follow the switch by a minute.
 */
(function (global) {
'use strict';

var AIRPORTS = {
  KSAN: { lat: 32.7338, lon: -117.1933, elev: 17,
          ground: { mount: 'ksan1_all', facility: 'KSAN Ramp/Del/Gnd/Twr',
                    freq: 'combined' },
          tower:  { mount: 'ksan1_twr', facility: 'KSAN Tower',
                    freq: '118.300' } },
  KMYF: { lat: 32.8157, lon: -117.1397, elev: 427,
          ground: { mount: 'ksan_kmyf_twr', facility: 'KMYF Tower',
                    freq: '119.200' },
          tower:  { mount: 'ksan_kmyf_twr', facility: 'KMYF Tower',
                    freq: '119.200' } },
  KSEE: { lat: 32.8262, lon: -116.9719, elev: 388,
          ground: { mount: 'ksee_twr_120700', facility: 'KSEE Tower',
                    freq: '120.700' },
          tower:  { mount: 'ksee_twr_120700', facility: 'KSEE Tower',
                    freq: '120.700' } },
  KCRQ: { lat: 33.1277, lon: -117.2802, elev: 331,
          ground: { mount: 'kcrq1', facility: 'KCRQ Tower',
                    freq: '118.600' },
          tower:  { mount: 'kcrq1', facility: 'KCRQ Tower',
                    freq: '118.600' } },
  KSNA: { lat: 33.6757, lon: -117.8678, elev: 56,
          ground: { mount: 'ksna4', facility: 'KSNA Ground/Tower',
                    freq: 'ground/tower' },
          tower:  { mount: 'ksna1_twr_119900', facility: 'KSNA Tower',
                    freq: '119.900' } }
};
// Towered fields near the feed airports where low traffic is on a
// tower we do not carry; do not guess a neighboring feed for them.
var NO_FEED_TOWERS = {
  KNKX: { lat: 32.8684, lon: -117.1429, elev: 478, name: 'MCAS Miramar' },
  KSDM: { lat: 32.5723, lon: -116.9802, elev: 526, name: 'Brown Field' },
  KOKB: { lat: 33.2183, lon: -117.3504, elev: 28,  name: 'Oceanside' },
  KNFG: { lat: 33.3013, lon: -117.3550, elev: 75,  name: 'Camp Pendleton' }
};
var SECTORS = {
  east:    { mount: 'ksan_app_east',   facility: 'SoCal East',
             freq: '124.350' },
  nw:      { mount: 'ksan_app_nw',     facility: 'SoCal NW',
             freq: '125.300' },
  west:    { mount: 'ksan_app_west',   facility: 'SoCal West',
             freq: '119.600' },
  delmar:  { mount: 'ksan_app_delmar', facility: 'SoCal Del Mar',
             freq: '127.300' },
  southbay:{ mount: 'ksan_dep_125150', facility: 'SoCal South Bay',
             freq: '125.150' }
};

function haversineNm(lat1, lon1, lat2, lon2) {
  var R = 3440.065;
  var dLat = (lat2 - lat1) * Math.PI / 180;
  var dLon = (lon2 - lon1) * Math.PI / 180;
  var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
          Math.cos(lat1 * Math.PI / 180) *
          Math.cos(lat2 * Math.PI / 180) *
          Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
function bearingDeg(lat1, lon1, lat2, lon2) {
  var la1 = lat1 * Math.PI / 180, la2 = lat2 * Math.PI / 180;
  var dLon = (lon2 - lon1) * Math.PI / 180;
  var y = Math.sin(dLon) * Math.cos(la2);
  var x = Math.cos(la1) * Math.sin(la2) -
          Math.sin(la1) * Math.cos(la2) * Math.cos(dLon);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
function fmtAlt(alt) {
  return String(Math.round(alt)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function none(reason) {
  return { mount: null, facility: null, freq: null,
           confidence: 'none', reason: reason };
}
function hit(feed, confidence, reason) {
  return { mount: feed.mount, facility: feed.facility,
           freq: feed.freq, confidence: confidence, reason: reason };
}

// SoCal sector for a position, by bearing/distance from KSAN.
// North-coastal traffic (Del Mar / Carlsbad / Oceanside corridor)
// is Del Mar even though its bearing overlaps NW/East.
function sectorFor(lat, lon) {
  var san = AIRPORTS.KSAN;
  var dist = haversineNm(san.lat, san.lon, lat, lon);
  var brg = bearingDeg(san.lat, san.lon, lat, lon);
  if (lat >= 33.00 && lon <= -117.05 && lon >= -117.55) return 'delmar';
  if (brg >= 140 && brg < 225) return 'southbay';
  if (brg >= 225 && brg < 300) return 'west';
  if (brg >= 300 && brg < 345) return 'nw';
  if (brg >= 345 || brg < 25) return dist > 18 ? 'delmar' : 'nw';
  return 'east';  // 25..140: inland / east arrivals & departures
}

function infer(ac) {
  ac = ac || {};
  var lat = ac.lat, lon = ac.lon;
  if (typeof lat !== 'number' || typeof lon !== 'number') {
    return none('no position reported');
  }
  var alt = (typeof ac.altitude === 'number') ? ac.altitude : null;
  var speed = (typeof ac.speed === 'number') ? ac.speed : null;
  var vr = (typeof ac.vert_rate === 'number') ? ac.vert_rate : 0;
  var ground = ac.altitude === 'ground' ||
               (alt === 0 && (speed === null || speed < 80)) ||
               ac.category === 'C1' || ac.category === 'C2';

  var dist = {}, code;
  for (code in AIRPORTS) {
    dist[code] = haversineNm(AIRPORTS[code].lat, AIRPORTS[code].lon,
                             lat, lon);
  }
  var nearest = null, nearestDist = Infinity;
  for (code in AIRPORTS) {
    if (dist[code] < nearestDist) {
      nearestDist = dist[code]; nearest = code;
    }
  }

  // 1. Ground at a feed airport.
  if (ground) {
    if (nearestDist <= 3) {
      return hit(AIRPORTS[nearest].ground, 'high',
                 'on the ground at ' + nearest);
    }
    return none('on the ground, not at SAN/MYF/SEE/CRQ/SNA');
  }
  if (alt === null) return none('no altitude reported');

  // 2. High enroute: Center, no feed.
  if (alt > 18000) {
    return none('enroute at ' + fmtAlt(alt) +
                ' ft, likely LA Center (no feed)');
  }

  // 3a. Low near a no-feed tower: do not guess a neighbor.
  for (code in NO_FEED_TOWERS) {
    var nf = NO_FEED_TOWERS[code];
    var nfDist = haversineNm(nf.lat, nf.lon, lat, lon);
    if (nfDist <= 5 && alt <= nf.elev + 2200 &&
        nfDist < nearestDist - 1) {
      return none('low near ' + nf.name + ' (' + code +
                  ' tower, no feed)');
    }
  }

  // 3b. Pattern / final / initial climb at a feed airport.
  var apt = AIRPORTS[nearest];
  var agl = alt - apt.elev;
  var climbingAway = vr > 800 && agl > 1200;
  if (nearestDist <= 7 && agl <= 2500 && !climbingAway &&
      (nearestDist <= 4 || vr < -300 || (speed !== null && speed < 220))) {
    var phase = vr < -300 ? 'on approach to ' + nearest :
                vr > 300 ? 'departing ' + nearest :
                'in the ' + nearest + ' pattern area';
    return hit(apt.tower, 'high',
               phase + ' at ' + fmtAlt(alt) + ' ft');
  }

  // 4. KSNA terminal (avoid the dead 126.800 feed).
  if (dist.KSNA <= 12 && alt <= 5000 && Math.abs(vr) > 300) {
    return hit(AIRPORTS.KSNA.tower, 'medium',
               (vr < 0 ? 'arriving KSNA' : 'departing KSNA') +
               ' at ' + fmtAlt(alt) + ' ft');
  }

  // 5. San Diego terminal: SoCal sector.
  var dSan = dist.KSAN;
  if (dSan <= 65 && alt <= 14000) {
    var jetLike = /^(A3|A4|A5)$/.test(ac.category || '') ||
                  (speed !== null && speed >= 180);
    var inFlow = Math.abs(vr) > 300 || alt <= 8000;
    if (jetLike && inFlow) {
      var s1 = SECTORS[sectorFor(lat, lon)];
      var what = vr > 300 ? 'climbing through ' + fmtAlt(alt) + ' ft' :
                 vr < -300 ? 'descending through ' + fmtAlt(alt) + ' ft' :
                 'at ' + fmtAlt(alt) + ' ft';
      var where = dSan <= 20 ? 'near KSAN' :
                  Math.round(dSan) + ' nm from KSAN';
      return hit(s1, 'high', what + ', ' + where);
    }
    // GA / slower traffic: only when clearly in the terminal flow
    // (close in, or climbing/descending through approach altitudes
    // near SAN). Level GA farther out may be CTAF/flight-following.
    if (dSan <= 30 && alt >= 2500 && alt <= 10000 &&
        (Math.abs(vr) > 300 || dSan <= 15)) {
      var s2 = SECTORS[sectorFor(lat, lon)];
      return hit(s2, 'medium',
                 'in San Diego terminal airspace at ' +
                 fmtAlt(alt) + ' ft (flight following assumed)');
    }
    if (dSan <= 65) {
      return none('near San Diego but not clearly in the ' +
                  'approach/departure flow (may be CTAF or ' +
                  'flight following)');
    }
  }

  // 6. No confident facility with a feed.
  if (alt > 14000) {
    return none('at ' + fmtAlt(alt) + ' ft, likely LA Center (no feed)');
  }
  return none('outside San Diego terminal area; likely CTAF, ' +
              'flight following, or another facility (no feed)');
}

var api = { infer: infer, sectorFor: sectorFor,
            haversineNm: haversineNm, bearingDeg: bearingDeg,
            AIRPORTS: AIRPORTS, SECTORS: SECTORS };
if (typeof module !== 'undefined' && module.exports) {
  module.exports = api;
}
global.AutoTune = api;
})(typeof window !== 'undefined' ? window : this);
