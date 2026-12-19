#!/usr/bin/env python3
"""LiveATC audio proxy for the dump1090 map.

Phase 1 (Dec 18 2026): one upstream connection per feed, fanned out
to browser listeners on localhost + Tailscale only. Personal
listening only; no recording, no rebroadcasting beyond Stan's own
devices.

Phase 2 (Dec 19 2026): optional transcription of the feed being
listened to (sidebar toggle, default off). on_audio_chunk() taps the
single upstream connection -- no second LiveATC connection -- and
hands chunks to transcribe.TranscriptionManager. See transcribe.py
for the pipeline and privacy properties (ephemeral audio, in-memory
transcript, cleared on toggle off).
"""
import json
import os
import queue
import sys
import threading
import time
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from transcribe import TranscriptionManager  # noqa: E402

PORT = 8081
BINDS = ["127.0.0.1", "100.86.171.7"]  # localhost + Tailscale only
UPSTREAM = "https://d.liveatc.net/{mount}"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0",
    "Referer": "https://www.liveatc.net/",
    "Accept": "audio/mpeg,*/*",
}

FEEDS = [
    # group, name, frequency, mount
    ("Local Towers", "KSAN Tower", "118.300", "ksan1_twr"),
    ("Local Towers", "KSAN Ramp/Del/Gnd/Twr", "combined", "ksan1_all"),
    ("Local Towers", "KMYF Tower (Both)", "119.200+125.700", "ksan_kmyf_twr_both"),
    ("Local Towers", "KMYF Tower Primary", "119.200", "ksan_kmyf_twr"),
    ("Local Towers", "KMYF Tower Secondary", "125.700", "ksan_kmyf_twr2"),
    ("Local Towers", "KCRQ Tower", "118.600", "kcrq1"),
    ("Local Towers", "KSEE Tower Primary", "120.700", "ksee_twr_120700"),
    ("Local Towers", "KSEE Tower Secondary", "123.800", "ksee_twr_123800"),
    ("Local Towers", "KSNA Tower 02L/20R", "126.800", "ksna2_twr"),
    ("Local Towers", "KSNA Tower 02R/20L", "119.900", "ksna1_twr_119900"),
    ("Local Towers", "KSNA Ground/Tower", "combined", "ksna4"),
    ("SoCal Approach", "SoCal Dep South Bay", "125.150", "ksan_dep_125150"),
    ("SoCal Approach", "SoCal App/Dep Del Mar", "127.300", "ksan_app_delmar"),
    ("SoCal Approach", "SoCal App/Dep East", "124.350", "ksan_app_east"),
    ("SoCal Approach", "SoCal App/Dep NW", "125.300", "ksan_app_nw"),
    ("SoCal Approach", "SoCal App/Dep West", "119.600", "ksan_app_west"),
]
MOUNTS = {f[3] for f in FEEDS}


def log(msg):
    print(f"{time.strftime('%H:%M:%S')} {msg}", flush=True)


TRANSCRIBER = TranscriptionManager({f[3]: f[1] for f in FEEDS})


def on_audio_chunk(mount, chunk, ts):
    """PHASE 2 TAP: every upstream MP3 chunk passes through here, in
    sync with what listeners hear. Non-blocking hand-off only."""
    TRANSCRIBER.on_chunk(mount, chunk)


class Hub:
    """One upstream connection, many listeners."""

    def __init__(self, mount):
        self.mount = mount
        self.listeners = set()
        self.lock = threading.Lock()
        self.thread = None
        self.bytes_total = 0
        self.connected = False

    def add(self):
        q = queue.Queue(maxsize=64)  # ~64 chunks; slow listeners drop oldest
        with self.lock:
            self.listeners.add(q)
            if self.thread is None or not self.thread.is_alive():
                self.thread = threading.Thread(target=self._run, daemon=True)
                self.thread.start()
        return q

    def remove(self, q):
        with self.lock:
            self.listeners.discard(q)

    def listener_count(self):
        with self.lock:
            return len(self.listeners)

    def _broadcast(self, chunk):
        with self.lock:
            targets = list(self.listeners)
        for q in targets:
            try:
                q.put_nowait(chunk)
            except queue.Full:
                try:
                    q.get_nowait()  # drop oldest, keep listener near-live
                    q.put_nowait(chunk)
                except queue.Empty:
                    pass

    def _run(self):
        backoff = 2
        while self.listener_count() > 0:
            try:
                req = urllib.request.Request(
                    UPSTREAM.format(mount=self.mount), headers=HEADERS)
                with urllib.request.urlopen(req, timeout=15) as resp:
                    self.connected = True
                    backoff = 2
                    log(f"{self.mount}: upstream connected")
                    while self.listener_count() > 0:
                        chunk = resp.read1(4096)  # flush promptly, dont wait to fill
                        if not chunk:
                            break
                        self.bytes_total += len(chunk)
                        on_audio_chunk(self.mount, chunk, time.time())
                        self._broadcast(chunk)
            except Exception as e:
                log(f"{self.mount}: upstream error {type(e).__name__}: {e}")
            finally:
                self.connected = False
            if self.listener_count() > 0:
                log(f"{self.mount}: reconnecting in {backoff}s")
                time.sleep(backoff)
                backoff = min(backoff * 2, 60)
        log(f"{self.mount}: no listeners, upstream closed")


