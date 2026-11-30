"""Optional local ASR. Audio lives in memory for one bounded request."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import glob
import io
import multiprocessing
from multiprocessing.connection import Connection
import os
import site
import threading
import time
import wave
from urllib.parse import unquote

from fastapi import FastAPI, Header, HTTPException, Query, Request
from starlette.concurrency import run_in_threadpool
import uvicorn

MAX_AUDIO_BYTES = 5 * 1024 * 1024
MAX_DURATION_SECONDS = 30
INFERENCE_TIMEOUT_SECONDS = 20
MODEL_START_TIMEOUT_SECONDS = 90
_dll_handles = []


def get_model():
    # Keep handles alive for the lifetime of the native libraries on Windows.
    if os.name == "nt" and not _dll_handles:
        for sp in site.getsitepackages() + [site.getusersitepackages()]:
            for path in glob.glob(os.path.join(sp, "nvidia", "*", "bin")):
                _dll_handles.append(os.add_dll_directory(path))
                os.environ["PATH"] = path + os.pathsep + os.environ.get("PATH", "")
    import ctranslate2
    from faster_whisper import WhisperModel

    name = os.environ.get("VERBL_WHISPER_MODEL", "medium")
    if name == "auto":
        name = "medium"
    device = os.environ.get("VERBL_WHISPER_DEVICE", "auto")
    if device == "auto":
        device = "cuda" if ctranslate2.get_cuda_device_count() else "cpu"
    compute = os.environ.get("VERBL_WHISPER_COMPUTE_TYPE", "default")
    if compute == "default":
        compute = "int8_float16" if device == "cuda" else "int8"
    return WhisperModel(name, device=device, compute_type=compute,
                        local_files_only=os.environ.get("HF_HUB_OFFLINE") == "1")


def validate_wav_bounds(data: bytes) -> float:
    if len(data) > MAX_AUDIO_BYTES:
        raise HTTPException(413, "Audio exceeds the 5 MB limit.")
    try:
        with wave.open(io.BytesIO(data), "rb") as wav:
            rate, frames = wav.getframerate(), wav.getnframes()
            if wav.getnchannels() != 1 or wav.getsampwidth() != 2 or not 8000 <= rate <= 96000:
                raise HTTPException(400, "Expected mono PCM16 WAV at 8–96 kHz.")
            if frames > rate * MAX_DURATION_SECONDS:
                raise HTTPException(413, "Audio exceeds the 30 second limit.")
            if not frames or len(wav.readframes(frames)) != frames * 2:
                raise HTTPException(400, "Empty or truncated WAV.")
            return frames / rate
    except (EOFError, wave.Error, ValueError) as exc:
        raise HTTPException(400, "Invalid WAV container.") from exc


def language_for(mode: str, locale: str, language: str) -> tuple[str | None, bool]:
    norm_mode = mode.lower().strip()
    if norm_mode == "en":
        return ("en", False)
    if norm_mode == "hi":
        return ("hi", False)
    if norm_mode == "hinglish":
        # Configurable per-segment multilingual autodetection for code-mixed Hinglish audio.
        if os.environ.get("VERBL_WHISPER_HINGLISH_AUTO", "1") != "0":
            return (None, True)
        return ("hi", False)
    if (locale or "").lower().split("-")[0] == "en" or (language or "").lower().split("-")[0] == "en":
        return ("en", False)
    return ("hi", False)


def _infer(model, raw, language, multilingual, prompt):
    started = time.perf_counter()
    segments, info = model.transcribe(
        io.BytesIO(raw), language=language, task="transcribe", multilingual=multilingual, initial_prompt=prompt,
        vad_filter=True,
        vad_parameters={"threshold": 0.45, "min_silence_duration_ms": 260, "speech_pad_ms": 180},
        beam_size=2, best_of=1, temperature=0.0, condition_on_previous_text=False,
        word_timestamps=False,
    )
    valid = [s for s in segments if s.text.strip() and s.no_speech_prob <= 0.65]
    text = " ".join(s.text.strip() for s in valid)
    avg = sum(s.avg_logprob for s in valid) / len(valid) if valid else -1.0
    return {
        "text": text, "alternatives": [{"text": text, "confidence": round(max(0, min(1, 1 + avg)), 3)}] if text else [],
        "avgLogProb": round(avg, 3), "language": info.language,
        "languageProbability": round(info.language_probability, 3), "multilingual": multilingual, "noSpeech": not text,
        "reEvaluated": False, "lowConfidenceNumeric": False, "secondaryMs": 0,
        "primaryMs": round((time.perf_counter() - started) * 1000, 1),
    }


def _worker(channel: Connection):
    # Only this process owns the native decoder. A hung native call can then be
    # stopped at the deadline without leaving a background GPU task or lock.
    try:
        model = get_model()
        import numpy as np
        segments, _ = model.transcribe(np.zeros(4000, dtype=np.float32), language="hi",
                                       beam_size=1, vad_filter=False, max_new_tokens=4)
        list(segments)
        name = os.environ.get("VERBL_WHISPER_MODEL", "medium")
        channel.send({"model": "medium" if name == "auto" else name, "device": model.model.device,
                      "computeType": model.model.compute_type, "hinglishAutoMultilingual": os.environ.get("VERBL_WHISPER_HINGLISH_AUTO", "1") != "0"})
        while True:
            raw, language, multilingual, prompt = channel.recv()
            try:
                result = _infer(model, raw, language, multilingual, prompt)
                channel.send(result)
                del result
            except Exception as exc:
                channel.send({"error": type(exc).__name__})
            finally:
                del raw
    except EOFError:
        pass
    except Exception as exc:
        channel.send({"error": type(exc).__name__})
    finally:
        channel.close()


class Decoder:
    def __init__(self):
        self.process = None
        self.channel = None
        self.info = {}
        self.lock = threading.Lock()

    def start(self):
        ctx = multiprocessing.get_context("spawn")
        self.channel, child = ctx.Pipe()
        self.process = ctx.Process(target=_worker, args=(child,), daemon=True)
        self.process.start()
        child.close()
        self.started = time.monotonic()

    def close(self):
        if self.process:
            self.process.kill()
            self.process.join(timeout=2)
            self.process.close()
        if self.channel:
            self.channel.close()
        self.process = self.channel = None
        self.info = {}

    def transcribe(self, raw, language, multilingual, prompt):
        if not self.lock.acquire(blocking=False):
            raise HTTPException(503, "Decoder busy. Try again shortly.")
        try:
            if not self.process:
                self.start()
            if not self.info:
                self.read_startup()
            if not self.info or "error" in self.info:
                raise HTTPException(503, "Speech model is loading or unavailable.")
            self.channel.send((raw, language, multilingual, prompt))
            if not self.channel.poll(INFERENCE_TIMEOUT_SECONDS):
                self.close()
                self.start()
                raise HTTPException(504, "Inference timed out. Decoder restarting.")
            result = self.channel.recv()
            if "error" in result:
                raise HTTPException(503, "Speech inference failed.")
            return {**self.info, **result}
        except (EOFError, BrokenPipeError, OSError) as exc:
            self.close()
            self.start()
            raise HTTPException(503, "Speech worker interrupted. Decoder restarting.") from exc
        finally:
            self.lock.release()

    def read_startup(self):
        if self.channel.poll():
            self.info = self.channel.recv()
        elif time.monotonic() - self.started > MODEL_START_TIMEOUT_SECONDS:
            self.close()
            self.info = {"error": "Model startup timed out."}

    def status(self):
        if self.lock.acquire(blocking=False):
            try:
                if self.channel and not self.info:
                    try:
                        self.read_startup()
                    except (EOFError, OSError):
                        self.close()
                        self.info = {"error": "Model startup interrupted."}
            finally:
                self.lock.release()
        loaded = "model" in self.info and self.process is not None and self.process.is_alive()
        return {"ready": loaded, "modelLoaded": loaded, **self.info,
                "contextualPrompting": True, "promptMode": "catalogue-names", "secondaryDecoding": False}


decoder = Decoder()


@asynccontextmanager
async def lifespan(_app):
    decoder.start()
    try:
        yield
    finally:
        decoder.close()


app = FastAPI(title="Verbl Optional Local ASR", lifespan=lifespan)


@app.get("/health")
def health():
    return decoder.status()


@app.post("/transcribe")
async def transcribe(request: Request, language: str = Query(default="hi"),
                     prompt: str = Query(default="", max_length=160),
                     x_verbl_locale: str = Header(default=""), x_verbl_lang_mode: str = Header(default=""),
                     x_verbl_prompt: str = Header(default=""), x_verbl_utterance_id: str = Header(default="")):
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > MAX_AUDIO_BYTES:
            raise HTTPException(413, "Audio exceeds the 5 MB limit.")
        raw.extend(chunk)
    duration = validate_wav_bounds(raw)
    lang, multilingual = language_for(x_verbl_lang_mode, x_verbl_locale, language)
    hint = (unquote(x_verbl_prompt) or prompt).strip()[:160] or None
    started = time.perf_counter()
    result = await run_in_threadpool(decoder.transcribe, raw, lang, multilingual, hint)
    return {**result, "utteranceId": x_verbl_utterance_id[:100],
            "durationMs": round(duration * 1000, 1), "latencyMs": round((time.perf_counter() - started) * 1000, 1)}


if __name__ == "__main__":
    uvicorn.run(app, host=os.environ.get("HOST", "127.0.0.1"), port=int(os.environ.get("PORT", "8001")),
                log_level="warning", access_log=False)
