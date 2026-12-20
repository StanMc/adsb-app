#!/usr/bin/env node
/* Unit tests for html/autotune.js (auto-tune on aircraft select).
   Run: node tests/test_autotune.js */
'use strict';
const assert = require('assert');
const AT = require('../html/autotune.js');

let n = 0;
function eq(ac, mount, msg) {
  const r = AT.infer(ac);
  assert.strictEqual(r.mount, mount,
    msg + ' (got ' + r.mount + ': ' + r.reason + ')');
  n++;
  return r;
}

// Pattern at Montgomery (Plus One C172 downwind).
let r = eq({ lat: 32.83, lon: -117.15, altitude: 1400, speed: 90,
             track: 100, vert_rate: 0, flight: 'N738QA', t: 'C172' },
           'ksan_kmyf_twr', 'MYF pattern -> MYF primary');
assert.strictEqual(r.freq, '119.200'); n++;
assert.strictEqual(r.confidence, 'high'); n++;

// SAN departure climbing east -> SoCal East (not tower: climbing
// away above pattern altitude).
eq({ lat: 32.76, lon: -117.05, altitude: 4000, speed: 250,
     track: 90, vert_rate: 2200, flight: 'SWA100', category: 'A3' },
   'ksan_app_east', 'SAN east departure -> East 124.350');

// SAN departure climbing west over ocean -> West/NW sector.
r = AT.infer({ lat: 32.74, lon: -117.35, altitude: 3500, speed: 240,
               track: 270, vert_rate: 2000, category: 'A3' });
assert.ok(['ksan_app_west', 'ksan_app_nw'].includes(r.mount),
  'SAN west departure -> West/NW (got ' + r.mount + ')'); n++;

// SAN arrival on final, low + close + descending -> tower.
eq({ lat: 32.72, lon: -117.10, altitude: 1500, speed: 140,
     track: 270, vert_rate: -700, flight: 'SKW3103', category: 'A3' },
   'ksan1_twr', 'SAN final -> KSAN Tower');

// SAN arrival descending from the east, still high -> East sector.
eq({ lat: 32.85, lon: -116.75, altitude: 9000, speed: 280,
     track: 260, vert_rate: -1800, category: 'A3' },
   'ksan_app_east', 'SAN east arrival -> East');

// North coastal arrival descending near Carlsbad -> Del Mar.
eq({ lat: 33.15, lon: -117.35, altitude: 6000, speed: 250,
     track: 170, vert_rate: -1500, category: 'A3' },
   'ksan_app_delmar', 'north coastal -> Del Mar');

// South departure climbing toward border -> South Bay.
eq({ lat: 32.60, lon: -117.10, altitude: 5000, speed: 260,
     track: 160, vert_rate: 1800, category: 'A3' },
   'ksan_dep_125150', 'south climb -> South Bay');

// Ground at SAN -> combined ramp/del/gnd/twr feed.
eq({ lat: 32.7338, lon: -117.1933, altitude: 'ground', speed: 12 },
   'ksan1_all', 'ground SAN -> combined');
// Ground at MYF (bridge writes altitude 0).
eq({ lat: 32.8157, lon: -117.1397, altitude: 0, speed: 8 },
   'ksan_kmyf_twr', 'ground MYF -> MYF tower');
// Ground elsewhere -> no switch.
eq({ lat: 33.94, lon: -118.41, altitude: 'ground', speed: 10 },
   null, 'ground LAX -> none');

// Gillespie pattern -> SEE primary.
eq({ lat: 32.84, lon: -116.98, altitude: 1500, speed: 85,
     vert_rate: 0, t: 'C172' },
   'ksee_twr_120700', 'SEE pattern -> SEE primary');
// Palomar pattern -> CRQ.
eq({ lat: 33.14, lon: -117.29, altitude: 1400, speed: 90,
     vert_rate: -200, t: 'PA28' },
   'kcrq1', 'CRQ pattern -> CRQ tower');

// SNA arrival descending -> 119.900, never dead 126.800 mount.
r = eq({ lat: 33.72, lon: -117.78, altitude: 3500, speed: 180,
         track: 200, vert_rate: -900, category: 'A3' },
       'ksna1_twr_119900', 'SNA arrival -> 119.900');
assert.notStrictEqual(r.mount, 'ksna2_twr'); n++;
// SNA ground -> ground/tower feed.
eq({ lat: 33.6757, lon: -117.8678, altitude: 'ground', speed: 9 },
   'ksna4', 'ground SNA -> ksna4');

// High enroute -> no switch, Center reason.
r = eq({ lat: 33.5, lon: -116.5, altitude: 35000, speed: 450,
         track: 90, vert_rate: 0, category: 'A5' },
       null, 'FL350 -> none');
assert.ok(/Center/.test(r.reason), 'FL350 reason mentions Center'); n++;

// GA enroute low far from terminal -> no switch.
eq({ lat: 33.3, lon: -116.3, altitude: 5500, speed: 110,
     track: 90, vert_rate: 0, t: 'C172', flight: 'N12345' },
   null, 'GA far low -> none');

// GA in terminal flow near SAN -> sector, medium confidence.
r = AT.infer({ lat: 32.95, lon: -117.25, altitude: 4500, speed: 120,
               track: 180, vert_rate: -500, t: 'C172' });
assert.ok(r.mount && r.confidence === 'medium',
  'GA terminal flow -> medium sector (got ' + r.mount + ')'); n++;

// Low near Miramar (no feed) -> no switch, not MYF tower.
r = eq({ lat: 32.8684, lon: -117.1429, altitude: 1500, speed: 200,
         vert_rate: 0, t: 'F18' },
       null, 'Miramar pattern -> none');
assert.ok(/Miramar/.test(r.reason), 'Miramar reason'); n++;

// No position / no altitude -> none, never throws.
eq({}, null, 'empty -> none');
eq({ lat: 32.8, lon: -117.1 }, null, 'no altitude -> none');
eq(null, null, 'null -> none');

// Sector bearings sanity.
assert.strictEqual(AT.sectorFor(32.9, -116.7), 'east'); n++;
assert.strictEqual(AT.sectorFor(32.55, -117.1), 'southbay'); n++;
assert.strictEqual(AT.sectorFor(33.2, -117.4), 'delmar'); n++;

console.log('test_autotune: ' + n + ' assertions passed');
