# Optional Local Faster Whisper Sidecar

This optional FastAPI microservice provides offline GPU/CPU speech recognition for Verbl (`/api/v1/speech/transcribe`) while keeping default `docker compose up` zero-key, zero-Python, and zero-model-weight.

## Measured Hardware & Model Configurations (RTX 4060 Laptop GPU, 8,188 MiB VRAM / Ryzen 9 7945HX)

| Model | Device / Compute | VRAM Used | Full-Decode Latency (2.5s chunk, beam 2 / 3) | Notes |
|---|---|---|---|---|
| `Systran/faster-whisper-medium` | CUDA `int8_float16` | 1,061 MiB | 913.2 ms / 697.3 ms | **Default model in `server.py`** (`VERBL_WHISPER_MODEL=medium` or `auto`) |
| `Systran/faster-whisper-large-v3` | CUDA `int8_float16` | **2,007 MiB** | **530.3 ms / 624.5 ms** | Optional higher-VRAM alternative via `VERBL_WHISPER_MODEL=large-v3` |
| `Systran/faster-whisper-medium` | CUDA `float16` | 2,095 MiB | 913.4 ms / 2074.0 ms | Baseline prior to M4.4 |

## Setup (Local Windows / Linux Python 3.11)

```bash
pip install -r speech-service/requirements.txt
HOST=127.0.0.1 PORT=8001 VERBL_WHISPER_MODEL=auto VERBL_WHISPER_PRELOAD=1 HF_HUB_OFFLINE=1 python speech-service/server.py
```

And start Verbl with:

```bash
VERBL_ASR_ENDPOINT=http://127.0.0.1:8001
```

Zero audio files or raw human transcripts are written to disk.

## Evaluation Harness

Run empty-silence VAD verification:

```bash
python speech-service/eval_harness.py --silence-check
```

Compare models on identical consented human WAV recordings:

```bash
python speech-service/eval_harness.py --manifest path/to/recordings.json --models medium large-v3
```
