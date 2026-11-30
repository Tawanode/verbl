import type { SpeechAlternative, SpeechCapabilities, SpeechProvider, SpeechStartOptions, VoiceLanguageMode } from "./types";

const TARGET_SAMPLE_RATE = 16000;
const PROCESSOR_BUFFER_SIZE = 2048;
const ONSET_RMS = 0.005;
const OFFSET_RMS = 0.0035;
const PRE_ROLL_MS = 340;
const HANGOVER_MS = 520;
const MAX_UTTERANCE_MS = 12000;
const MANUAL_LOOKBACK_MS = 4000;
const MAX_PENDING_UPLOADS = 5;
const UPLOAD_TIMEOUT_MS = 35000;

export interface WhisperDiagnostics {
  sessionId: string | null;
  utteranceId: string | null;
  audioContextState: AudioContextState | null;
  deviceId: string | null;
  deviceLabel: string | null;
  sampleRate: number | null;
  contextSampleRate: number | null;
  channelCount: number | null;
  echoCancellation: boolean | null;
  noiseSuppression: boolean | null;
  autoGainControl: boolean | null;
  rms: number | null;
  peak: number | null;
  noiseFloor: number | null;
  onsetThreshold: number;
  offsetThreshold: number;
  recording: boolean;
  lastDurationMs: number | null;
  sampleCount: number | null;
  pcmPeak: number | null;
  queueLength: number;
  lastRequestBytes: number | null;
  lastHttpStatus: number | null;
  primaryTranscript: string | null;
  secondaryTranscript: string | null;
  inferenceMs: number | null;
  queueWaitMs: number | null;
  requestMs: number | null;
  finalEventCount: number;
  outcome: string;
  lastError: string | null;
  finalizedAt: string | null;
}

function freshDiagnostics(): WhisperDiagnostics {
  return {
    sessionId: null, utteranceId: null, audioContextState: null, deviceId: null, deviceLabel: null,
    sampleRate: null, contextSampleRate: null, channelCount: null, echoCancellation: null,
    noiseSuppression: null, autoGainControl: null, rms: null, peak: null, noiseFloor: null,
    onsetThreshold: ONSET_RMS, offsetThreshold: OFFSET_RMS, recording: false,
    lastDurationMs: null, sampleCount: null, pcmPeak: null, queueLength: 0,
    lastRequestBytes: null, lastHttpStatus: null, primaryTranscript: null, secondaryTranscript: null,
    inferenceMs: null, queueWaitMs: null, requestMs: null, finalEventCount: 0,
    outcome: "idle", lastError: null, finalizedAt: null,
  };
}

// Preserve amplitude while averaging each input interval into one mono 16 kHz PCM sample.
function downsampleToPcm16(samples: Float32Array, inputRate: number): Int16Array {
  const ratio = inputRate / TARGET_SAMPLE_RATE;
  const pcm = new Int16Array(Math.floor(samples.length / ratio));
  for (let i = 0; i < pcm.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) sum += samples[j];
    const value = Math.min(1, Math.max(-1, sum / (end - start)));
    pcm[i] = Math.round(value * (value < 0 ? 32768 : 32767));
  }
  return pcm;
}

function encodeWav(pcm16: Int16Array, sampleRate = TARGET_SAMPLE_RATE): Blob {
  const buffer = new ArrayBuffer(44 + pcm16.byteLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + pcm16.byteLength, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, pcm16.byteLength, true);

  new Int16Array(buffer, 44).set(pcm16);
  return new Blob([buffer], { type: "audio/wav" });
}

interface Upload {
  id: string;
  wav: Blob;
  finalized: number;
  finalizedAt: string;
  sampleCount: number;
  durationMs: number;
  pcmPeak: number;
}

export class FasterWhisperSpeechProvider implements SpeechProvider {
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private sinkGain: GainNode | null = null;
  private abortController: AbortController | null = null;
  private activeOptions: SpeechStartOptions | null = null;
  private seq = 0;
  private promptHint = "";
  private hotwordsHint = "";
  private selectedDeviceId = "";
  private languageMode: VoiceLanguageMode = "hinglish";
  private diagnostics = freshDiagnostics();
  private manualFinish: (() => void) | null = null;

