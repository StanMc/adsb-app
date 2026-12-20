#!/usr/bin/env node
/* Unit tests for the pure helpers in html/modern.js.
   Run: node tests/test_modern_ui.js */
'use strict';
const assert = require('assert');
const m = require('../html/modern.js');

let n = 0;
function ok(cond, msg) { assert.ok(cond, msg); n++; }

// filterMatch: emergency always shows; category filters are exact.
ok(m.filterMatch('emergency', 'ga') === true, 'emergency always visible');
ok(m.filterMatch('ga', 'all') === true, 'all shows GA');
ok(m.filterMatch('ga', 'airliner') === false, 'airliner filter hides GA');
ok(m.filterMatch('heli', 'heli') === true, 'heli filter shows heli');
ok(m.filterMatch('unknown', 'ga') === false, 'unknown hidden by GA filter');

// searchAircraft: exact callsign beats prefix; tail and airport work.
const fleet = [
  { hex: 'a1', flight: 'SWA3195', r: 'N8310C', t: 'B738', lat: 32.7, lon: -117.1 },
  { hex: 'a2', flight: 'SWA9017', r: 'N8571Z', t: 'B738', lat: 32.8, lon: -117.1 },
  { hex: 'a3', flight: 'N738QA', r: 'N738QA', t: 'C172', lat: 32.81, lon: -117.14 },
  { hex: 'a4', flight: 'UAL618', r: 'N123UA', t: 'A320', lat: 33.0, lon: -117.2 }
];
let r = m.searchAircraft(fleet, 'SWA3195');
ok(r.length >= 1 && r[0].ac.hex === 'a1', 'exact callsign first');
r = m.searchAircraft(fleet, 'swa');
ok(r.length === 2 && r[0].kind === 'aircraft', 'prefix matches both SWA');
r = m.searchAircraft(fleet, '738qa');
ok(r.length >= 1 && r[0].ac.hex === 'a3', 'tail substring match');
r = m.searchAircraft(fleet, 'c172');
ok(r.length === 1 && r[0].ac.hex === 'a3', 'type match');
r = m.searchAircraft(fleet, 'KMYF');
ok(r.some(x => x.kind === 'airport' && x.code === 'KMYF'), 'airport match');
r = m.searchAircraft(fleet, 'zzzz');
ok(r.length === 0, 'no match returns empty');
r = m.searchAircraft(fleet, '');
ok(r.length === 0, 'empty query returns empty');

// Route plausibility: on-route plausible, far away not.
const route = { airports: [
  { icao_code: 'KSAN', latitude: 32.7338, longitude: -117.1933 },
  { icao_code: 'KDEN', latitude: 39.8561, longitude: -104.6737 }
], source: 'test' };
let ev = m.evaluateRoute(route, [-117.0, 32.9]);
ok(ev && ev.plausible === true, 'near origin is plausible');
ev = m.evaluateRoute(route, [-122.4, 37.8]);  // San Francisco
ok(ev && ev.plausible === false && ev.distNm > 200,
   'far from leg is implausible');
ev = m.evaluateRoute(route, null);
ok(ev && ev.plausible === false, 'no position is unverified');

// Route normalization.
const vrs = m.normalizeVrsRoute({ _airports: [
  { icao: 'KSAN', iata: 'SAN', location: 'San Diego', lat: 32.73, lon: -117.19 },
  { icao: 'KDEN', iata: 'DEN', location: 'Denver', lat: 39.86, lon: -104.67 }
]});
ok(vrs && vrs.airports[0].icao_code === 'KSAN' &&
   vrs.airports[1].municipality === 'Denver', 'VRS normalize');
ok(m.normalizeVrsRoute({ _airports: [{ icao: 'X' }] }) === null,
   'VRS rejects short/bad data');
const db = m.normalizeAdsbdbRoute({ response: { flightroute: {
  origin: { icao_code: 'KSAN', latitude: 32.73, longitude: -117.19 },
  destination: { icao_code: 'KDEN', latitude: 39.86, longitude: -104.67 },
  airline: { name: 'Southwest' }
}}});
ok(db && db.airline === 'Southwest', 'adsbdb normalize');
ok(m.normalizeAdsbdbRoute({ response: {} }) === null, 'adsbdb rejects empty');

// Labels.
ok(m.altLabel({ altitude: 3200, vert_rate: 1840 }) === '3,200 ft \u2191',
   'climb label');
ok(m.altLabel({ altitude: 0, vert_rate: 0 }) === 'ground', 'ground label');
ok(m.callsignOf({ flight: ' SWA1 ', r: 'N1' }) === 'SWA1', 'callsign trim');
ok(m.haversineNm([-117.14, 32.94], [-117.1933, 32.7338]) > 10,
   'haversine sane');

// Plus One matcher (shared plusone.js, 80-tail ScheduleMaster fleet).
const plus = require('../html/plusone.js');
ok(plus.PLUS_ONE_TAILS.length === 80, 'fleet list has 80 tails');
ok(new Set(plus.PLUS_ONE_TAILS).size === 80, 'fleet tails unique');
ok(plus.isPlusOneTail({ r: 'N738QA', flight: 'N738QA' }), 'match on r');
ok(plus.isPlusOneTail({ flight: ' n4389x ' }), 'match on flight, trimmed');
ok(plus.isPlusOneTail({ registration: 'N1495U', flight: 'SWA1' }),
   'match on registration');
ok(!plus.isPlusOneTail({ r: 'N724NF' }), 'N724NF not in fleet');
ok(!plus.isPlusOneTail({ flight: 'UAL363', r: 'N59053' }), 'airliner no match');
ok(m.filterMatch('plusone', 'plusone') === true, 'Plus One chip matches');
ok(m.filterMatch('ga', 'plusone') === false, 'Plus One chip hides other GA');

console.log('test_modern_ui: ' + n + ' assertions passed');
