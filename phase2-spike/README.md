# LiveATC Phase 2 transcription spike — results (Dec 18, 2026, evening)

Question: can the 2012 MacBook Air (dual-core i5, 4 GB) transcribe ATC audio
faster than real time, with callsign accuracy good enough to highlight aircraft?

## Setup
- whisper.cpp built from official source (ggml-org/whisper.cpp @ c331e9c),
  ffmpeg + cmake from Mint repos. Models ggml-tiny.en (75 MB), ggml-base.en (142 MB).
- Test audio: ~3.3 min SoCal NW 125.300 (nearly silent, ~12 s speech) and
  ~4.1 min KSAN Tower 118.300 (~47 s speech in 7 transmissions), captured
  through the local proxy, deleted after the test. Transcript excerpts only kept.

## Speed (4 threads, ~380% CPU = all cores busy)
| Audio | tiny.en | base.en | RAM (base) |
|---|---|---|---|
| 199 s SoCal (mostly silence) | 14.0 s (14x RT) | 39.2 s (5.1x RT) | 315 MB |
| 245 s KSAN full | 28.6 s (8.6x RT) | 57.5 s (4.3x RT) | 353 MB |
| 52.6 s KSAN speech-only segments | 32.0 s | 24.0 s (2.2x RT) | 342 MB |
| Single transmissions (3.7-12.3 s) | — | 5.5-9.9 s wall each | — |

Per-transmission latency: roughly the transmission length again (model load +
decode), so a highlight would land ~6-10 s after a transmission ends, plus
LiveATC buffering delay. Acceptable for highlighting; not word-by-word live.

## Accuracy — the recipe matters more than the model
Plain whole-file transcription: poor. tiny.en returned [BLANK_AUDIO];
base.en mostly [inaudible], one usable line ("Megan, 2353, win, calmly,
runway 27, clip take off" = American 2353, wind calm, runway 27, cleared takeoff).

With voice-activity segmentation (silence split) + loudness normalization +
300-3400 Hz bandpass + ATC initial prompt, base.en:
- "Southwest, 90, 17, contact, silica departure"  -> SWA9017 ✓ (on map)
- "going ground, United, 1536"                    -> UAL1536 ✓ (on map)
- "Tower, Southwest, 44, C-H-R-N-A, C-7"          -> SWA44xx, truncated ✗
- "American, 2353 ... runway 27, line up and wait ... eight mile final" -> AAL2353 ✓
- "Alaska, five, zero, six ... contact ground"    -> ASA506 ✓ (on map)
- "American, 2353 wind calm, runway 27, cleared for takeoff" (per-segment run, verbatim-perfect)

4 of 5 distinct callsigns matched aircraft actually on the map during capture.
tiny.en with same recipe: callsigns mangled ("Suck with 2017", "American 23, '53")
— not usable for matching.

Error patterns: airline names occasionally garbled (SoCal -> "silica"),
digits sometimes split/truncated, phraseology words dropped. Numbers and
airline+number pairs survive surprisingly well in base.en.

## Verdict: GO, with base.en and segmentation
- Model: base.en (tiny.en too inaccurate; small.en untested, likely too slow
  per-transmission on this CPU and 466 MB).
- Pipeline: proxy tap -> MP3 decode -> VAD segmentation (silence/energy) ->
  loudnorm+bandpass -> whisper.cpp base.en with ATC prompt (seed with airline
  names + ideally callsigns currently on map) -> regex airline+digits ->
  match against aircraft.json callsigns -> highlight.
- One feed at a time (the one being listened to): CPU saturates all cores
  during decode; multi-feed transcription would queue up.
- Expected highlight delay ~10-20 s behind the spoken words incl. LiveATC buffer.
- Keep transcript ephemeral/local; no audio retained.