  getDiagnostics(): Readonly<WhisperDiagnostics> {
    return { ...this.diagnostics, audioContextState: this.context?.state ?? this.diagnostics.audioContextState };
  }

  finishRecording(): void {
    this.manualFinish?.();
  }

  setPromptHint(hint: string): void {
    this.promptHint = hint.slice(0, 400);
  }

  setContextHints(initialPrompt: string, hotwords: string): void {
    this.setPromptHint(initialPrompt);
    this.hotwordsHint = hotwords.slice(0, 400);
  }

  setDeviceId(deviceId: string): void {
    this.selectedDeviceId = deviceId;
  }

  setLanguageMode(mode: VoiceLanguageMode): void {
    this.languageMode = mode;
  }

  isSupported(): boolean {
    return typeof window !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
  }

  getCapabilities(): SpeechCapabilities {
    return {
      providerName: "Local Faster Whisper",
      speechSupported: this.isSupported(),
      maxAlternativesSupported: true,
      audioTrackStartSupported: true,
      continuousSupported: true,
    };
  }

  private async transcribe(
    item: Upload, session: AbortSignal, options: SpeechStartOptions, diagnostics: WhisperDiagnostics,
  ): Promise<void> {
    const started = performance.now();
    const request = new AbortController();
    const cancel = () => request.abort();
    session.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(() => request.abort(), UPLOAD_TIMEOUT_MS);
    Object.assign(diagnostics, {
      utteranceId: item.id, finalizedAt: item.finalizedAt, lastDurationMs: item.durationMs,
      sampleCount: item.sampleCount, pcmPeak: item.pcmPeak, lastRequestBytes: item.wav.size,
      lastHttpStatus: null, primaryTranscript: null, secondaryTranscript: null,
      inferenceMs: null, requestMs: null, queueWaitMs: Math.round(started - item.finalized),
      outcome: "uploading",
    });
    try {
      const mode = options.languageMode ?? this.languageMode;
      const url = new URL("/api/v1/speech/transcribe", window.location.origin);
      url.searchParams.set(
        "language",
        mode === "en" || options.locale.startsWith("en-") ? "en" : mode === "hinglish" ? "auto" : "hi",
      );
      const headers: Record<string, string> = {
        "Content-Type": "audio/wav", "X-Verbl-Locale": options.locale,
        "X-Verbl-Lang-Mode": mode, "X-Verbl-Utterance-Id": item.id,
      };
      if (this.promptHint) headers["X-Verbl-Prompt"] = encodeURIComponent(this.promptHint);
      if (this.hotwordsHint) headers["X-Verbl-Hotwords"] = encodeURIComponent(this.hotwordsHint);
      const response = await fetch(url, { method: "POST", headers, body: item.wav, signal: request.signal });
      if (session.aborted) return;
      diagnostics.lastHttpStatus = response.status;
      if (!response.ok) throw new Error(`Local Whisper transcription failed (HTTP ${response.status}). Repeat this command.`);
      const payload: {
        text: string; noSpeech?: boolean; alternatives?: SpeechAlternative[];
        lowConfidenceNumeric?: boolean; latencyMs?: number; primaryMs?: number; secondaryTranscript?: string;
      } = await response.json();
      if (session.aborted) return;
      if (typeof payload.text !== "string") throw new Error("Local Whisper returned an invalid transcript response.");
      const text = payload.text.trim();
      diagnostics.primaryTranscript = text;
      diagnostics.secondaryTranscript = payload.secondaryTranscript ?? payload.alternatives?.[1]?.text ?? null;
      diagnostics.inferenceMs = payload.primaryMs ?? payload.latencyMs ?? null;
      if (!text || payload.noSpeech) {
        diagnostics.outcome = "silence";
        return;
      }
      diagnostics.outcome = "transcribed";
      diagnostics.finalEventCount++;
      options.onEvent({
        sessionId: options.sessionId, utteranceId: item.id, text, final: true,
        alternatives: payload.alternatives?.length ? payload.alternatives : [{ text }],
        lowConfidenceNumeric: Boolean(payload.lowConfidenceNumeric),
        asrLatencyMs: Math.round(performance.now() - item.finalized),
      });
    } catch (err) {
      if (session.aborted) return;
      const message = request.signal.aborted ? "Local Whisper transcription timed out. Repeat this command."
        : err instanceof Error ? err.message : "Local Whisper transcription failed. Repeat this command.";
      diagnostics.outcome = "failed";
      diagnostics.lastError = message;
      options.onUtteranceError?.(message);
    } finally {
      clearTimeout(timer);
      session.removeEventListener("abort", cancel);
      if (!session.aborted) diagnostics.requestMs = Math.round(performance.now() - started);
    }
  }

