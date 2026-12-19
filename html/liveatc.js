/* LiveATC panel for dump1090 map (Phase 1, Dec 18 2026).
   Audio comes from the local proxy on port 8081 (same host as the map),
   which holds one upstream LiveATC connection per feed. */
(function () {
  var PROXY_PORT = 8081;
  var base = 'http://' + window.location.hostname + ':' + PROXY_PORT;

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
    '<span id="liveatc_status" style="color:#9cf;"></span>';
  var sidebar = document.getElementById('sidebar_canvas');
  if (sidebar) { sidebar.insertBefore(panel, sidebar.firstChild); }
  else { document.body.appendChild(panel); }

  var select = document.getElementById('liveatc_feed');
  var button = document.getElementById('liveatc_play');
  var volume = document.getElementById('liveatc_vol');
  var status = document.getElementById('liveatc_status');
  var audio = new Audio();
  audio.preload = 'none';
  var playing = false;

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
    })
    .catch(function () { status.textContent = 'proxy offline'; });

  function start() {
    if (!select.value) { status.textContent = "feeds not loaded yet"; return; }
    audio.src = base + '/stream/' + select.value;
    audio.volume = volume.value / 100;
    status.textContent = 'connecting…';
    audio.play().then(function () {
      playing = true;
      button.textContent = '⏸ Pause';
      status.textContent = 'live';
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
  }
  button.addEventListener('click', function () { playing ? stop() : start(); });
  select.addEventListener('change', function () { if (playing) { start(); } });
  volume.addEventListener('input', function () { audio.volume = volume.value / 100; });
  audio.addEventListener('error', function () {
    if (playing) { status.textContent = 'stream error — try Play again'; }
  });
})();
