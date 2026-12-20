/* Modern ADS-B UI prototype (Dec 20, 2026, Stan-approved concept).
   Map-first dark UI served at /dump1090/modern.html alongside the
   classic gmap.html, which is untouched. Reuses the bundled
   OpenLayers 3.17, config.js category palette, and planeObject.js
   classifyAircraft()/smoothTrailCoords(). Data comes only from the
   local bridge files (data/aircraft.json, data/receiver.json,
   data/history_N.json) and the LiveATC proxy on :8081; the only
   external calls are map tiles and, for the selected aircraft only,
   the same cached route lookup the classic UI uses. */
(function () {
'use strict';

/* ================= pure helpers (unit-tested with node) ================= */

var REF = { lat: 32.94, lon: -117.14 };  // bridge reference point

var CATEGORIES = [
  { key: 'all',       label: 'All',          cats: null },
  { key: 'plusone',   label: 'Plus One',     cats: ['plusone'] },
  { key: 'airliner',  label: 'Airliners',    cats: ['airliner'] },
  { key: 'bizjet',    label: 'Biz / Turbo',  cats: ['bizjet'] },
  { key: 'ga',        label: 'GA',           cats: ['ga'] },
  { key: 'heli',      label: 'Helicopters',  cats: ['heli'] },
  { key: 'military',  label: 'Military',     cats: ['military'] },
  { key: 'ground',    label: 'Ground',       cats: ['ground'] }
];

var AIRPORTS = {
  KSAN: { name: 'San Diego Intl',        lat: 32.7338, lon: -117.1933 },
  SAN:  { name: 'San Diego Intl',        lat: 32.7338, lon: -117.1933 },
  KMYF: { name: 'Montgomery-Gibbs',      lat: 32.8157, lon: -117.1397 },
  MYF:  { name: 'Montgomery-Gibbs',      lat: 32.8157, lon: -117.1397 },
  KSEE: { name: 'Gillespie Field',       lat: 32.8262, lon: -116.9719 },
  SEE:  { name: 'Gillespie Field',       lat: 32.8262, lon: -116.9719 },
  KCRQ: { name: 'McClellan-Palomar',     lat: 33.1277, lon: -117.2802 },
  CRQ:  { name: 'McClellan-Palomar',     lat: 33.1277, lon: -117.2802 },
  KNKX: { name: 'MCAS Miramar',          lat: 32.8684, lon: -117.1429 },
  KSNA: { name: 'John Wayne / Orange Co',lat: 33.6757, lon: -117.8678 },
  SNA:  { name: 'John Wayne / Orange Co',lat: 33.6757, lon: -117.8678 },
  KLAX: { name: 'Los Angeles Intl',      lat: 33.9416, lon: -118.4085 },
  LAX:  { name: 'Los Angeles Intl',      lat: 33.9416, lon: -118.4085 }
};

// Emergency squawks always show, whatever the filter says.
function filterMatch(cat, filterKey) {
  if (cat === 'emergency') return true;
  if (!filterKey || filterKey === 'all') return true;
  for (var i = 0; i < CATEGORIES.length; i++) {
    if (CATEGORIES[i].key === filterKey) {
      return CATEGORIES[i].cats.indexOf(cat) >= 0;
    }
  }
  return true;
}

function callsignOf(ac) {
  return ((ac && ac.flight) || '').trim() || (ac && ac.r) || (ac && ac.hex) || '?';
}

// Ranked search over aircraft + known airports. Returns up to `limit`
// results: {kind:'aircraft', ac} or {kind:'airport', code, name, lat, lon}.
function searchAircraft(list, query, limit) {
  var q = String(query || '').trim().toUpperCase();
  if (!q) return [];
  limit = limit || 8;
  var scored = [];
  (list || []).forEach(function (ac) {
    var fields = [ac.flight, ac.r, ac.hex, ac.t].map(function (v) {
      return String(v || '').trim().toUpperCase();
    });
    var score = -1;
    fields.forEach(function (f, idx) {
      if (!f) return;
      if (f === q) score = Math.max(score, 100 - idx);
      else if (f.indexOf(q) === 0) score = Math.max(score, 80 - idx);
      else if (f.indexOf(q) > 0) score = Math.max(score, 50 - idx);
    });
    if (score >= 0) scored.push({ score: score, ac: ac });
  });
  scored.sort(function (a, b) {
    return b.score - a.score ||
      callsignOf(a.ac).localeCompare(callsignOf(b.ac));
  });
  var out = scored.slice(0, limit).map(function (s) {
    return { kind: 'aircraft', ac: s.ac };
  });
  Object.keys(AIRPORTS).forEach(function (code) {
    if (code.indexOf(q) === 0 && out.length < limit) {
      var a = AIRPORTS[code];
      out.push({ kind: 'airport', code: code, name: a.name,
                 lat: a.lat, lon: a.lon });
    }
  });
  return out;
}

/* Route logic is shared with the classic UI in html/route.js
   (both sources scored vs position+direction; see its header). */
var RouteLookup = (typeof module !== 'undefined' && module.exports &&
                   typeof document === 'undefined')
  ? require('./route.js') : window.RouteLookup;
function haversineNm(a, b) { return RouteLookup.haversineNm(a, b); }
function segmentDistNm(pos, a, b) {
  return RouteLookup.segmentDistNm(pos, a, b);
}
function evaluateRoute(route, pos, ac) {
  return RouteLookup.evaluate({ candidates: [route] }, pos, ac || null);
}
function normalizeVrsRoute(data) {
  return RouteLookup.normalizeVrsRoute(data);
}
function normalizeAdsbdbRoute(data) {
  return RouteLookup.normalizeAdsbdbRoute(data);
}
function fmtInt(n) {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function altLabel(ac) {
  if (ac.altitude === 'ground' || ac.altitude === 0) return 'ground';
  if (typeof ac.altitude !== 'number') return '';
  var arrow = '';
  if (ac.vert_rate > 300) arrow = ' \u2191';
  else if (ac.vert_rate < -300) arrow = ' \u2193';
  return fmtInt(ac.altitude) + ' ft' + arrow;
}

if (typeof module !== 'undefined' && module.exports &&
    typeof document === 'undefined') {
  module.exports = {
    CATEGORIES: CATEGORIES, AIRPORTS: AIRPORTS, filterMatch: filterMatch,
    searchAircraft: searchAircraft, haversineNm: haversineNm,
    segmentDistNm: segmentDistNm, evaluateRoute: evaluateRoute,
    normalizeVrsRoute: normalizeVrsRoute,
    normalizeAdsbdbRoute: normalizeAdsbdbRoute, altLabel: altLabel,
    callsignOf: callsignOf
  };
  return;
}

/* ================= browser app ================= */

function $(id) { return document.getElementById(id); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;',
             '"': '&quot;', "'": '&#39;' }[c];
  });
}

var state = {
  aircraft: {},        // hex -> {ac, cat, feature, styleKey, trailPts}
  selectedHex: null,
  filter: 'all',
  layer: 'dark',
  showAllTrails: false,
  showRings: true,
  showLabels: true,
  dataNow: null,       // bridge 'now' of last processed aircraft.json
  dataAgeS: null,
  source: null,
  historyLoaded: false,
  routeCache: {},
  routePending: {},
  routeDrawnKey: null
};

