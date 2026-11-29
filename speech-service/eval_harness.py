"""Reproducible identical-audio ASR benchmark & VAD verification harness for Faster Whisper.

Run silence/VAD check:
  python speech-service/eval_harness.py --silence-check

Compare models on identical consented human WAV recordings:
  python speech-service/eval_harness.py --manifest path/to/recordings.json --models medium large-v3
"""

from __future__ import annotations

import argparse
import io
import json
import math
import statistics
import time
import wave

from faster_whisper import WhisperModel
from server import get_model, validate_wav_bounds


def make_silent_wav_bytes(duration_sec: float = 1.2, sample_rate: int = 16000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(b"\x00\x00" * int(duration_sec * sample_rate))
    return buf.getvalue()


def _percentile(values: list[float], pct: float) -> float:
    if not values:
        return math.nan
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, math.ceil((pct / 100.0) * len(ordered)) - 1))
    return ordered[idx]


def evaluate_model_on_manifest(
    model_name: str,
    device: str,
    compute_type: str,
    items: list[dict[str, str]],
    beam_size: int,
    initial_prompt: str | None,
    hotwords: str | None,
) -> dict[str, object]:
    m = WhisperModel(model_name, device=device, compute_type=compute_type, local_files_only=True)
    latencies: list[float] = []
    exact_matches = 0
    per_item = []

    for item in items:
        lang = item.get("locale", "hi")[:2]
        t0 = time.perf_counter()
        segs, _ = m.transcribe(
            item["wav"],
            language=lang,
            task="transcribe",
            beam_size=beam_size,
            best_of=1,
            temperature=0.0,
            condition_on_previous_text=False,
            vad_filter=True,
            vad_parameters={"threshold": 0.45, "min_silence_duration_ms": 260, "speech_pad_ms": 180},
            initial_prompt=initial_prompt or item.get("prompt"),
            hotwords=hotwords or item.get("hotwords"),
        )
        hyp = " ".join(s.text.strip() for s in segs if s.text.strip() and getattr(s, "no_speech_prob", 0.0) <= 0.65).strip()
        ms = (time.perf_counter() - t0) * 1000
        latencies.append(ms)
        ref = item["reference"].strip()
        if hyp == ref:
            exact_matches += 1
        per_item.append({"wav": item["wav"], "ref": ref, "hyp": hyp, "ms": round(ms, 1)})

    del m
    return {
        "model": model_name,
        "device": device,
        "computeType": compute_type,
        "beamSize": beam_size,
        "samples": len(items),
        "exactMatch": exact_matches,
        "p50Ms": round(statistics.median(latencies), 1) if latencies else None,
        "p95Ms": round(_percentile(latencies, 95), 1) if latencies else None,
        "items": per_item,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate Verbl Faster Whisper sidecar")
    parser.add_argument("--silence-check", action="store_true", help="Verify VAD rejects silent audio cleanly")
    parser.add_argument("--manifest", type=str, help="JSON file of {wav, reference, locale?} items for real audio comparison")
    parser.add_argument("--models", nargs="+", default=["medium", "large-v3"], help="Models to compare on identical audio")
    parser.add_argument("--device", default="cuda", help="Inference device (cuda/cpu)")
    parser.add_argument("--compute-type", default="int8_float16", help="CTranslate2 compute type")
    parser.add_argument("--beam-size", type=int, default=2, help="Beam size for comparison")
    parser.add_argument("--prompt", type=str, default=None, help="Shared contextual prompt")
    parser.add_argument("--hotwords", type=str, default=None, help="Shared contextual hotwords")
    args = parser.parse_args()

    if args.silence_check:
        wav_bytes = make_silent_wav_bytes()
        dur = validate_wav_bounds(wav_bytes)
        t0 = time.perf_counter()
        model = get_model()
        segs, _ = model.transcribe(io.BytesIO(wav_bytes), language="hi", vad_filter=True)
        texts = [s.text.strip() for s in segs if s.text.strip() and getattr(s, "no_speech_prob", 0.0) <= 0.65]
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
        print(
            json.dumps(
                {
                    "check": "silence_vad",
                    "audioDurationMs": round(dur * 1000, 1),
                    "elapsedMs": elapsed_ms,
                    "transcribedText": " ".join(texts),
                    "noSpeechRejected": len(texts) == 0,
                }
            )
        )

    if args.manifest:
        with open(args.manifest, "r", encoding="utf-8") as fh:
            items = json.load(fh)
        report = [
            evaluate_model_on_manifest(
                model_name=m_name,
                device=args.device,
                compute_type=args.compute_type,
                items=items,
                beam_size=args.beam_size,
                initial_prompt=args.prompt,
                hotwords=args.hotwords,
            )
            for m_name in args.models
        ]
        print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
