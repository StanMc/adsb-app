/* LiveATC panel for dump1090 map.
   Phase 1 (Dec 18 2026): audio from the local proxy on port 8081
   (same host as the map), one upstream LiveATC connection per feed.
   Phase 2 (Dec 19 2026): "Transcribe & highlight" toggle (default
   off). When on, the proxy transcribes the SAME feed being listened
   to; transcript lines appear below and matched aircraft get a
   magenta ring on the map for ~18 s. Clicking a matched line
   selects that aircraft. Stopping playback or toggling off stops
   transcription on the Air. */
(function () {
  var PROXY_PORT = 8081;
  var base = 'http://' + window.location.hostname + ':' + PROXY_PORT;
  var session = 'ui-' + Math.random().toString(36).slice(2) +
                Date.now().toString(36);
  var HIGHLIGHT_MS = 18000;

  var panel = document.createElement('div');
  panel.id = 'liveatc_panel';
  panel.style.cssText = 'background:#1a1a2e;color:#eee;padding:8px;' +
    'border-bottom:2px solid #444;font-family:sans-serif;font-size:13px;';
  panel.innerHTML =
    '<div style="font-weight:bold;margin-bottom:6px;">📻 LiveATC</div>' +
    '<select id="liveatc_feed" style="width:100%;margin-bottom:6px;"></select>' +
    '<button id="liveatc_play" style="width:70px;">▶ Play</button> ' +
    '<input id="liveatc_vol" type="range" min="0" max="100" value="80" ' +
    'style="width:110px;vertical-align:middle;" title="Volume"> ' +
    '<span id="liveatc_status" style="color:#9cf;"></span>' +
    '<div style="margin-top:6px;">' +
    '<label style="cursor:pointer;">' +
    '<input type="checkbox" id="liveatc_transcribe"> ' +
    'Transcribe &amp; highlight</label> ' +
    '<span id="liveatc_tr_status" style="color:#9cf;"></span></div>' +
    '<div style="margin-top:4px;">' +
    '<label style="cursor:pointer;" ' +
    'title="When you select an aircraft, switch LiveATC to the ' +
    'frequency it is most likely on (inferred from position, ' +
    'altitude and flight phase)">' +
    '<input type="checkbox" id="liveatc_autotune"> ' +
    'Auto-tune on select</label></div>' +
    '<div id="liveatc_autotune_reason" ' +
    'style="color:#9cf;font-size:12px;margin-top:2px;"></div>' +
    '<div id="liveatc_transcript" style="display:none;margin-top:6px;' +
    'max-height:180px;overflow-y:auto;background:#111122;' +
    'border:1px solid #444;padding:4px 6px;font-size:12px;' +
    'line-height:1.45;"></div>';
  var sidebar = document.getElementById('sidebar_canvas');
  if (sidebar) { sidebar.insertBefore(panel, sidebar.firstChild); }
  else { document.body.appendChild(panel); }

  var select = document.getElementById('liveatc_feed');
  var button = document.getElementById('liveatc_play');
  var volume = document.getElementById('liveatc_vol');
  var status = document.getElementById('liveatc_status');
  var toggle = document.getElementById('liveatc_transcribe');
  var trStatus = document.getElementById('liveatc_tr_status');
  var transcript = document.getElementById('liveatc_transcript');
  var autotuneToggle = document.getElementById('liveatc_autotune');
  var autotuneReason =
    document.getElementById('liveatc_autotune_reason');
  var feedsLoaded = false;
  var pendingAutoTune = null;
  try {
    autotuneToggle.checked =
      localStorage.getItem('AutoTuneOnSelect') === '1';
  } catch (e) { /* private mode */ }
  var audio = new Audio();
  audio.preload = 'none';
  var playing = false;
  var trPoll = null;
  var lastLineId = 0;

  fetch(base + '/feeds.json').then(function (r) { return r.json(); })
    .then(function (data) {
      var groups = {};
      data.feeds.forEach(function (f) {
        if (!groups[f.group]) {
          groups[f.group] = document.createElement('optgroup');
          groups[f.group].label = f.group;
          select.appendChild(groups[f.group]);
        }
        var opt = document.createElement('option');
        opt.value = f.mount;
        opt.textContent = f.name + ' — ' + f.freq;
        groups[f.group].appendChild(opt);
      });
      feedsLoaded = data.feeds.length > 0;
      if (autotuneToggle.checked && pendingAutoTune) {
        var pending = pendingAutoTune;
        pendingAutoTune = null;
        applyAutoTune(pending);
      } else if (autotuneToggle.checked &&
                 typeof SelectedPlane !== 'undefined' && SelectedPlane) {
        window.LiveATCAutoTuneSelect(SelectedPlane);
      }
    })
    .catch(function () { status.textContent = 'proxy offline'; });

  /* ---------- map highlight ring (magenta, distinct from the
     category colors and from selection brightening) ---------- */
  var highlightFeatures = null;
  var highlights = {};  // hex -> {feature, expires}
  function ensureHighlightLayer() {
    if (highlightFeatures) { return true; }
    if (typeof OLMap === 'undefined' || !OLMap ||
        typeof ol === 'undefined') { return false; }
    highlightFeatures = new ol.Collection();
    OLMap.addLayer(new ol.layer.Vector({
      name: 'atc_highlight',
      zIndex: 1000,
      source: new ol.source.Vector({ features: highlightFeatures })
    }));
    setInterval(tickHighlights, 250);
    return true;
  }
  function tickHighlights() {
    var now = Date.now();
    var pulse = 19 + 6 * Math.sin(now / 280);
    Object.keys(highlights).forEach(function (hex) {
      var h = highlights[hex];
      var plane = (typeof Planes !== 'undefined') ? Planes[hex] : null;
      if (now > h.expires || !plane || !plane.position) {
        highlightFeatures.remove(h.feature);
        delete highlights[hex];
        return;
      }
      h.feature.setGeometry(
        new ol.geom.Point(ol.proj.fromLonLat(plane.position)));
      h.feature.setStyle(new ol.style.Style({
        image: new ol.style.Circle({
          radius: pulse,
          stroke: new ol.style.Stroke({ color: '#ff00ff', width: 4 }),
          fill: new ol.style.Fill({ color: 'rgba(255,0,255,0.12)' })
        })
      }));
    });
  }
  function highlightAircraft(hex) {
    if (!ensureHighlightLayer()) { return; }
    if (highlights[hex]) {
      highlights[hex].expires = Date.now() + HIGHLIGHT_MS;
      return;
    }
    var plane = (typeof Planes !== 'undefined') ? Planes[hex] : null;
    if (!plane || !plane.position) { return; }
    var feature = new ol.Feature(
      new ol.geom.Point(ol.proj.fromLonLat(plane.position)));
    highlightFeatures.push(feature);
    highlights[hex] = { feature: feature,
                        expires: Date.now() + HIGHLIGHT_MS };
    tickHighlights();
  }

  /* ---------- transcript pane ---------- */
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;',
               '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function addLine(line) {
    var div = document.createElement('div');
    var when = new Date(line.ts * 1000);
    var hh = ('0' + when.getHours()).slice(-2);
    var mm = ('0' + when.getMinutes()).slice(-2);
    var ss = ('0' + when.getSeconds()).slice(-2);
    var html = '<span style="color:#88a;">' + hh + ':' + mm + ':' + ss +
               ' ' + esc(line.facility) + '</span> ' + esc(line.text);
    if (line.matches && line.matches.length) {
      html += ' <b style="color:#ff6bff;">→ ' +
        line.matches.map(function (m) { return esc(m.callsign); })
                    .join(', ') + '</b>';
      div.style.cursor = 'pointer';
      div.title = 'Click to select ' + line.matches[0].callsign;
      div.addEventListener('click', function () {
        var hex = line.matches[0].hex;
        if (typeof Planes !== 'undefined' && Planes[hex] &&
            typeof selectPlaneByHex === 'function') {
          selectPlaneByHex(hex, false);
          highlightAircraft(hex);
        }
      });
      line.matches.forEach(function (m) { highlightAircraft(m.hex); });
    }
    div.innerHTML = html;
    transcript.appendChild(div);
    while (transcript.children.length > 50) {
      transcript.removeChild(transcript.firstChild);
    }
    transcript.scrollTop = transcript.scrollHeight;
  }

  /* ---------- transcription control ---------- */
  function trPost(path, body) {
    return fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) { return r.json(); });
  }
  function pollTranscription() {
    fetch(base + '/transcribe/status?session=' +
          encodeURIComponent(session) + '&since=' + lastLineId)
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!toggle.checked) { return; }
        if (data.status === 'off') {
          trStatus.textContent = 'stopped';
          return;
        }
        var label = { loading: 'loading model…',
                      listening: 'listening',
                      transcribing: 'transcribing…',
                      error: 'error' }[data.status] || data.status;
        if (data.status !== 'error' && data.audio_age_s !== null &&
            data.audio_age_s > 10) {
          label = 'waiting for audio…';
        }
        trStatus.textContent = label +
          (data.error ? ' (' + data.error + ')' : '');
        (data.lines || []).forEach(function (line) {
          if (line.id > lastLineId) {
            lastLineId = line.id;
            addLine(line);
          }
        });
      })
      .catch(function () {
        if (toggle.checked) { trStatus.textContent = 'proxy offline'; }
      });
  }
  function startTranscription() {
    if (!select.value) {
      trStatus.textContent = 'feeds not loaded yet';
      return;
    }
    transcript.style.display = 'block';
    trStatus.textContent = 'starting…';
    trPost('/transcribe/start',
           { mount: select.value, session: session })
      .then(function (data) {
        if (!data.ok) {
          trStatus.textContent = data.error === 'busy'
            ? 'busy: transcribing ' + (data.facility || '') +
              ' in another tab'
            : 'error: ' + (data.error || 'start failed');
          return;
        }
        if (!trPoll) { trPoll = setInterval(pollTranscription, 2000); }
        pollTranscription();
      })
      .catch(function () { trStatus.textContent = 'proxy offline'; });
  }
  function stopTranscription(clearPane) {
    if (trPoll) { clearInterval(trPoll); trPoll = null; }
    trPost('/transcribe/stop', { session: session }).catch(function () {});
    trStatus.textContent = '';
    if (clearPane) {
      transcript.innerHTML = '';
      transcript.style.display = 'none';
      lastLineId = 0;
    }
  }
  toggle.addEventListener('change', function () {
    if (toggle.checked) {
      if (playing) { startTranscription(); }
      else {
        // Armed: transcription starts with playback, so it always
        // transcribes the feed actually being listened to.
        transcript.style.display = 'block';
        trStatus.textContent = 'armed — press Play';
      }
    } else {
      stopTranscription(true);
    }
  });
  window.addEventListener('beforeunload', function () {
    if (toggle.checked && navigator.sendBeacon) {
      navigator.sendBeacon(base + '/transcribe/stop',
        new Blob([JSON.stringify({ session: session })],
                 { type: 'text/plain' }));
    }
  });

  /* ---------- auto-tune on select (shared autotune.js) ----------
     Same inference + toggle persistence as the modern UI.
     script.js selectPlaneByHex() calls LiveATCAutoTuneSelect.
     Manual feed change wins until the next selection; no
     confident inference = no switch, reason shown. No autoplay. */
  function applyAutoTune(ac) {
    if (!autotuneToggle.checked || !ac ||
        typeof AutoTune === 'undefined') { return null; }
    var r = AutoTune.infer(ac);
    var cs = (ac.flight || '').trim() || ac.hex || 'aircraft';
    if (!r.mount) {
      autotuneReason.textContent =
        'No auto-tune for ' + cs + ': ' + r.reason + '.';
      return r;
    }
    if (!feedsLoaded) {
      pendingAutoTune = ac;
      autotuneReason.textContent =
        'Auto-tune queued for ' + cs + ' (feeds loading\u2026)';
      return r;
    }
    var exists = false;
    for (var i = 0; i < select.options.length; i++) {
      if (select.options[i].value === r.mount) { exists = true; }
    }
    if (!exists) {
      autotuneReason.textContent =
        'No auto-tune for ' + cs + ': feed ' + r.mount + ' not loaded.';
      return r;
    }
    var changed = select.value !== r.mount;
    select.value = r.mount;
    autotuneReason.textContent =
      'Auto-tuned: ' + r.facility + ' ' + r.freq + ' \u2014 ' +
      cs + ' ' + r.reason + '.' +
      (playing ? '' : ' Press Play to listen.');
    if (changed && playing) { start(); }  // transcribe follows
    return r;
  }
  window.LiveATCAutoTuneSelect = function (hex) {
    if (!autotuneToggle.checked) { return; }
    var plane = (typeof Planes !== 'undefined') ? Planes[hex] : null;
    if (!plane || !plane.position) { return; }
    applyAutoTune({
      hex: hex, flight: plane.flight,
      lat: plane.position[1], lon: plane.position[0],
      altitude: plane.altitude, speed: plane.speed,
      track: plane.track, vert_rate: plane.vert_rate,
      category: plane.category, t: plane.icaotype
    });
  };
  autotuneToggle.addEventListener('change', function () {
    try {
      localStorage.setItem('AutoTuneOnSelect',
                           autotuneToggle.checked ? '1' : '0');
    } catch (e) { /* private mode */ }
    if (autotuneToggle.checked) {
      if (typeof SelectedPlane !== 'undefined' && SelectedPlane) {
        window.LiveATCAutoTuneSelect(SelectedPlane);
      } else {
        autotuneReason.textContent =
          'Auto-tune on \u2014 select an aircraft.';
      }
    } else {
      pendingAutoTune = null;
      autotuneReason.textContent = 'Auto-tune off.';
    }
  });

  /* ---------- playback ---------- */
  function start() {
    if (!select.value) { status.textContent = "feeds not loaded yet"; return; }
    audio.src = base + '/stream/' + select.value;
    audio.volume = volume.value / 100;
    status.textContent = 'connecting…';
    audio.play().then(function () {
      playing = true;
      button.textContent = '⏸ Pause';
      status.textContent = 'live';
      if (toggle.checked) { startTranscription(); }
    }).catch(function (e) {
      status.textContent = 'error: ' + e.message;
    });
  }
  function stop() {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    playing = false;
    button.textContent = '▶ Play';
    status.textContent = '';
    if (toggle.checked) {
      // Playback stopped -> transcription stops too (frees the CPU);
      // toggle stays armed for the next Play.
      stopTranscription(false);
      trStatus.textContent = 'armed — press Play';
    }
  }
  button.addEventListener('click', function () { playing ? stop() : start(); });
  select.addEventListener('change', function () {
    if (autotuneToggle.checked) {
      autotuneReason.textContent =
        'Manual selection \u2014 auto-tune resumes on next ' +
        'aircraft select.';
    }
    if (playing) { start(); }  // start() retunes + switches transcription
  });
  volume.addEventListener('input', function () { audio.volume = volume.value / 100; });
  audio.addEventListener('error', function () {
    if (playing) { status.textContent = 'stream error — try Play again'; }
  });
})();