/* ---------- category colors (palette from config.js) ---------- */
var FALLBACK_COLORS = {
  airliner: '#3b82c4', bizjet: '#9b6dd6', ga: '#f59e0b', heli: '#14b8a6',
  military: '#7a8c3f', ground: '#8c8c8c', unknown: '#616161',
  emergency: '#e02b2b', plusone: '#ff1a1a'
};
function catColor(cat, selected, stale) {
  // Plus One red is deliberately vivid pure red (#ff1a1a) so it
  // cannot be confused with amber GA on streets, dark, or the tan
  // FAA sectional (Stan feedback Dec 20, 2026).
  if (cat === 'plusone') {
    return stale ? '#ff8080' : selected ? '#ff4d4d' : '#ff1a1a';
  }
  var pal = (typeof ColorByCategory !== 'undefined') ? ColorByCategory : null;
  if (!pal || !pal[cat]) return FALLBACK_COLORS[cat] || FALLBACK_COLORS.unknown;
  var base = pal[cat], h = base.h, s = base.s, l = base.l;
  if (typeof state !== 'undefined' && state.layer === 'dark') l += 14;
  if (stale && pal.stale) { s += pal.stale.s; l += pal.stale.l; }
  if (selected && pal.selected) { s += pal.selected.s; l += pal.selected.l; }
  if (h < 0) h = (h % 360) + 360;
  s = Math.max(0, Math.min(95, s));
  l = Math.max(5, Math.min(92, l));
  return 'hsl(' + h + ',' + s + '%,' + l + '%)';
}
var CAT_LABELS = {
  airliner: 'Airliner', bizjet: 'Bizjet / turboprop', ga: 'Light GA',
  heli: 'Helicopter', military: 'Military', ground: 'On ground',
  unknown: 'Unknown', emergency: 'Emergency squawk',
  plusone: 'Plus One Flyers'
};

/* ---------- map ---------- */
var faaBase = 'https://tiles.arcgis.com/tiles/ssFJjBXIUyZDrSYZ/' +
              'arcgis/rest/services/';
function faaChartLayer(service, minZoom, maxZoom, visMin, visMax) {
  var res = function (z) { return 156543.03392804097 / Math.pow(2, z); };
  return new ol.layer.Tile({
    visible: false, zIndex: 2,
    maxResolution: res(visMin - 0.5),
    minResolution: res(visMax + 0.5),
    source: new ol.source.XYZ({
      url: faaBase + service + '/MapServer/tile/{z}/{y}/{x}',
      minZoom: minZoom, maxZoom: maxZoom,
      attributions: 'FAA Aeronautical Information Services'
    })
  });
}
var streetsLayer = new ol.layer.Tile({
  zIndex: 0, visible: false,
  source: new ol.source.OSM()
});
/* Dark base = Esri World Dark Gray Canvas (base + reference labels).
   CARTO dark_matter now renders an "API KEY REQUIRED" watermark,
   and OpenLayers 3.17 composites all layers onto ONE canvas, so a
   CSS invert filter cannot darken only the base layer. */
var esriDarkAttribution = 'Esri, HERE, Garmin, FAO, NOAA, USGS, ' +
  '&copy; OpenStreetMap contributors';
var darkBaseLayer = new ol.layer.Tile({
  zIndex: 0, visible: false,
  source: new ol.source.XYZ({
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/' +
         'Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    attributions: esriDarkAttribution
  })
});
var darkRefLayer = new ol.layer.Tile({
  zIndex: 1, visible: false,
  source: new ol.source.XYZ({
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/' +
         'Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
    attributions: esriDarkAttribution
  })
});
var chartLayers = {
  sectional: faaChartLayer('VFR_Sectional', 8, 12, 7, 14),
  tac: faaChartLayer('VFR_Terminal', 10, 12, 9, 14)
};

function ringPolygon(nm) {
  var pts = [], lat1 = REF.lat * Math.PI / 180, lon1 = REF.lon * Math.PI / 180;
  var d = nm / 3440.065;
  for (var i = 0; i <= 72; i++) {
    var brg = i * 2 * Math.PI / 72;
    var lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) +
        Math.cos(lat1) * Math.sin(d) * Math.cos(brg));
    var lon2 = lon1 + Math.atan2(
        Math.sin(brg) * Math.sin(d) * Math.cos(lat1),
        Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
    pts.push(ol.proj.fromLonLat([lon2 * 180 / Math.PI, lat2 * 180 / Math.PI]));
  }
  return pts;
}
var ringFeatures = new ol.Collection();
[50, 100, 150, 200].forEach(function (nm) {
  var f = new ol.Feature(new ol.geom.LineString(ringPolygon(nm)));
  f.setStyle(new ol.style.Style({
    stroke: new ol.style.Stroke({
      color: 'rgba(125,211,252,0.35)', width: 1, lineDash: [5, 6]
    }),
    text: new ol.style.Text({
      text: nm + ' nm', font: '10px sans-serif', offsetY: -8,
      fill: new ol.style.Fill({ color: 'rgba(186,230,253,0.8)' }),
      stroke: new ol.style.Stroke({ color: 'rgba(8,15,28,0.8)', width: 3 })
    })
  }));
  ringFeatures.push(f);
});
var ringsLayer = new ol.layer.Vector({
  zIndex: 3, source: new ol.source.Vector({ features: ringFeatures })
});
var trailFeatures = new ol.Collection();
var trailsLayer = new ol.layer.Vector({
  zIndex: 4, source: new ol.source.Vector({ features: trailFeatures })
});
var routeFeatures = new ol.Collection();
var routeLayer = new ol.layer.Vector({
  zIndex: 5, source: new ol.source.Vector({ features: routeFeatures })
});
var aircraftFeatures = new ol.Collection();
var aircraftLayer = new ol.layer.Vector({
  zIndex: 6, source: new ol.source.Vector({ features: aircraftFeatures })
});
/* Magenta transcription highlight: highest zIndex, above charts,
   markers, route and trails (the Dec 19 ring bug was this layer
   returning false once created and/or drawing under the chart). */
var highlightFeatures = new ol.Collection();
var highlightLayer = new ol.layer.Vector({
  zIndex: 1000, source: new ol.source.Vector({ features: highlightFeatures })
});

var savedCenter = null, savedZoom = 9;
try {
  savedCenter = JSON.parse(localStorage['ModernCenter'] || 'null');
  savedZoom = Number(localStorage['ModernZoom']) || 9;
} catch (e) { /* fresh start */ }
var map = new ol.Map({
  target: 'map',
  layers: [streetsLayer, darkBaseLayer, darkRefLayer,
           chartLayers.sectional, chartLayers.tac,
           ringsLayer, trailsLayer, routeLayer, aircraftLayer,
           highlightLayer],
  view: new ol.View({
    center: ol.proj.fromLonLat(savedCenter || [REF.lon, REF.lat]),
    zoom: savedZoom, minZoom: 5, maxZoom: 15
  }),
  controls: [new ol.control.Zoom(),
             new ol.control.Attribution({ collapsed: false }),
             new ol.control.ScaleLine({ units: 'nautical' })],
  loadTilesWhileAnimating: true,
  loadTilesWhileInteracting: true
});
map.getView().on('change:center', function () {
  try {
    localStorage['ModernCenter'] = JSON.stringify(
      ol.proj.toLonLat(map.getView().getCenter()));
  } catch (e) {}
});
map.getView().on('change:resolution', function () {
  try { localStorage['ModernZoom'] = map.getView().getZoom(); } catch (e) {}
  updateChartHint();
  refreshAllStyles();  // label declutter depends on zoom
});
function centerOn(lon, lat, zoom) {
  var view = map.getView();
  var target = ol.proj.fromLonLat([lon, lat]);
  if (view.animate) {
    view.animate({ center: target, zoom: zoom || Math.max(view.getZoom(), 10),
                   duration: 450 });
  } else {
    view.setCenter(target);
    if (zoom) view.setZoom(zoom);
  }
}

