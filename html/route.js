/* Shared scheduled-route lookup for classic + modern ADS-B UIs.
 *
 * Why this exists (Dec 20, 2026 audit): both route sources (VRS
 * standing data via adsb.lol, and adsbdb) hold ONE route per
 * callsign, but airlines rotate flight numbers across routes by
 * day, so either table is often stale for today's flight. Live
 * audit of 374 airline-style callsigns: UI drew 222 routes,
 * suppressed 82 as implausible, 70 unknown. Proven errors:
 *  - Reversed direction drawn confidently (DAL2533 shown
 *    KSAN->KSEA while actually flying SEA->SAN; AAL3319 shown
 *    KDFW->KSAN while actually SAN->DFW). Distance-to-leg
 *    plausibility cannot see direction.
 *  - VRS implausible but adsbdb plausible in 13/56 suppressed
 *    cases; the old code only fell back when VRS had NO entry.
 *  - 200 nm threshold drew routes 100-198 nm off the aircraft,
 *    mostly wrong; ground aircraft drew routes for airports
 *    they were nowhere near.
 *  - Session cache never expired; a tab left open overnight
 *    kept yesterday's route for a reused flight number.
 *
 * Fix: fetch BOTH sources (selected aircraft only), score every
 * leg against position AND track/vertical-rate direction, flip
 * origin/destination when the aircraft is clearly flying the
 * leg backwards, require <=100 nm off-route to draw (<=200 only
 * when both sources agree on the city pair), ground aircraft
 * must be at an endpoint airport, cache expires after 30 min.
 */
