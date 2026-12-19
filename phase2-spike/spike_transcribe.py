#!/usr/bin/env python3
"""Phase 2 spike pipeline (test only): segment ATC audio, transcribe with
whisper.cpp base.en + ATC prompt. Usage: spike_transcribe.py in.wav
Requires ffmpeg + whisper-cli + ggml-base.en.bin (paths via env or defaults)."""
import os, re, subprocess, sys, tempfile
WHISPER = os.environ.get("WHISPER_CLI", "/tmp/phase2-spike/whisper.cpp/build/bin/whisper-cli")
MODEL = os.environ.get("WHISPER_MODEL", "/tmp/phase2-spike/whisper.cpp/models/ggml-base.en.bin")
PROMPT = ("Air traffic control radio. American, Southwest, Alaska, Delta, United, "
          "Horizon, SkyWest. Runway two seven, cleared for takeoff, cleared to land, "
          "contact tower, wind calm, altimeter.")
def segments(wav):
    out = subprocess.run(["ffmpeg","-i",wav,"-af","silencedetect=noise=-35dB:d=0.7",
                          "-f","null","/dev/null"], capture_output=True, text=True).stderr
    events = [(m.group(1), float(m.group(2))) for m in
              re.finditer(r"silence_(start|end): ([\d.]+)", out)]
    segs, start = [], 0.0
    for kind, t in events:
        if kind == "start" and t - start > 1.0: segs.append((start, t))
        if kind == "end": start = t
    return segs
def main():
    wav = sys.argv[1]
    with tempfile.TemporaryDirectory() as td:
        parts = []
        for i,(a,b) in enumerate(segments(wav)):
            p = f"{td}/seg{i}.wav"; parts.append(p)
            subprocess.run(["ffmpeg","-y","-v","error","-ss",str(max(0,a-0.3)),"-to",str(b+0.3),
                            "-i",wav,"-af","loudnorm=I=-16:TP=-1.5,highpass=f=300,lowpass=f=3400",p],check=True)
        lst = f"{td}/list.txt"; open(lst,"w").write("\n".join(f"file {p}" for p in parts))
        joined = f"{td}/speech.wav"
        subprocess.run(["ffmpeg","-y","-v","error","-f","concat","-safe","0","-i",lst,"-c","copy",joined],check=True)
        subprocess.run([WHISPER,"-m",MODEL,"-f",joined,"-l","en","-t","4","--prompt",PROMPT,"-nt"],check=True)
if __name__ == "__main__": main()