/* ---------- layer switcher ---------- */
var CHART_RANGES = { sectional: [7, 14], tac: [9, 14] };
function applyLayer(choice) {
  if (['streets', 'sectional', 'tac', 'dark'].indexOf(choice) < 0) {
    choice = 'dark';
  }
  state.layer = choice;
  // Charts draw over streets (transparent/404 areas show streets),
  // exactly like the classic UI.
  streetsLayer.setVisible(choice !== 'dark');
  darkBaseLayer.setVisible(choice === 'dark');
  darkRefLayer.setVisible(choice === 'dark');
  chartLayers.sectional.setVisible(choice === 'sectional');
  chartLayers.tac.setVisible(choice === 'tac');
  try { localStorage['ModernLayer'] = choice; } catch (e) {}
  var btns = document.querySelectorAll('#layer_control button');
  for (var i = 0; i < btns.length; i++) {
    btns[i].setAttribute('aria-pressed',
      btns[i].getAttribute('data-layer') === choice ? 'true' : 'false');
  }
  updateChartHint();
  if (typeof buildLegend === 'function') buildLegend();
  if (typeof refreshAllStyles === 'function') refreshAllStyles();
}
function updateChartHint() {
  var hint = $('chart_hint');
  var range = CHART_RANGES[state.layer];
  if (!range) { hint.hidden = true; return; }
  var zoom = map.getView().getZoom();
  hint.hidden = false;
  if (zoom < range[0]) {
    hint.textContent = 'Zoom in to ' + range[0] +
      '+ to see the chart (streets show outside chart zoom/coverage).';
  } else if (zoom > range[1]) {
    hint.textContent = 'Zoom out to ' + range[1] +
      ' or less to see the chart.';
  } else {
    hint.textContent = 'FAA chart over streets; not for navigation.';
  }
}
document.querySelectorAll('#layer_control button').forEach(function (b) {
  b.addEventListener('click', function () {
    applyLayer(b.getAttribute('data-layer'));
  });
});
applyLayer((function () {
  try { return localStorage['ModernLayer'] || 'dark'; }
  catch (e) { return 'dark'; }
})());

/* ---------- map toggles + legend ---------- */
function wireToggle(id, initial, onChange) {
  var el = $(id);
  el.setAttribute('aria-pressed', initial ? 'true' : 'false');
  el.addEventListener('click', function () {
    var now = el.getAttribute('aria-pressed') !== 'true';
    el.setAttribute('aria-pressed', now ? 'true' : 'false');
    onChange(now);
  });
}
wireToggle('trails_toggle', false, function (on) {
  state.showAllTrails = on; rebuildTrails();
});
wireToggle('rings_toggle', true, function (on) {
  state.showRings = on; ringsLayer.setVisible(on);
});
wireToggle('labels_toggle', true, function (on) {
  state.showLabels = on; refreshAllStyles();
});
function buildLegend() {
  $('legend').innerHTML = ['plusone', 'airliner', 'bizjet', 'ga', 'heli',
      'military', 'ground', 'emergency'].map(function (cat) {
    return '<span class="sw" style="background:' + catColor(cat) +
      '"></span>' + esc(CAT_LABELS[cat]);
  }).join('<br>');
}
buildLegend();

/* ---------- aircraft markers ---------- */
var PLANE_PATH = 'M12 2 L15 10 L22 14 L22 17 L15 15 L15 20 L18 22 L18 24 ' +
                 'L12 22.5 L6 24 L6 22 L9 20 L9 15 L2 17 L2 14 L9 10 Z';
var iconCache = {};
function planeIcon(cat, selected, stale) {
  var key = cat + '|' + (selected ? 1 : 0) + '|' + (stale ? 1 : 0);
  if (!iconCache[key]) {
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" ' +
      'viewBox="0 0 24 24"><path d="' + PLANE_PATH + '" fill="' +
      catColor(cat, selected, stale) + '" stroke="' +
      ((selected || cat === 'plusone') ? '#ffffff'
                                      : 'rgba(8,15,28,0.85)') +
      '" stroke-width="' +
      (cat === 'plusone' ? 2.4 : selected ? 1.6 : 1) + '"/></svg>';
    iconCache[key] = 'data:image/svg+xml;charset=utf-8,' +
      encodeURIComponent(svg);
  }
  return iconCache[key];
}
function labelVisible(entry) {
  if (!state.showLabels) return entry.ac.hex === state.selectedHex;
  var zoom = map.getView().getZoom();
  if (entry.ac.hex === state.selectedHex) return true;
  if (zoom >= 10) return entry.cat !== 'ground';
  if (zoom >= 9 && (entry.cat === 'airliner' || entry.cat === 'military' ||
                    entry.cat === 'emergency' || entry.cat === 'plusone')) {
    return true;
  }
  return false;
}
function styleFor(entry) {
  var ac = entry.ac;
  var selected = ac.hex === state.selectedHex;
  var stale = (ac.seen_pos != null && ac.seen_pos > 30);
  var scale = entry.cat === 'airliner' ? 1.05 :
              entry.cat === 'plusone' ? 1.08 :
              entry.cat === 'ga' ? 0.8 :
              entry.cat === 'ground' ? 0.65 : 0.9;
  if (selected) scale *= 1.25;
  var style = {
    image: new ol.style.Icon({
      src: planeIcon(entry.cat, selected, stale),
      scale: scale,
      rotation: (typeof ac.track === 'number' ? ac.track : 0) * Math.PI / 180,
      rotateWithView: true,
      opacity: stale ? 0.55 : 1
    })
  };
  if (labelVisible(entry)) {
    var alt = altLabel(ac);
    style.text = new ol.style.Text({
      text: callsignOf(ac) + (alt ? '\n' + alt : ''),
      font: ((selected || entry.cat === 'plusone') ? 'bold ' : '') +
        '11px Inter, system-ui, sans-serif',
      offsetY: -24, textAlign: 'center',
      fill: new ol.style.Fill({
        color: entry.cat === 'plusone' ? '#ff1a1a'
             : selected ? '#ffffff' : '#e2e8f0'
      }),
      stroke: new ol.style.Stroke({ color: 'rgba(8,15,28,0.9)', width: 3 })
    });
  }
  return new ol.style.Style(style);
}
function styleKeyFor(entry) {
  var ac = entry.ac;
  return [entry.cat, ac.hex === state.selectedHex ? 1 : 0,
          (ac.seen_pos > 30) ? 1 : 0,
          Math.round((ac.track || 0) / 5),
          labelVisible(entry) ? callsignOf(ac) + altLabel(ac) : ''
         ].join('|');
}
function refreshStyle(entry) {
  var key = styleKeyFor(entry);
  if (key !== entry.styleKey) {
    entry.styleKey = key;
    entry.feature.setStyle(styleFor(entry));
  }
}
function refreshAllStyles() {
  Object.keys(state.aircraft).forEach(function (hex) {
    refreshStyle(state.aircraft[hex]);
  });
}