(function (global) {
'use strict';

var ROUTE_DRAW_NM = 100;        // max off-route distance to draw
var ROUTE_AGREE_NM = 200;       // ...unless both sources agree
var ROUTE_CACHE_MS = 30 * 60 * 1000;
var ROUTE_MISS_MS = 10 * 60 * 1000;

function haversineNm(a, b) {  // a,b = [lon,lat]
  var R = 3440.065;
  var dLat = (b[1] - a[1]) * Math.PI / 180;
  var dLon = (b[0] - a[0]) * Math.PI / 180;
  var la1 = a[1] * Math.PI / 180, la2 = b[1] * Math.PI / 180;
  var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
          Math.cos(la1) * Math.cos(la2) *
          Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
function bearingRad(a, b) {
  var la1 = a[1] * Math.PI / 180, la2 = b[1] * Math.PI / 180;
  var dLon = (b[0] - a[0]) * Math.PI / 180;
  var y = Math.sin(dLon) * Math.cos(la2);
  var x = Math.cos(la1) * Math.sin(la2) -
          Math.sin(la1) * Math.cos(la2) * Math.cos(dLon);
  return Math.atan2(y, x);
}
// Distance to great-circle SEGMENT a-b plus along-track distance
// from a (negative = behind origin, >leg length = past destination).
function segmentDistNm(pos, a, b) {
  var R = 3440.065;
  var d13 = haversineNm(a, pos) / R;
  var segLen = haversineNm(a, b);
  if (segLen < 1) return { dist: haversineNm(pos, a), along: 0, legLen: segLen };
  var th13 = bearingRad(a, pos), th12 = bearingRad(a, b);
  var cross = Math.asin(Math.max(-1, Math.min(1,
      Math.sin(d13) * Math.sin(th13 - th12)))) * R;
  var along = Math.acos(Math.max(-1, Math.min(1,
      Math.cos(d13) / Math.cos(cross / R)))) * R;
  if (Math.cos(th13 - th12) < 0) along = -along;
  var dist;
  if (along < 0) dist = haversineNm(pos, a);
  else if (along > segLen) dist = haversineNm(pos, b);
  else dist = Math.abs(cross);
  return { dist: dist, along: along, legLen: segLen };
}

function normalizeVrsRoute(data) {
  if (!data || !data._airports || data._airports.length < 2) return null;
  var apts = data._airports.map(function (a) {
    return { icao_code: a.icao, iata_code: a.iata,
             municipality: a.location, name: a.name,
             latitude: a.lat, longitude: a.lon };
  });
  if (apts.some(function (a) {
    return typeof a.latitude !== 'number' ||
           typeof a.longitude !== 'number';
  })) return null;
  return { airports: apts, codes: data.airport_codes || null,
           source: 'VRS standing data' };
}
function normalizeAdsbdbRoute(data) {
  var fr = data && data.response && data.response.flightroute;
  if (!fr || !fr.origin || !fr.destination) return null;
  var apts = [fr.origin, fr.destination];
  if (apts.some(function (a) {
    return typeof a.latitude !== 'number' ||
           typeof a.longitude !== 'number';
  })) return null;
  return { airports: apts, codes: null,
           airline: (fr.airline && fr.airline.name) || null,
           source: 'adsbdb' };
}

function isGround(ac) {
  return !!ac && (ac.altitude === 'ground' || ac.altitude === 0) &&
         !(typeof ac.speed === 'number' && ac.speed > 80);
}
function isAirborneFast(ac) {
  return !!ac && typeof ac.altitude === 'number' && ac.altitude > 3000 &&
         typeof ac.speed === 'number' && ac.speed > 180 &&
         typeof ac.track === 'number';
}

// Score one leg against position + direction of flight.
// ac: {track, altitude, speed, vert_rate} (any may be missing).
function evaluateLeg(origin, destination, pos, ac) {
  var o = [origin.longitude, origin.latitude];
  var d = [destination.longitude, destination.latitude];
  var seg = segmentDistNm(pos, o, d);
  var dOrigin = haversineNm(pos, o);
  var dDest = haversineNm(pos, d);
  var legBearing = (bearingRad(o, d) * 180 / Math.PI + 360) % 360;
  var trackDiff = null;
  if (ac && typeof ac.track === 'number')
    trackDiff = Math.abs(((ac.track - legBearing + 180) % 360 + 360) % 360 - 180);

  var ground = isGround(ac);
  var groundFar = ground && Math.min(dOrigin, dDest) > 25;

  // Clearly flying this leg backwards?
  var reversed = false;
  if (!ground && trackDiff !== null && trackDiff > 120) {
    var enroute = dOrigin > 40 && dDest > 40;
    if (enroute && isAirborneFast(ac)) reversed = true;
    // Climbing away from the claimed destination = departing it.
    else if (dDest < 60 && ac && typeof ac.vert_rate === 'number' &&
             ac.vert_rate > 800 && typeof ac.altitude === 'number' &&
             ac.altitude < 20000 && trackDiff > 90) reversed = true;
    // Descending into the claimed origin = arriving there.
    else if (dOrigin < 60 && ac && typeof ac.vert_rate === 'number' &&
             ac.vert_rate < -800 && typeof ac.altitude === 'number' &&
             ac.altitude < 20000 && trackDiff > 90) reversed = true;
  }
  // Heading broadly against the leg enroute, but not conclusive
  // (holding, weather deviation): penalize, don't flip.
  var alongFrac = seg.legLen > 0 ? seg.along / seg.legLen : 0;
  var mismatch = !ground && !reversed && trackDiff !== null &&
                 trackDiff > 90 && dOrigin > 40 && dDest > 40 &&
                 alongFrac > 0.1 && alongFrac < 0.9 &&
                 isAirborneFast(ac);

  var score = seg.dist + (reversed ? 15 : 0) +
              (mismatch ? 100 : 0) + (groundFar ? 200 : 0);
  return {
    origin: reversed ? destination : origin,
    destination: reversed ? origin : destination,
    distNm: seg.dist, along: seg.along, legLen: seg.legLen,
    dOrigin: dOrigin, dDest: dDest, trackDiff: trackDiff,
    reversed: reversed, mismatch: mismatch, groundFar: groundFar,
    score: score
  };
}

function pairKey(ev) {
  var a = ev.origin.icao_code || ev.origin.iata_code || '?';
  var b = ev.destination.icao_code || ev.destination.iata_code || '?';
  return [a, b].sort().join('-');
}

// bundle: {candidates: [route, ...]} from forCallsign().
// Returns best evaluation, or null if no candidates.
function evaluate(bundle, pos, ac) {
  var cands = (bundle && bundle.candidates) || [];
  if (!cands.length) return null;
  if (!pos) {
    var first = cands[0];
    return { origin: first.airports[0],
             destination: first.airports[1],
             distNm: null, plausible: false, reversed: false,
             source: first.source, airline: first.airline || null,
             codes: first.codes || null, agree: false };
  }
  var evals = [];
  cands.forEach(function (route) {
    var best = null;
    for (var i = 0; i + 1 < route.airports.length; i++) {
      var ev = evaluateLeg(route.airports[i], route.airports[i + 1],
                           pos, ac);
      ev.source = route.source;
      ev.airline = route.airline || null;
      ev.codes = route.codes || null;
      ev.nAirports = route.airports.length;
      if (!best || ev.score < best.score) best = ev;
    }
    if (best) evals.push(best);
  });
  if (!evals.length) return null;
  // Agreement between independent sources on the city pair is
  // real evidence; either table alone is often stale.
  evals.forEach(function (ev) {
    ev.agree = evals.some(function (other) {
      return other !== ev && pairKey(other) === pairKey(ev);
    });
    if (ev.agree) ev.score -= 40;
  });
  evals.sort(function (a, b) { return a.score - b.score; });
  var best = evals[0];
  best.plausible = !best.groundFar && !best.mismatch &&
    (best.distNm <= ROUTE_DRAW_NM ||
     (best.agree && best.distNm <= ROUTE_AGREE_NM));
  if (best.reversed) best.codes = null;  // codes string is backwards
  return best;
}

/* ---------- fetch + cache (browser) ---------- */
var cache = {};    // callsign -> {at, bundle|false}
var pending = {};  // callsign -> [callbacks]

function fetchJson(url) {
  return fetch(url).then(function (r) {
    if (!r.ok) throw new Error(r.status);
    return r.json();
  });
}

// Returns null (not an airline-style callsign: hide route),
// undefined (lookup in flight; onDone called when it lands),
// false (no route in either source), or {candidates:[...]}.
function forCallsign(callsign, onDone) {
  if (!callsign || !/^[A-Z]{3}[0-9]{1,4}[A-Z]?$/.test(callsign))
    return null;
  var hit = cache[callsign];
  if (hit) {
    var ttl = hit.bundle ? ROUTE_CACHE_MS : ROUTE_MISS_MS;
    if (Date.now() - hit.at < ttl) return hit.bundle;
    delete cache[callsign];
  }
  if (pending[callsign]) {
    if (onDone && pending[callsign].indexOf(onDone) < 0)
      pending[callsign].push(onDone);
    return undefined;
  }
  pending[callsign] = onDone ? [onDone] : [];
  var vrsUrl = 'https://vrs-standing-data.adsb.lol/routes/' +
    callsign.substring(0, 2) + '/' +
    encodeURIComponent(callsign) + '.json';
  var vrsP = fetchJson(vrsUrl)
    .then(normalizeVrsRoute).catch(function () { return null; });
  var dbP = fetchJson('https://api.adsbdb.com/v0/callsign/' +
                      encodeURIComponent(callsign))
    .then(normalizeAdsbdbRoute).catch(function () { return null; });
  Promise.all([vrsP, dbP]).then(function (routes) {
    var cands = routes.filter(Boolean);
    var bundle = cands.length ? { candidates: cands } : false;
    cache[callsign] = { at: Date.now(), bundle: bundle };
    var cbs = pending[callsign] || [];
    delete pending[callsign];
    cbs.forEach(function (cb) { try { cb(); } catch (e) {} });
  });
  return undefined;
}

var api = {
  haversineNm: haversineNm,
  segmentDistNm: function (pos, a, b) {
    return segmentDistNm(pos, a, b).dist;
  },
  normalizeVrsRoute: normalizeVrsRoute,
  normalizeAdsbdbRoute: normalizeAdsbdbRoute,
  evaluateLeg: evaluateLeg,
  evaluate: evaluate,
  forCallsign: forCallsign,
  ROUTE_DRAW_NM: ROUTE_DRAW_NM,
  ROUTE_AGREE_NM: ROUTE_AGREE_NM
};
if (typeof module !== 'undefined' && module.exports) {
  module.exports = api;
}
global.RouteLookup = api;
})(typeof window !== 'undefined' ? window : globalThis);