HUBS = {m: Hub(m) for m in MOUNTS}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def _send(self, code, body, ctype="application/json"):
        data = body if isinstance(body, bytes) else body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        # Panel is served from :8080, proxy is :8081 -> cross-origin fetch.
        # Binds are localhost+Tailscale only, so * is safe here.
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self._send(204, b"")

    def _read_json(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(length) if length else b"{}"
            return json.loads(raw or b"{}")
        except Exception:
            return {}

    def do_POST(self):
        path = self.path.split("?")[0]
        body = self._read_json()
        if path == "/transcribe/start":
            code, resp = TRANSCRIBER.start(body.get("mount"),
                                           body.get("session"))
            self._send(code, json.dumps(resp))
        elif path == "/transcribe/stop":
            code, resp = TRANSCRIBER.stop(body.get("session"))
            self._send(code, json.dumps(resp))
        else:
            self._send(404, json.dumps({"error": "not found"}))

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/transcribe/status":
            qs = urllib.parse.parse_qs(
                urllib.parse.urlparse(self.path).query)
            session = (qs.get("session") or [None])[0]
            try:
                since = int((qs.get("since") or ["0"])[0])
            except ValueError:
                since = 0
            code, resp = TRANSCRIBER.get_status(session, since)
            self._send(code, json.dumps(resp))
        elif path == "/feeds.json":
            feeds = [{"group": g, "name": n, "freq": f, "mount": m}
                     for g, n, f, m in FEEDS]
            self._send(200, json.dumps({"feeds": feeds}))
        elif path == "/health":
            status = {m: {"listeners": h.listener_count(),
                          "connected": h.connected,
                          "bytes": h.bytes_total}
                      for m, h in HUBS.items() if h.listener_count()}
            _, tr = TRANSCRIBER.get_status(None, 10 ** 9)
            self._send(200, json.dumps(
                {"ok": True, "active": status,
                 "transcription": {k: tr[k] for k in
                                   ("status", "mount", "facility",
                                    "audio_age_s", "segments_done",
                                    "dropped_segments")}}))
        elif path.startswith("/stream/"):
            mount = path[len("/stream/"):]
            if mount not in MOUNTS:
                self._send(404, json.dumps({"error": "unknown mount"}))
                return
            self._stream(mount)
        else:
            self._send(404, json.dumps({"error": "not found"}))

    def _stream(self, mount):
        hub = HUBS[mount]
        q = hub.add()
        log(f"{mount}: listener attached ({hub.listener_count()} total)")
        try:
            self.send_response(200)
            self.send_header("Content-Type", "audio/mpeg")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods",
                             "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Connection", "close")
            self.end_headers()
            while True:
                try:
                    chunk = q.get(timeout=30)
                except queue.Empty:
                    if not hub.connected and hub.listener_count() <= 1:
                        break
                    continue
                self.wfile.write(chunk)
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            hub.remove(q)
            log(f"{mount}: listener detached ({hub.listener_count()} left)")


def main():
    servers = []
    for bind in BINDS:
        try:
            srv = ThreadingHTTPServer((bind, PORT), Handler)
        except OSError as e:
            log(f"cannot bind {bind}:{PORT}: {e}")
            continue
        servers.append(srv)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        log(f"listening on http://{bind}:{PORT}/")
    if not servers:
        raise SystemExit("no bind succeeded")
    threading.Event().wait()


if __name__ == "__main__":
    main()