/* ---------- filter chips ---------- */
function buildChips(counts) {
  var wrap = $('filter_chips');
  wrap.innerHTML = '';
  CATEGORIES.forEach(function (c) {
    var n = c.key === 'all' ? counts.total : (counts[c.key] || 0);
    var b = document.createElement('button');
    b.className = 'chip';
    b.setAttribute('aria-pressed', state.filter === c.key ? 'true' : 'false');
    var sw = c.key === 'all' ? '' :
      '<span class="sw" style="background:' + catColor(c.key) + '"></span>';
    b.innerHTML = sw + esc(c.label) + ' <b>' + n + '</b>';
    b.addEventListener('click', function () {
      state.filter = c.key;
      applyFilter();
      buildChips(lastCounts);
    });
    wrap.appendChild(b);
  });
}
var lastCounts = { total: 0 };
function applyFilter() {
  Object.keys(state.aircraft).forEach(function (hex) {
    var entry = state.aircraft[hex];
    var show = filterMatch(entry.cat, state.filter) ||
               hex === state.selectedHex;
    entry.feature.setStyle(show ? styleFor(entry) : null);
    entry.styleKey = show ? styleKeyFor(entry) : 'hidden';
  });
  rebuildTrails();
}

/* ---------- trails ---------- */
function trailLine(entry, isSelected) {
  var pts = entry.trailPts;
  if (!pts || pts.length < 2) return null;
  var projected = pts.map(function (p) { return ol.proj.fromLonLat(p); });
  var smoothed = (typeof smoothTrailCoords === 'function')
    ? smoothTrailCoords(projected, 2) : projected;
  var f = new ol.Feature(new ol.geom.LineString(smoothed));
  f.setStyle(new ol.style.Style({
    stroke: new ol.style.Stroke({
      color: isSelected ? 'rgba(45,212,191,0.95)' : catColor(entry.cat),
      width: isSelected ? 3 : 1.5,
      lineDash: isSelected ? null : [4, 5]
    })
  }));
  return f;
}
function rebuildTrails() {
  trailFeatures.clear();
  Object.keys(state.aircraft).forEach(function (hex) {
    var entry = state.aircraft[hex];
    var isSel = hex === state.selectedHex;
    if (!isSel && !state.showAllTrails) return;
    if (!isSel && !filterMatch(entry.cat, state.filter)) return;
    var line = trailLine(entry, isSel);
    if (line) trailFeatures.push(line);
  });
}

/* ---------- route (selected only, cached, plausibility-checked) ---------- */
function greatCirclePoints(a, b) {
  function toVec(ll) {
    var lon = ll[0] * Math.PI / 180, lat = ll[1] * Math.PI / 180;
    return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon),
            Math.sin(lat)];
  }
  var va = toVec(a), vb = toVec(b);
  var dot = Math.max(-1, Math.min(1,
    va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]));
  var angle = Math.acos(dot);
  if (angle < 1e-6) return [a, b];
  var segments = Math.max(16, Math.min(256,
    Math.ceil(angle * 180 / Math.PI * 2)));
  var sinAngle = Math.sin(angle), points = [];
  for (var i = 0; i <= segments; i++) {
    var f = i / segments;
    var ka = Math.sin((1 - f) * angle) / sinAngle;
    var kb = Math.sin(f * angle) / sinAngle;
    var x = ka * va[0] + kb * vb[0];
    var y = ka * va[1] + kb * vb[1];
    var z = ka * va[2] + kb * vb[2];
    points.push([Math.atan2(y, x) * 180 / Math.PI,
                 Math.atan2(z, Math.sqrt(x * x + y * y)) * 180 / Math.PI]);
  }
  return points;
}
function clearRouteLine() {
  if (state.routeDrawnKey !== null) {
    routeFeatures.clear();
    state.routeDrawnKey = null;
  }
}
function drawRouteLine(callsign, ev) {
  if (!ev || !ev.plausible) { clearRouteLine(); return; }
  var o = ev.origin, d = ev.destination;
  var key = callsign + '|' + (o.icao_code || o.iata_code) + '>' +
            (d.icao_code || d.iata_code);
  if (key === state.routeDrawnKey) return;
  clearRouteLine();
  state.routeDrawnKey = key;
  var points = greatCirclePoints([o.longitude, o.latitude],
                                 [d.longitude, d.latitude]);
  var lines = [], current = [points[0]];
  for (var i = 1; i < points.length; i++) {
    if (Math.abs(points[i][0] - points[i - 1][0]) > 180) {
      lines.push(current); current = [];
    }
    current.push(points[i]);
  }
  lines.push(current);
  var geom = new ol.geom.MultiLineString(lines);
  geom.transform('EPSG:4326', 'EPSG:3857');
  var line = new ol.Feature(geom);
  line.setStyle(new ol.style.Style({
    stroke: new ol.style.Stroke({ color: '#2f7bff', width: 3 })
  }));
  routeFeatures.push(line);
  [o, d].forEach(function (apt) {
    var marker = new ol.Feature(new ol.geom.Point(
      ol.proj.fromLonLat([apt.longitude, apt.latitude])));
    marker.setStyle(new ol.style.Style({
      image: new ol.style.Circle({
        radius: 5, snapToPixel: false,
        fill: new ol.style.Fill({ color: '#2f7bff' }),
        stroke: new ol.style.Stroke({ color: '#ffffff', width: 2 })
      }),
      text: new ol.style.Text({
        text: apt.icao_code || apt.iata_code || '',
        font: 'bold 12px sans-serif', offsetY: -14,
        fill: new ol.style.Fill({ color: '#7db4ff' }),
        stroke: new ol.style.Stroke({ color: 'rgba(8,15,28,0.9)', width: 3 })
      })
    }));
    routeFeatures.push(marker);
  });
}
/* ---------- selected card ---------- */
function airportCode(apt) { return apt.icao_code || apt.iata_code || '?'; }
function airportPlace(apt) { return apt.municipality || apt.name || ''; }
function updateSelectedCard() {
  var entry = state.aircraft[state.selectedHex];
  $('selected_empty').hidden = !!entry;
  $('selected_body').hidden = !entry;
  if (!entry) { clearRouteLine(); return; }
  var ac = entry.ac;
  $('sel_callsign').textContent = callsignOf(ac);
  var badge = $('sel_category');
  badge.textContent = CAT_LABELS[entry.cat] || entry.cat;
  badge.style.background = catColor(entry.cat, true);
  var typeBits = [];
  if (ac.t) typeBits.push(ac.t);
  if (ac.desc) typeBits.push(ac.desc);
  if (ac.r && ac.r !== callsignOf(ac)) typeBits.push('tail ' + ac.r);
  $('sel_type').textContent = typeBits.join(' \u2014 ') || 'Type unknown';

  $('sel_alt').textContent =
    (ac.altitude === 'ground' || ac.altitude === 0) ? 'Ground' :
    typeof ac.altitude === 'number' ? fmtInt(ac.altitude) + ' ft' : '\u2014';
  $('sel_vert').textContent = typeof ac.vert_rate === 'number'
    ? (ac.vert_rate > 0 ? '+' : '') + fmtInt(ac.vert_rate) + ' fpm' : '\u2014';
  $('sel_speed').textContent = typeof ac.speed === 'number'
    ? fmtInt(ac.speed) + ' kt' : '\u2014';
  $('sel_track').textContent = typeof ac.track === 'number'
    ? ('00' + Math.round(ac.track)).slice(-3) + '\u00b0' : '\u2014';

  var routeEl = $('sel_route');
  var callsign = callsignOf(ac);
  var bundle = RouteLookup.forCallsign(callsign, updateSelectedCard);
  if (bundle === undefined) {
    routeEl.hidden = false;
    routeEl.innerHTML = '<div class="muted small">Looking up route&hellip;</div>';
    clearRouteLine();
  } else if (!bundle) {
    routeEl.hidden = true;
    routeEl.innerHTML = '';
    clearRouteLine();
  } else {
    var pos = (typeof ac.lon === 'number' && typeof ac.lat === 'number')
      ? [ac.lon, ac.lat] : null;
    var ev = RouteLookup.evaluate(bundle, pos, ac);
    routeEl.hidden = false;
    var html = '<div class="route-main"><div>' + esc(airportCode(ev.origin)) +
      '<small>' + esc(airportPlace(ev.origin)) + '</small></div>' +
      '<div class="line"></div><div>' + esc(airportCode(ev.destination)) +
      '<small>' + esc(airportPlace(ev.destination)) + '</small></div></div>';
    if (!ev.plausible && ev.distNm !== null) {
      html += '<div class="route-note">Published route doesn\u2019t match ' +
        'aircraft position (' + Math.round(ev.distNm) +
        ' nm off route) \u2014 line hidden.</div>';
    }
    html += '<div class="route-src">Route: ' + esc(ev.source) +
      (ev.airline ? ' \u00b7 ' + esc(ev.airline) : '') +
      (ev.reversed ? ' \u00b7 direction from track' : '') + '</div>';
    routeEl.innerHTML = html;
    drawRouteLine(callsign, ev);
  }

  var rows = [
    ['Hex', ac.hex], ['Tail', ac.r || '\u2014'],
    ['Squawk', ac.squawk || '\u2014'],
    ['Category', (ac.category || '\u2014') + ' (' + entry.cat + ')'],
    ['Position age', ac.seen_pos != null
      ? Math.round(ac.seen_pos) + ' s' : '\u2014'],
    ['Last message', ac.seen != null ? Math.round(ac.seen) + ' s ago' : '\u2014'],
    ['Distance from ref', (typeof ac.lat === 'number')
      ? Math.round(haversineNm([REF.lon, REF.lat], [ac.lon, ac.lat])) + ' nm'
      : '\u2014']
  ];
  if (/^[A-Z]{3}[0-9]/.test(callsign)) {
    rows.push(['FlightAware',
      '<a target="_blank" rel="noopener" href="https://flightaware.com/live/flight/' +
      encodeURIComponent(callsign) + '">' + esc(callsign) + '</a>']);
  }
  $('sel_detail_list').innerHTML = rows.map(function (r) {
    var v = r[0] === 'FlightAware' ? r[1] : esc(r[1]);
    return '<dt>' + esc(r[0]) + '</dt><dd>' + v + '</dd>';
  }).join('');
}
function selectAircraft(hex, center) {
  var prev = state.aircraft[state.selectedHex];
  state.selectedHex = hex;
  if (prev) { prev.styleKey = null; refreshStyle(prev); }
  var entry = state.aircraft[hex];
  if (entry) {
    entry.styleKey = null;
    entry.feature.setStyle(styleFor(entry));
    entry.styleKey = styleKeyFor(entry);
    if (center && typeof entry.ac.lon === 'number') {
      centerOn(entry.ac.lon, entry.ac.lat);
    }
  }
  updateSelectedCard();
  rebuildTrails();
  if (entry && typeof applyAutoTune === 'function') {
    applyAutoTune(entry.ac);
  }
}
map.on('click', function (evt) {
  var found = null;
  map.forEachFeatureAtPixel(evt.pixel, function (feature) {
    var hex = feature.get('hex');
    if (hex && !found) found = hex;
  }, { hitTolerance: 6 });
  if (found) selectAircraft(found, false);
});

