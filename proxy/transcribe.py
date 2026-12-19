#!/usr/bin/env python3
"""LiveATC Phase 2 transcription (Dec 19 2026).

Transcribes ONLY the feed Stan is currently listening to, only while
the sidebar toggle is on. Audio arrives via the proxy tap
(on_audio_chunk in liveatc-proxy.py) -- no second upstream LiveATC
connection is opened. Pipeline, per the Dec 18 spike recipe:

  MP3 tap -> ffmpeg decode to 16 kHz PCM -> energy VAD segmentation
  -> ffmpeg loudnorm + 300-3400 Hz bandpass -> whisper.cpp base.en
  (whisper-server, model kept loaded) with an ATC prompt
  -> conservative callsign matching against aircraft.json.

Privacy: audio segments live in a private temp dir only long enough
to transcribe and are deleted immediately; the transcript is kept in
memory only (last 50 lines), cleared when the toggle goes off.
Nothing is recorded or redistributed. Personal use, localhost +
Tailscale only (the proxy binds nothing else; whisper-server binds
127.0.0.1 only and runs only while the toggle is on).

Whisper install (not in git, ~150 MB): ~/.local/share/adsb-whisper/
  bin/whisper-cli, bin/whisper-server (+ libwhisper/libggml .so files)
  models/ggml-base.en.bin
See README.md for rebuild/download steps.
"""
import collections
import json
import math
import os
import queue
import re
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import uuid
import wave

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from callsign_match import match_callsigns  # noqa: E402

WHISPER_HOME = os.environ.get(
    "ADSB_WHISPER_HOME",
    os.path.expanduser("~/.local/share/adsb-whisper"))
WHISPER_SERVER = os.path.join(WHISPER_HOME, "bin", "whisper-server")
WHISPER_CLI = os.path.join(WHISPER_HOME, "bin", "whisper-cli")
WHISPER_MODEL = os.path.join(WHISPER_HOME, "models", "ggml-base.en.bin")
WHISPER_PORT = 8181
# The spike-built binaries carry a RUNPATH pointing at the spike build
# dir in /tmp, which the service's PrivateTmp hides. Point the loader
# at the durable install instead.
WHISPER_ENV = dict(os.environ,
                   LD_LIBRARY_PATH=os.path.join(WHISPER_HOME, "bin"))
AIRCRAFT_JSON = "/run/dump1090-mutability/aircraft.json"

PROMPT = ("Air traffic control radio. American, Southwest, Alaska, Delta, "
          "United, Horizon, SkyWest, Frontier, Spirit. Runway two seven, "
          "cleared for takeoff, cleared to land, contact tower, contact "
          "ground, wind calm, altimeter, November, Cessna, Piper.")

SAMPLE_RATE = 16000
FRAME_SAMPLES = 480            # 30 ms
FRAME_BYTES = FRAME_SAMPLES * 2
PREROLL_FRAMES = 10            # 0.3 s kept before speech onset
SILENCE_FRAMES = 23            # ~0.7 s silence ends a transmission
MIN_SPEECH_FRAMES = 20         # ignore blips < 0.6 s
MAX_SEGMENT_FRAMES = 1000      # force-cut at 30 s
LEASE_SECONDS = 30             # UI polls every 2 s; tab close -> stop
MAX_LINES = 50
STALE_SEGMENT_S = 25           # drop segments older than this


def log(msg):
    print(f"{time.strftime('%H:%M:%S')} transcribe: {msg}", flush=True)


def _rms_db(frame):
    n = len(frame) // 2
    if not n:
        return -90.0
    samples = struct.unpack(f"<{n}h", frame[:n * 2])
    mean_sq = sum(s * s for s in samples) / n
    if mean_sq <= 0:
        return -90.0
    return 10 * math.log10(mean_sq / (32768.0 ** 2))