  async start(options: SpeechStartOptions): Promise<void> {
    if (!this.isSupported()) {
      options.onError("unsupported", "Microphone capture is unavailable in this browser.");
      return;
    }

    this.dispose();
    this.activeOptions = options;
    const generation = ++this.seq;
    const session = new AbortController();
    this.abortController = session;
    const diagnostics = freshDiagnostics();
    this.diagnostics = diagnostics;
    diagnostics.sessionId = options.sessionId;

    try {
      const audio: MediaTrackConstraints = {
        echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: { ideal: 1 },
      };
      if (this.selectedDeviceId) audio.deviceId = { exact: this.selectedDeviceId };
      const stream = await navigator.mediaDevices.getUserMedia({ audio });
      if (session.signal.aborted) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.stream = stream;
      const track = stream.getAudioTracks()[0];
      const settings = track.getSettings();
      diagnostics.deviceLabel = track.label || null;
      diagnostics.deviceId = settings.deviceId ?? null;
      diagnostics.sampleRate = settings.sampleRate ?? null;
      diagnostics.channelCount = settings.channelCount ?? null;
      diagnostics.echoCancellation = settings.echoCancellation ?? null;
      diagnostics.noiseSuppression = settings.noiseSuppression ?? null;
      diagnostics.autoGainControl = settings.autoGainControl ?? null;
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      this.context = ctx;
      if (ctx.state === "suspended") await ctx.resume();
      if (session.signal.aborted) return;
      if (ctx.state !== "running") throw new Error("Microphone audio processing did not start.");
      diagnostics.contextSampleRate = ctx.sampleRate;
      diagnostics.audioContextState = ctx.state;
      const source = ctx.createMediaStreamSource(stream);
      this.source = source;
      const processor = ctx.createScriptProcessor(PROCESSOR_BUFFER_SIZE, 1, 1);
      this.processor = processor;
      const sinkGain = ctx.createGain();
      sinkGain.gain.value = 0;
      this.sinkGain = sinkGain;

      let utteranceCount = 0;
      let queue = Promise.resolve();
      let idleFrames: Float32Array[] = [];
      let activeFrames: Float32Array[] = [];
      let activeSamples = 0;
      let quietSamples = 0;
      let sawAudio = false;
      const preRollFrames = Math.ceil(PRE_ROLL_MS * ctx.sampleRate / (1000 * PROCESSOR_BUFFER_SIZE));
      const maxIdleFrames = Math.ceil(MANUAL_LOOKBACK_MS * ctx.sampleRate / (1000 * PROCESSOR_BUFFER_SIZE));

      const finish = () => {
        if (session.signal.aborted) return;
        const frames = diagnostics.recording ? activeFrames : idleFrames;
        activeFrames = [];
        idleFrames = [];
        activeSamples = 0;
        quietSamples = 0;
        if (diagnostics.recording) options.onSpeechEnd?.();
        diagnostics.recording = false;
        if (!frames.length) return;
        const id = `${options.sessionId}-whisper-${generation}-${++utteranceCount}`;
        if (diagnostics.queueLength >= MAX_PENDING_UPLOADS) {
          diagnostics.lastError = `Whisper queue full. Repeat utterance ${utteranceCount} after it drains.`;
          diagnostics.outcome = "queue full";
          options.onUtteranceError?.(diagnostics.lastError);
          return;
        }
        const sampleCount = frames.reduce((sum, frame) => sum + frame.length, 0);
        const merged = new Float32Array(sampleCount);
        let offset = 0;
        for (const frame of frames) {
          merged.set(frame, offset);
          offset += frame.length;
        }
        const pcm = downsampleToPcm16(merged, ctx.sampleRate);
        let peak = 0;
        for (const sample of pcm) peak = Math.max(peak, Math.abs(sample));
        const item: Upload = {
          id, sampleCount, durationMs: Math.round(sampleCount * 1000 / ctx.sampleRate),
          pcmPeak: peak / 32768, finalized: performance.now(), finalizedAt: new Date().toISOString(),
          wav: encodeWav(pcm),
        };
        diagnostics.queueLength++;
        queue = queue.then(async () => {
          if (session.signal.aborted) return;
          try {
            await this.transcribe(item, session.signal, options, diagnostics);
          } finally {
            if (!session.signal.aborted) diagnostics.queueLength--;
          }
        });
      };
      this.manualFinish = finish;

      processor.onaudioprocess = (event) => {
        if (session.signal.aborted) return;
        const frame = new Float32Array(event.inputBuffer.getChannelData(0));
        let sum = 0;
        let peak = 0;
        for (const sample of frame) { sum += sample * sample; peak = Math.max(peak, Math.abs(sample)); }
        const rms = Math.sqrt(sum / frame.length);
        diagnostics.rms = rms;
        diagnostics.peak = peak;
        if (!sawAudio) { sawAudio = true; options.onAudioStart?.(); }
        if (!diagnostics.recording && rms < ONSET_RMS) {
          if (rms < OFFSET_RMS) {
            diagnostics.noiseFloor = (diagnostics.noiseFloor ?? rms) * 0.92 + rms * 0.08;
          }
          idleFrames.push(frame);
          if (idleFrames.length > maxIdleFrames) idleFrames.shift();
          return;
        }
        if (!diagnostics.recording) {
          diagnostics.recording = true;
          activeFrames = idleFrames.slice(-preRollFrames);
          idleFrames = [];
          options.onSpeechStart?.();
        }
        activeFrames.push(frame);
        activeSamples += frame.length;
        quietSamples = rms < OFFSET_RMS ? quietSamples + frame.length : 0;
        if (quietSamples * 1000 >= HANGOVER_MS * ctx.sampleRate || activeSamples * 1000 >= MAX_UTTERANCE_MS * ctx.sampleRate) finish();
      };

      track.onended = () => {
        if (!session.signal.aborted) {
          diagnostics.lastError = "The active microphone disconnected. Select a microphone and start listening again.";
          this.cleanupResources();
          options.onError("audio-capture", diagnostics.lastError);
        }
      };
      source.connect(processor);
      processor.connect(sinkGain);
      sinkGain.connect(ctx.destination);
      diagnostics.outcome = "ready";
      options.onStart();
    } catch (err) {
      if (session.signal.aborted) return;
      const name = err instanceof Error ? err.name : "";
      const denied = name === "NotAllowedError" || name === "PermissionDeniedError";
      const message = denied ? "Microphone permission was denied. Allow access or use text input."
        : "Unable to open the selected microphone for Local Whisper.";
      diagnostics.lastError = message;
      this.cleanupResources();
      options.onError(denied ? "not-allowed" : "audio-capture", message);
    }
  }

  stop(): void {
    const options = this.activeOptions;
    this.cleanupResources();
    options?.onEnd();
  }

  dispose(): void {
    this.cleanupResources();
  }

  private cleanupResources(): void {
    if (this.diagnostics.queueLength || this.diagnostics.recording) this.diagnostics.outcome = "cancelled";
    this.abortController?.abort();
    this.abortController = null;
    this.manualFinish = null;
    this.diagnostics.recording = false;
    this.diagnostics.queueLength = 0;
    this.diagnostics.rms = null;
    this.diagnostics.peak = null;
    if (this.processor) this.processor.onaudioprocess = null;
    this.processor?.disconnect();
    this.source?.disconnect();
    this.sinkGain?.disconnect();
    this.processor = null;
    this.source = null;
    this.sinkGain = null;
    this.stream?.getTracks().forEach((track) => { track.onended = null; track.stop(); });
    this.stream = null;
    if (this.context) {
      void this.context.close().catch(() => undefined);
      this.context = null;
      this.diagnostics.audioContextState = "closed";
    }
    this.activeOptions = null;
  }
}