/* ---------- nearest list ---------- */
function updateNearest() {
  var myf = AIRPORTS.KMYF;
  var rows = Object.keys(state.aircraft).map(function (hex) {
    var e = state.aircraft[hex];
    if (typeof e.ac.lat !== 'number' || e.cat === 'ground') return null;
    return { hex: hex, entry: e,
             dist: haversineNm([myf.lon, myf.lat], [e.ac.lon, e.ac.lat]) };
  }).filter(Boolean).sort(function (a, b) { return a.dist - b.dist; })
    .slice(0, 5);
  var el = $('nearest_list');
  el.innerHTML = '';
  if (!rows.length) { el.textContent = 'No airborne aircraft nearby.'; return; }
  rows.forEach(function (r) {
    var b = document.createElement('button');
    b.className = 'nearest-row';
    b.innerHTML = '<span><b>' + esc(callsignOf(r.entry.ac)) + '</b>' +
      (r.entry.ac.t ? ' \u00b7 ' + esc(r.entry.ac.t) : '') +
      ' \u00b7 ' + esc(altLabel(r.entry.ac)) + '</span>' +
      '<span class="dist">' + r.dist.toFixed(1) + ' nm</span>';
    b.addEventListener('click', function () { selectAircraft(r.hex, true); });
    el.appendChild(b);
  });
}