def load_aircraft():
    try:
        with open(AIRCRAFT_JSON) as f:
            return json.load(f).get("aircraft", [])
    except Exception:
        try:
            with urllib.request.urlopen(
                    "http://127.0.0.1:8080/dump1090/data/aircraft.json",
                    timeout=3) as resp:
                return json.load(resp).get("aircraft", [])
        except Exception:
            return []


class TranscriptionManager:
    """One transcription session at a time, tied to a UI session id
    and a heartbeat lease so closing the tab stops Whisper."""

    def __init__(self, feed_names):
        self.feed_names = feed_names  # mount -> display name
        self.lock = threading.Lock()
        self.active = False
        self.mount = None
        self.session = None
        self.lease_expiry = 0
        self.generation = 0       # invalidates threads on switch/stop
        self.status = "off"       # off|loading|listening|transcribing|error
        self.error = None
        self.lines = collections.deque(maxlen=MAX_LINES)
        self.next_id = 1
        self.mp3_queue = queue.Queue(maxsize=512)
        self.segment_queue = queue.Queue(maxsize=2)
        self.decoder = None       # ffmpeg MP3 -> PCM
        self.whisper = None       # whisper-server subprocess
        self.whisper_ready = threading.Event()
        self.last_chunk_ts = 0
        self.last_rms_db = None
        self.noise_floor_db = -60.0
        self.dropped_segments = 0
        self.segments_done = 0
        self.worker_alive = False
        threading.Thread(target=self._watchdog, daemon=True).start()

    # ---------- public API (called from proxy HTTP handlers) ----------

    def start(self, mount, session):
        if mount not in self.feed_names:
            return 400, {"ok": False, "error": "unknown mount"}
        if not session:
            return 400, {"ok": False, "error": "missing session"}
        if not (os.path.exists(WHISPER_SERVER)
                and os.path.exists(WHISPER_MODEL)):
            return 500, {"ok": False,
                         "error": f"whisper not installed at {WHISPER_HOME}"}
        with self.lock:
            now = time.time()
            if self.active and self.session != session \
                    and now < self.lease_expiry:
                return 409, {"ok": False, "error": "busy",
                             "mount": self.mount,
                             "facility": self.feed_names.get(self.mount)}
            same = self.active and self.session == session
            if same and self.mount == mount:
                self.lease_expiry = now + LEASE_SECONDS
                return 200, self._status_locked(session, 0)
            # New session, or same session switching facility.
            self._stop_decoder_locked()
            self.generation += 1
            gen = self.generation
            self.active = True
            self.mount = mount
            self.session = session
            self.lease_expiry = now + LEASE_SECONDS
            self.error = None
            self.last_chunk_ts = 0
            self.noise_floor_db = -60.0
            if not same:
                self.lines.clear()
            self.status = "loading" if not self.whisper_ready.is_set() \
                else "listening"
            self._drain_queues_locked()
            self._start_decoder_locked(gen)
            if self.whisper is None:
                threading.Thread(target=self._start_whisper,
                                 args=(gen,), daemon=True).start()
            if not self.worker_alive:
                self.worker_alive = True
                threading.Thread(target=self._worker, daemon=True).start()
            log(f"started for {mount} ({self.feed_names[mount]})")
            return 200, self._status_locked(session, 0)

    def stop(self, session, reason="toggle off"):
        with self.lock:
            if not self.active:
                return 200, {"ok": True, "status": "off"}
            if session and session != self.session:
                return 409, {"ok": False, "error": "not session owner"}
            self._stop_locked(reason)
            return 200, {"ok": True, "status": "off"}

    def get_status(self, session, since_id):
        with self.lock:
            if self.active and session and session == self.session:
                self.lease_expiry = time.time() + LEASE_SECONDS
            return 200, self._status_locked(session, since_id)

    def on_chunk(self, mount, chunk):
        """Proxy tap. Must not block."""
        if not self.active or mount != self.mount:
            return
        self.last_chunk_ts = time.time()
        try:
            self.mp3_queue.put_nowait(chunk)
        except queue.Full:
            pass  # decoder behind; ffmpeg resyncs on next MP3 frame

    # ---------- internals ----------

    def _status_locked(self, session, since_id):
        lines = [ln for ln in self.lines if ln["id"] > since_id] \
            if self.active else []
        return {
            "ok": True,
            "status": self.status if self.active else "off",
            "mount": self.mount if self.active else None,
            "facility": self.feed_names.get(self.mount)
                        if self.active else None,
            "owner": bool(self.active and session == self.session),
            "error": self.error,
            "audio_age_s": round(time.time() - self.last_chunk_ts, 1)
                           if self.active and self.last_chunk_ts else None,
            "lines": lines,
            "last_id": self.next_id - 1,
            "dropped_segments": self.dropped_segments,
            "segments_done": self.segments_done,
        }

    def _drain_queues_locked(self):
        for q in (self.mp3_queue, self.segment_queue):
            while True:
                try:
                    q.get_nowait()
                except queue.Empty:
                    break

    def _stop_locked(self, reason):
        log(f"stopping ({reason})")
        self.generation += 1
        self.active = False
        self.mount = None
        self.session = None
        self.status = "off"
        self.lines.clear()
        self._stop_decoder_locked()
        self._drain_queues_locked()
        self._stop_whisper_locked()

    def _watchdog(self):
        while True:
            time.sleep(2)
            with self.lock:
                if self.active and time.time() > self.lease_expiry:
                    self._stop_locked("lease expired (tab closed?)")

    # ----- decoder + VAD -----

    def _start_decoder_locked(self, gen):
        try:
            self.decoder = subprocess.Popen(
                ["ffmpeg", "-v", "error", "-f", "mp3", "-i", "pipe:0",
                 "-f", "s16le", "-ac", "1", "-ar", str(SAMPLE_RATE),
                 "pipe:1"],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL)
        except Exception as e:
            self.status = "error"
            self.error = f"ffmpeg start failed: {e}"
            return
        threading.Thread(target=self._feeder, args=(gen, self.decoder),
                         daemon=True).start()
        threading.Thread(target=self._vad_reader, args=(gen, self.decoder),
                         daemon=True).start()

    def _stop_decoder_locked(self):
        if self.decoder:
            try:
                self.decoder.kill()
            except Exception:
                pass
            self.decoder = None

    def _feeder(self, gen, proc):
        while gen == self.generation and self.active:
            try:
                chunk = self.mp3_queue.get(timeout=1)
            except queue.Empty:
                continue
            try:
                proc.stdin.write(chunk)
                proc.stdin.flush()
            except (BrokenPipeError, ValueError):
                break

    def _vad_reader(self, gen, proc):
        preroll = collections.deque(maxlen=PREROLL_FRAMES)
        segment = []
        speech_frames = 0
        silence_run = 0
        above_run = 0
        seg_start_ts = None
        while gen == self.generation and self.active:
            frame = proc.stdout.read(FRAME_BYTES)
            if not frame or len(frame) < FRAME_BYTES:
                break
            rms = _rms_db(frame)
            self.last_rms_db = round(rms, 1)
            threshold = max(-45.0, min(-25.0, self.noise_floor_db + 12))
            if not segment and rms < threshold:
                # Track the hiss floor only while not in a segment.
                self.noise_floor_db = max(
                    -70.0, min(-30.0,
                               0.98 * self.noise_floor_db + 0.02 * rms))
            if rms >= threshold:
                above_run += 1
                silence_run = 0
            else:
                above_run = 0
                silence_run += 1
            if not segment:
                preroll.append(frame)
                if above_run >= 2:
                    segment = list(preroll)
                    speech_frames = above_run
                    seg_start_ts = time.time() - len(segment) * 0.03
                    preroll.clear()
            else:
                segment.append(frame)
                if rms >= threshold:
                    speech_frames += 1
                if silence_run >= SILENCE_FRAMES \
                        or len(segment) >= MAX_SEGMENT_FRAMES:
                    end_ts = time.time() - silence_run * 0.03
                    if speech_frames >= MIN_SPEECH_FRAMES:
                        self._queue_segment(gen, b"".join(segment),
                                            seg_start_ts, end_ts)
                    segment = []
                    speech_frames = 0
                    silence_run = 0
                    above_run = 0
        log("decoder reader exited")

    def _queue_segment(self, gen, pcm, start_ts, end_ts):
        item = (gen, self.mount, pcm, start_ts, end_ts)
        try:
            self.segment_queue.put_nowait(item)
        except queue.Full:
            # Worker behind: drop the oldest (stalest) segment rather
            # than letting highlights fall further behind real time.
            try:
                self.segment_queue.get_nowait()
                self.dropped_segments += 1
            except queue.Empty:
                pass
            try:
                self.segment_queue.put_nowait(item)
            except queue.Full:
                self.dropped_segments += 1

    # ----- whisper -----

    def _start_whisper(self, gen):
        try:
            # cwd + tmp-dir must be writable: the systemd unit runs
            # with ProtectSystem=strict / ProtectHome=read-only, and
            # whisper-server writes upload temp files. PrivateTmp
            # makes the temp dir private to the service.
            self.whisper_log = tempfile.TemporaryFile()
            self.whisper = subprocess.Popen(
                ["nice", "-n", "10", WHISPER_SERVER,
                 "-m", WHISPER_MODEL, "-t", "3", "-l", "en",
                 "--host", "127.0.0.1", "--port", str(WHISPER_PORT),
                 "--prompt", PROMPT, "--carry-initial-prompt",
                 "-nt", "-sns", "--public", "/nonexistent",
                 "--tmp-dir", tempfile.gettempdir()],
                cwd=tempfile.gettempdir(), env=WHISPER_ENV,
                stdout=self.whisper_log, stderr=self.whisper_log)
        except Exception as e:
            with self.lock:
                self.status = "error"
                self.error = f"whisper-server start failed: {e}"
            return
        # Wait until it accepts connections (model load ~seconds).
        import socket
        deadline = time.time() + 60
        while time.time() < deadline:
            if gen != self.generation and not self.active:
                return
            if self.whisper.poll() is not None:
                tail = ""
                try:
                    self.whisper_log.seek(0)
                    tail = self.whisper_log.read().decode(
                        "utf-8", "replace").strip().splitlines()[-1:]
                    tail = tail[0] if tail else ""
                except Exception:
                    pass
                log(f"whisper-server exited rc={self.whisper.returncode} "
                    f"last: {tail}")
                with self.lock:
                    if self.active:
                        self.status = "error"
                        self.error = ("whisper-server exited during load: "
                                      + tail[:120])
                return
            try:
                with socket.create_connection(("127.0.0.1", WHISPER_PORT),
                                              timeout=1):
                    break
            except OSError:
                time.sleep(0.5)
        else:
            with self.lock:
                self.status = "error"
                self.error = "whisper-server load timed out"
            return
        self.whisper_ready.set()
        with self.lock:
            if self.active and self.status == "loading":
                self.status = "listening"
        log("whisper-server ready")

    def _stop_whisper_locked(self):
        self.whisper_ready.clear()
        if self.whisper:
            try:
                self.whisper.terminate()
                self.whisper.wait(timeout=3)
            except Exception:
                try:
                    self.whisper.kill()
                except Exception:
                    pass
            self.whisper = None

    def _infer(self, wav_path, facility):
        """POST segment to whisper-server; fall back to whisper-cli."""
        boundary = "----adsb" + uuid.uuid4().hex
        with open(wav_path, "rb") as f:
            audio = f.read()
        body = b""
        for name, value in (("temperature", "0.0"),
                            ("response_format", "json"),
                            ("prompt", PROMPT)):
            body += (f"--{boundary}\r\nContent-Disposition: form-data; "
                     f'name="{name}"\r\n\r\n{value}\r\n').encode()
        body += (f"--{boundary}\r\nContent-Disposition: form-data; "
                 f'name="file"; filename="seg.wav"\r\n'
                 f"Content-Type: audio/wav\r\n\r\n").encode()
        body += audio + f"\r\n--{boundary}--\r\n".encode()
        req = urllib.request.Request(
            f"http://127.0.0.1:{WHISPER_PORT}/inference", data=body,
            headers={"Content-Type":
                     f"multipart/form-data; boundary={boundary}"})
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = json.load(resp)
            return (data.get("text") or "").strip()
        except Exception as e:
            log(f"whisper-server inference failed ({e}); trying CLI")
        out = subprocess.run(
            ["nice", "-n", "10", WHISPER_CLI, "-m", WHISPER_MODEL,
             "-f", wav_path, "-l", "en", "-t", "3",
             "--prompt", PROMPT, "-nt", "-sns"],
            capture_output=True, text=True, timeout=120,
            env=WHISPER_ENV)
        return out.stdout.strip()

    # ----- worker -----

    def _worker(self):
        while self.active:
            try:
                item = self.segment_queue.get(timeout=1)
            except queue.Empty:
                continue
            item_gen, mount, pcm, start_ts, end_ts = item
            if item_gen != self.generation or not self.active:
                continue
            if time.time() - end_ts > STALE_SEGMENT_S:
                self.dropped_segments += 1
                continue
            # Wait for the model if this is the first segment.
            if not self.whisper_ready.wait(timeout=45):
                with self.lock:
                    self.error = "whisper model not ready"
                continue
            if item_gen != self.generation or not self.active:
                continue
            with self.lock:
                if self.active:
                    self.status = "transcribing"
            text = ""
            try:
                text = self._transcribe_segment(pcm, mount)
            except Exception as e:
                log(f"segment failed: {type(e).__name__}: {e}")
                with self.lock:
                    self.error = f"transcription error: {e}"
            if item_gen != self.generation or not self.active:
                continue
            text = _clean_text(text)
            with self.lock:
                if self.active:
                    self.status = "listening"
                if text:
                    matches = match_callsigns(text, load_aircraft())
                    line = {
                        "id": self.next_id,
                        "ts": time.time(),
                        "mount": mount,
                        "facility": self.feed_names.get(mount, mount),
                        "text": text,
                        "matches": matches,
                        "segment_s": round(end_ts - start_ts, 1),
                        "latency_s": round(time.time() - end_ts, 1),
                    }
                    self.next_id += 1
                    self.lines.append(line)
                    self.segments_done += 1
                    log(f"[{line['facility']}] {text!r} "
                        f"matches={[m['callsign'] for m in matches]} "
                        f"latency={line['latency_s']}s")
        self.worker_alive = False
        log("worker exited")

    def _transcribe_segment(self, pcm, mount):
        # Ephemeral: private temp dir, deleted on exit. No recording.
        with tempfile.TemporaryDirectory(prefix="adsb-atc-") as td:
            raw = os.path.join(td, "seg.wav")
            clean = os.path.join(td, "clean.wav")
            with wave.open(raw, "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(SAMPLE_RATE)
                w.writeframes(pcm)
            subprocess.run(
                ["ffmpeg", "-y", "-v", "error", "-i", raw,
                 "-af", "loudnorm=I=-16:TP=-1.5,"
                        "highpass=f=300,lowpass=f=3400",
                 "-ar", str(SAMPLE_RATE), "-ac", "1", clean],
                check=True, timeout=30)
            return self._infer(clean, self.feed_names.get(mount, mount))


def _clean_text(text):
    text = re.sub(r"\[(BLANK_AUDIO|inaudible|music|silence)\]", "",
                  text, flags=re.I)
    text = re.sub(r"\((inaudible|static|noise)\)", "", text, flags=re.I)
    text = re.sub(r"\s+", " ", text).strip(" .")
    if len(re.sub(r"[^A-Za-z]", "", text)) < 3:
        return ""
    return text