/* ---------- data polling (local bridge files only) ---------- */
function classify(ac) {
  var cat = 'unknown';
  if (typeof classifyAircraft === 'function') {
    cat = classifyAircraft({
      t: ac.t, desc: ac.desc, category: ac.category, flight: ac.flight,
      squawk: ac.squawk, altitude: ac.altitude, speed: ac.speed
    });
  }
  // Plus One Flyers fleet aircraft are red, overriding category
  // color (shared list in plusone.js). Emergency squawk stays
  // emergency (also red).
  if (cat !== 'emergency' && typeof isPlusOneTail === 'function' &&
      isPlusOneTail(ac)) {
    return 'plusone';
  }
  return cat;
}
function processAircraft(data) {
  var list = (data.aircraft || []).filter(function (ac) {
    return typeof ac.lat === 'number' && typeof ac.lon === 'number';
  });
  var seen = {};
  var counts = { total: list.length };
  list.forEach(function (ac) {
    seen[ac.hex] = true;
    var cat = classify(ac);
    if (CATEGORIES.some(function (c) { return c.key === cat; })) {
      counts[cat] = (counts[cat] || 0) + 1;
    }
    var entry = state.aircraft[ac.hex];
    if (!entry) {
      entry = state.aircraft[ac.hex] = {
        ac: ac, cat: cat, styleKey: null, trailPts: [],
        feature: new ol.Feature()
      };
      entry.feature.set('hex', ac.hex);
      aircraftFeatures.push(entry.feature);
    }
    entry.ac = ac;
    entry.cat = cat;
    entry.feature.setGeometry(new ol.geom.Point(
      ol.proj.fromLonLat([ac.lon, ac.lat])));
    var last = entry.trailPts[entry.trailPts.length - 1];
    if (!last || last[0] !== ac.lon || last[1] !== ac.lat) {
      entry.trailPts.push([ac.lon, ac.lat]);
      if (entry.trailPts.length > 240) entry.trailPts.shift();
    }
    var show = filterMatch(cat, state.filter) ||
               ac.hex === state.selectedHex;
    if (show) refreshStyle(entry);
    else if (entry.styleKey !== 'hidden') {
      entry.feature.setStyle(null);
      entry.styleKey = 'hidden';
    }
  });
  Object.keys(state.aircraft).forEach(function (hex) {
    if (!seen[hex]) {
      aircraftFeatures.remove(state.aircraft[hex].feature);
      delete state.aircraft[hex];
      if (state.selectedHex === hex) {
        state.selectedHex = null;
        updateSelectedCard();
      }
    }
  });
  lastCounts = counts;
  buildChips(counts);
  updateNearest();
  if (state.selectedHex) updateSelectedCard();
  rebuildTrails();
  $('live_text').textContent = 'LIVE \u00b7 ' + counts.total + ' aircraft';
  maybeSelfTest();
}
function pollAircraft() {
  fetch('data/aircraft.json', { cache: 'no-store' })
    .then(function (r) { return r.json(); })
    .then(function (data) {
      state.dataAgeS = Math.max(0, Date.now() / 1000 - data.now);
      var stale = state.dataAgeS > 45;
      $('live_pill').className = 'live-pill' + (stale ? ' stale' : '');
      updateSourceLine();
      if (data.now !== state.dataNow) {
        state.dataNow = data.now;
        processAircraft(data);
      }
    })
    .catch(function () {
      $('live_pill').className = 'live-pill stale';
      $('live_text').textContent = 'data unavailable';
    });
}
function updateSourceLine() {
  var bits = ['250 nm'];
  if (state.source) bits.push(state.source);
  if (state.dataAgeS !== null) {
    bits.push('updated ' + Math.round(state.dataAgeS) + ' sec ago');
  }
  if (state.dataAgeS !== null && state.dataAgeS > 45) bits.push('(stale)');
  $('source_line').textContent = bits.join(' \u00b7 ');
}
function pollReceiver() {
  fetch('data/receiver.json', { cache: 'no-store' })
    .then(function (r) { return r.json(); })
    .then(function (data) {
      var m = /\(([^,]+),/.exec(data.version || '');
      state.source = m ? m[1] : (data.version || null);
      updateSourceLine();
      if (!state.historyLoaded && data.history) {
        state.historyLoaded = true;
        loadHistory(data.history);
      }
    })
    .catch(function () {});
}
/* History snapshots (45 min) seed the trails so a refresh keeps them,
   same files the classic UI replays. Sequential batches, local only. */
function loadHistory(count) {
  var snapshots = [];
  var idx = 0;
  function nextBatch() {
    var batch = [];
    for (var i = 0; i < 6 && idx < count; i++, idx++) {
      batch.push(fetch('data/history_' + idx + '.json')
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; }));
    }
    if (!batch.length) { applyHistory(snapshots); return; }
    Promise.all(batch).then(function (results) {
      results.forEach(function (s) { if (s) snapshots.push(s); });
      nextBatch();
    });
  }
  nextBatch();
}
function applyHistory(snapshots) {
  snapshots.sort(function (a, b) { return a.now - b.now; });
  var byHex = {};
  snapshots.forEach(function (snap) {
    (snap.aircraft || []).forEach(function (ac) {
      if (typeof ac.lat !== 'number' || typeof ac.lon !== 'number') return;
      (byHex[ac.hex] = byHex[ac.hex] || []).push([ac.lon, ac.lat]);
    });
  });
  Object.keys(byHex).forEach(function (hex) {
    var entry = state.aircraft[hex];
    if (!entry) return;
    var hist = byHex[hex];
    var live = entry.trailPts;
    entry.trailPts = hist.concat(live.filter(function (p) {
      var lastHist = hist[hist.length - 1];
      return !lastHist || p[0] !== lastHist[0] || p[1] !== lastHist[1];
    })).slice(-240);
  });
  rebuildTrails();
}
pollReceiver();
pollAircraft();
setInterval(pollAircraft, 5000);
setInterval(pollReceiver, 30000);
setInterval(updateSourceLine, 1000);

/* ---------- search ---------- */
var searchInput = $('search'), searchResults = $('search_results');
function runSearch() {
  var list = Object.keys(state.aircraft).map(function (hex) {
    return state.aircraft[hex].ac;
  });
  var results = searchAircraft(list, searchInput.value, 8);
  searchResults.innerHTML = '';
  if (!results.length) { searchResults.hidden = true; return; }
  results.forEach(function (r) {
    var b = document.createElement('button');
    if (r.kind === 'airport') {
      b.innerHTML = '<span><b>' + esc(r.code) + '</b> \u00b7 ' +
        esc(r.name) + '</span><span class="hint">airport</span>';
      b.addEventListener('click', function () {
        centerOn(r.lon, r.lat, 11);
        searchResults.hidden = true;
      });
    } else {
      var entry = state.aircraft[r.ac.hex];
      b.innerHTML = '<span><b>' + esc(callsignOf(r.ac)) + '</b>' +
        (r.ac.t ? ' \u00b7 ' + esc(r.ac.t) : '') +
        (r.ac.r && r.ac.r !== callsignOf(r.ac)
          ? ' \u00b7 ' + esc(r.ac.r) : '') + '</span>' +
        '<span class="hint">' + esc(entry ? CAT_LABELS[entry.cat] : '') +
        ' \u00b7 ' + esc(altLabel(r.ac)) + '</span>';
      b.addEventListener('click', function () {
        selectAircraft(r.ac.hex, true);
        searchResults.hidden = true;
      });
    }
    searchResults.appendChild(b);
  });
  searchResults.hidden = false;
}
searchInput.addEventListener('input', runSearch);
searchInput.addEventListener('keydown', function (e) {
  if (e.key === 'Enter') {
    var first = searchResults.querySelector('button');
    if (first) first.click();
  } else if (e.key === 'Escape') {
    searchResults.hidden = true;
  }
});
document.addEventListener('click', function (e) {
  if (!searchResults.contains(e.target) && e.target !== searchInput) {
    searchResults.hidden = true;
  }
});

/* ---------- LiveATC + transcription highlight ---------- */
var PROXY_BASE = 'http://' + window.location.hostname + ':8081';
var HIGHLIGHT_MS = 18000;
var highlights = {};  // hex -> {feature, expires}
function highlightAircraft(hex) {
  var entry = state.aircraft[hex];
  if (!entry || typeof entry.ac.lon !== 'number') return false;
  if (highlights[hex]) {
    highlights[hex].expires = Date.now() + HIGHLIGHT_MS;
    return true;
  }
  var feature = new ol.Feature(new ol.geom.Point(
    ol.proj.fromLonLat([entry.ac.lon, entry.ac.lat])));
  highlightFeatures.push(feature);
  highlights[hex] = { feature: feature, expires: Date.now() + HIGHLIGHT_MS };
  tickHighlights();
  return true;
}
function tickHighlights() {
  var now = Date.now();
  var pulse = 19 + 6 * Math.sin(now / 280);
  Object.keys(highlights).forEach(function (hex) {
    var h = highlights[hex];
    var entry = state.aircraft[hex];
    if (now > h.expires || !entry) {
      highlightFeatures.remove(h.feature);
      delete highlights[hex];
      return;
    }
    h.feature.setGeometry(new ol.geom.Point(
      ol.proj.fromLonLat([entry.ac.lon, entry.ac.lat])));
    h.feature.setStyle(new ol.style.Style({
      image: new ol.style.Circle({
        radius: pulse,
        stroke: new ol.style.Stroke({ color: '#ff00ff', width: 4 }),
        fill: new ol.style.Fill({ color: 'rgba(255,0,255,0.12)' })
      })
    }));
  });
}
setInterval(tickHighlights, 250);

var atc = {
  session: 'modern-' + Math.random().toString(36).slice(2) +
           Date.now().toString(36),
  audio: new Audio(), playing: false, feedsLoaded: false,
  transcribe: false, poll: null, lastLineId: 0,
  autoTune: false, pendingAutoTune: null
};
try {
  atc.autoTune = localStorage.getItem('AutoTuneOnSelect') === '1';
} catch (e) { /* private mode */ }
atc.audio.preload = 'none';
var atcFeed = $('atc_feed'), atcPlay = $('atc_play'),
    atcStatus = $('atc_status'), atcFacility = $('atc_facility'),
    atcVolume = $('atc_volume'), atcToggle = $('atc_transcribe'),
    atcTrStatus = $('atc_tr_status'), transcriptEl = $('atc_transcript'),
    atcAutoTuneBtn = $('atc_autotune'),
    atcAutoTuneReason = $('atc_autotune_reason');
atcAutoTuneBtn.setAttribute('aria-pressed',
                            atc.autoTune ? 'true' : 'false');

function feedLabel() {
  var opt = atcFeed.options[atcFeed.selectedIndex];
  return opt ? opt.textContent.split(' \u2014 ')[0] : 'No feed selected';
}
fetch(PROXY_BASE + '/feeds.json')
  .then(function (r) { return r.json(); })
  .then(function (data) {
    var groups = {};
    data.feeds.forEach(function (f) {
      if (!groups[f.group]) {
        groups[f.group] = document.createElement('optgroup');
        groups[f.group].label = f.group;
        atcFeed.appendChild(groups[f.group]);
      }
      var opt = document.createElement('option');
      opt.value = f.mount;
      opt.textContent = f.name + ' \u2014 ' + f.freq;
      groups[f.group].appendChild(opt);
    });
    atc.feedsLoaded = data.feeds.length > 0;
    atcFacility.textContent = feedLabel();
    atcStatus.textContent = 'private listening only';
    if (atc.autoTune && atc.pendingAutoTune) {
      var pending = atc.pendingAutoTune;
      atc.pendingAutoTune = null;
      applyAutoTune(pending);
    } else if (atc.autoTune && state.selectedHex &&
               state.aircraft[state.selectedHex]) {
      applyAutoTune(state.aircraft[state.selectedHex].ac);
    }
  })
  .catch(function () {
    atcFacility.textContent = 'LiveATC proxy offline';
    atcStatus.textContent = 'proxy offline';
  });

/* ---------- auto-tune on select (shared autotune.js) ----------
   Infers the facility the selected aircraft is most likely on and
   retunes the player. Default off, persisted. Manual feed change
   wins until the next selection; no confident inference = no
   switch, with the reason shown. Never autoplays audio. */
function applyAutoTune(ac) {
  if (!atc.autoTune || !ac) return null;
  if (typeof AutoTune === 'undefined') return null;
  var r = AutoTune.infer(ac);
  var cs = callsignOf(ac);
  if (!r.mount) {
    atcAutoTuneReason.textContent =
      'No auto-tune for ' + cs + ': ' + r.reason + '.';
    return r;
  }
  if (!atc.feedsLoaded) {
    atc.pendingAutoTune = ac;
    atcAutoTuneReason.textContent =
      'Auto-tune queued for ' + cs + ' (feeds loading\u2026)';
    return r;
  }
  var exists = false;
  for (var i = 0; i < atcFeed.options.length; i++) {
    if (atcFeed.options[i].value === r.mount) exists = true;
  }
  if (!exists) {
    atcAutoTuneReason.textContent =
      'No auto-tune for ' + cs + ': feed ' + r.mount + ' not loaded.';
    return r;
  }
  var changed = atcFeed.value !== r.mount;
  atcFeed.value = r.mount;
  atcFacility.textContent = feedLabel();
  atcAutoTuneReason.textContent =
    'Auto-tuned: ' + r.facility + ' ' + r.freq + ' \u2014 ' +
    cs + ' ' + r.reason + '.' +
    (atc.playing ? '' : ' Press Play to listen.');
  if (changed && atc.playing) atcStart();  // retune; transcribe follows
  return r;
}
atcAutoTuneBtn.addEventListener('click', function () {
  atc.autoTune = !atc.autoTune;
  atcAutoTuneBtn.setAttribute('aria-pressed',
                              atc.autoTune ? 'true' : 'false');
  try {
    localStorage.setItem('AutoTuneOnSelect', atc.autoTune ? '1' : '0');
  } catch (e) { /* private mode */ }
  if (atc.autoTune) {
    var entry = state.aircraft[state.selectedHex];
    if (entry) applyAutoTune(entry.ac);
    else atcAutoTuneReason.textContent =
      'Auto-tune on \u2014 select an aircraft.';
  } else {
    atc.pendingAutoTune = null;
    atcAutoTuneReason.textContent = 'Auto-tune off.';
  }
});
function trPost(path, body) {
  return fetch(PROXY_BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }).then(function (r) { return r.json(); });
}
function addTranscriptLine(line) {
  var div = document.createElement('div');
  div.className = 'tx';
  var when = new Date(line.ts * 1000);
  var hh = ('0' + when.getHours()).slice(-2);
  var mm = ('0' + when.getMinutes()).slice(-2);
  var ss = ('0' + when.getSeconds()).slice(-2);
  var html = '<span class="time">' + hh + ':' + mm + ':' + ss + ' ' +
    esc(line.facility) + '</span><br>' + esc(line.text);
  if (line.matches && line.matches.length) {
    html += ' <span class="match">\u2192 ' +
      line.matches.map(function (m) { return esc(m.callsign); }).join(', ') +
      '</span>';
    div.classList.add('clickable');
    div.title = 'Click to select ' + line.matches[0].callsign;
    div.addEventListener('click', function () {
      selectAircraft(line.matches[0].hex, true);
      highlightAircraft(line.matches[0].hex);
    });
    line.matches.forEach(function (m) { highlightAircraft(m.hex); });
  }
  div.innerHTML = html;
  transcriptEl.appendChild(div);
  while (transcriptEl.children.length > 50) {
    transcriptEl.removeChild(transcriptEl.firstChild);
  }
  transcriptEl.scrollTop = transcriptEl.scrollHeight;
}
function pollTranscription() {
  fetch(PROXY_BASE + '/transcribe/status?session=' +
        encodeURIComponent(atc.session) + '&since=' + atc.lastLineId)
    .then(function (r) { return r.json(); })
    .then(function (data) {
      if (!atc.transcribe) return;
      if (data.status === 'off') { atcTrStatus.textContent = 'stopped'; return; }
      var label = { loading: 'loading model\u2026', listening: 'listening',
                    transcribing: 'transcribing\u2026', error: 'error'
                  }[data.status] || data.status;
      if (data.status !== 'error' && data.audio_age_s !== null &&
          data.audio_age_s > 10) {
        label = 'waiting for audio\u2026';
      }
      atcTrStatus.textContent = label +
        (data.error ? ' (' + data.error + ')' : '');
      (data.lines || []).forEach(function (line) {
        if (line.id > atc.lastLineId) {
          atc.lastLineId = line.id;
          addTranscriptLine(line);
        }
      });
    })
    .catch(function () {
      if (atc.transcribe) atcTrStatus.textContent = 'proxy offline';
    });
}
function startTranscription() {
  if (!atcFeed.value) { atcTrStatus.textContent = 'feeds not loaded yet'; return; }
  transcriptEl.hidden = false;
  atcTrStatus.textContent = 'starting\u2026';
  trPost('/transcribe/start', { mount: atcFeed.value, session: atc.session })
    .then(function (data) {
      if (!data.ok) {
        atcTrStatus.textContent = data.error === 'busy'
          ? 'busy: transcribing ' + (data.facility || '') + ' in another tab'
          : 'error: ' + (data.error || 'start failed');
        return;
      }
      if (!atc.poll) atc.poll = setInterval(pollTranscription, 2000);
      pollTranscription();
    })
    .catch(function () { atcTrStatus.textContent = 'proxy offline'; });
}
function stopTranscription(clearPane) {
  if (atc.poll) { clearInterval(atc.poll); atc.poll = null; }
  trPost('/transcribe/stop', { session: atc.session }).catch(function () {});
  atcTrStatus.textContent = '';
  if (clearPane) {
    transcriptEl.innerHTML = '';
    transcriptEl.hidden = true;
    atc.lastLineId = 0;
  }
}
atcToggle.addEventListener('click', function () {
  atc.transcribe = !atc.transcribe;
  atcToggle.setAttribute('aria-pressed', atc.transcribe ? 'true' : 'false');
  if (atc.transcribe) {
    if (atc.playing) startTranscription();
    else {
      transcriptEl.hidden = false;
      atcTrStatus.textContent = 'armed \u2014 press Play';
    }
  } else {
    stopTranscription(true);
  }
});
window.addEventListener('beforeunload', function () {
  if (atc.transcribe && navigator.sendBeacon) {
    navigator.sendBeacon(PROXY_BASE + '/transcribe/stop',
      new Blob([JSON.stringify({ session: atc.session })],
               { type: 'text/plain' }));
  }
});
function atcStart() {
  if (!atc.feedsLoaded || !atcFeed.value) {
    atcStatus.textContent = 'feeds not loaded yet';
    return;
  }
  atc.audio.src = PROXY_BASE + '/stream/' + atcFeed.value;
  atc.audio.volume = atcVolume.value / 100;
  atcStatus.textContent = 'connecting\u2026';
  atcFacility.textContent = feedLabel();
  atc.audio.play().then(function () {
    atc.playing = true;
    atcPlay.innerHTML = '&#10073;&#10073;';
    atcPlay.classList.add('playing');
    atcStatus.textContent = 'live \u00b7 private listening only';
    if (atc.transcribe) startTranscription();
  }).catch(function (e) {
    atcStatus.textContent = 'error: ' + e.message;
  });
}
function atcStop() {
  atc.audio.pause();
  atc.audio.removeAttribute('src');
  atc.audio.load();
  atc.playing = false;
  atcPlay.innerHTML = '&#9654;';
  atcPlay.classList.remove('playing');
  atcStatus.textContent = 'private listening only';
  if (atc.transcribe) {
    stopTranscription(false);
    atcTrStatus.textContent = 'armed \u2014 press Play';
  }
}
atcPlay.addEventListener('click', function () {
  if (atc.playing) atcStop(); else atcStart();
});
atcFeed.addEventListener('change', function () {
  atcFacility.textContent = feedLabel();
  if (atc.autoTune) {
    atcAutoTuneReason.textContent =
      'Manual selection \u2014 auto-tune resumes on next aircraft select.';
  }
  if (atc.playing) atcStart();  // retune + transcription follows
});
atcVolume.addEventListener('input', function () {
  atc.audio.volume = atcVolume.value / 100;
});
atc.audio.addEventListener('error', function () {
  if (atc.playing) atcStatus.textContent = 'stream error \u2014 try Play again';
});

/* ---------- self-test hook (?selftest=1) ----------
   Exercises selection + TWO successive magenta-ring highlights (the
   second event is the one that used to fail) and reports into the
   page so a headless screenshot/dump can assert it. */
var selfTestDone = false;
function maybeSelfTest() {
  if (selfTestDone) return;
  if (!/[?&]selftest=1/.test(window.location.search)) return;
  var hexes = Object.keys(state.aircraft);
  if (hexes.length < 2) return;
  if (!atc.feedsLoaded && (maybeSelfTest.tries = (maybeSelfTest.tries || 0) + 1) < 40) {
    setTimeout(maybeSelfTest, 100);
    return;
  }
  selfTestDone = true;
  var airliner = hexes.filter(function (h) {
    return state.aircraft[h].cat === 'airliner';
  }).sort(function (a, b) {
    var ea = state.aircraft[a].ac, eb = state.aircraft[b].ac;
    return haversineNm([REF.lon, REF.lat], [ea.lon, ea.lat]) -
           haversineNm([REF.lon, REF.lat], [eb.lon, eb.lat]);
  })[0] || hexes[0];
  selectAircraft(airliner, true);
  // Auto-tune: two successive selections — MYF pattern switches the
  // feed, high enroute does not (reason shown, feed unchanged).
  atc.autoTune = true;
  var at1 = applyAutoTune({ lat: 32.83, lon: -117.15, altitude: 1400,
    speed: 90, vert_rate: 0, flight: 'N738QA', t: 'C172' });
  var feedAfterAt1 = atcFeed.value;
  var at2 = applyAutoTune({ lat: 33.5, lon: -116.5, altitude: 35000,
    speed: 450, vert_rate: 0, flight: 'TEST350', category: 'A5' });
  var feedAfterAt2 = atcFeed.value;
  var atReason = atcAutoTuneReason.textContent;
  var first = highlightAircraft(hexes[0]);
  var second = highlightAircraft(hexes[1]);
  var ringCount = highlightFeatures.getLength();
  var el = $('selftest');
  el.hidden = false;
  el.textContent = 'SELFTEST aircraft=' + hexes.length +
    ' selected=' + callsignOf(state.aircraft[airliner].ac) +
    ' ring1=' + first + ' ring2=' + second +
    ' rings_on_map=' + ringCount +
    ' layer=' + state.layer +
    ' feeds_loaded=' + atc.feedsLoaded +
    ' autotune1=' + (at1 && at1.mount) + '/' + feedAfterAt1 +
    ' autotune2=' + (at2 && at2.mount) + '/' + feedAfterAt2 +
    ' autotune_reason=' + atReason;
  document.title = 'SELFTEST rings=' + ringCount;
}
(function () {
  var q = window.location.search;
  var lm = /[?&]layer=(streets|sectional|tac|dark)/.exec(q);
  if (lm) applyLayer(lm[1]);
  var zm = /[?&]zoom=(\d+(?:\.\d+)?)/.exec(q);
  if (zm) map.getView().setZoom(Number(zm[1]));
})();
window.__modernTest = {
  state: state, selectAircraft: selectAircraft, atc: atc,
  applyAutoTune: applyAutoTune,
  highlightAircraft: highlightAircraft, applyLayer: applyLayer,
  searchAircraft: searchAircraft, filterMatch: filterMatch,
  highlightCount: function () { return highlightFeatures.getLength(); },
  layerZ: function () {
    return { chart: chartLayers.tac.getZIndex(),
             aircraft: aircraftLayer.getZIndex(),
             highlight: highlightLayer.getZIndex() };
  }
};
})();
