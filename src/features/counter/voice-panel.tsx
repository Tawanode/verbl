"use client";

import { useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Edit3,
  Loader2,
  Mic,
  MicOff,
  Send,
  SlidersHorizontal,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { AudioSignalSnapshot } from "@/voice/audio-diagnostics";
import type { VoiceControllerSnapshot } from "@/voice/session-controller";
import type { FeedbackMode, VoiceEngineState } from "@/voice/types";
import type { AsrProviderKind } from "@/voice/switchable-provider";
import type { CommandDisplay, SpeechServiceInfo, TranscriptEntry } from "./use-counter-workspace";
import type { WhisperDiagnostics } from "@/voice/faster-whisper-provider";
import { MicShortcutHint } from "./mic-shortcut-hint";
import { RecoveredInterimBanner } from "./recovered-interim-banner";

interface VoicePanelProps {
  storeId: string;
  ready: boolean;
  voice: VoiceControllerSnapshot;
  asrMode: AsrProviderKind;
  speechService: SpeechServiceInfo | null;
  whisper: Readonly<WhisperDiagnostics> | null;
  onFinishRecording: () => void;
  audioSignal: AudioSignalSnapshot;
  busy: boolean;
  textDraft: string;
  command: CommandDisplay | null;
  commandError: string | null;
  history: TranscriptEntry[];
  onTextDraftChange: (value: string) => void;
  onSubmitText: (overrideText?: string) => Promise<void>;
  onToggleListening: () => void;
  onSetFeedbackMode: (mode: FeedbackMode) => void;
  onSetAsrMode: (mode: AsrProviderKind) => void;
  onInterruptFeedback: () => void;
  onPickAlternative: (text: string) => void;
  onConfirmRecoveredInterim?: () => void;
  onDismissRecoveredInterim?: () => void;
  onStartMicTest: () => void;
  onStopMicTest: () => void;
  onSelectAudioDevice: (deviceId: string) => void;
}

const STATE_DISPLAY: Record<
  VoiceEngineState,
  { label: string; tone: "neutral" | "active" | "warning" | "danger" | "info" }
> = {
  idle: { label: "Ready", tone: "neutral" },
  requesting_permission: { label: "Connecting…", tone: "info" },
  listening: { label: "Listening", tone: "active" },
  hearing: { label: "Hearing you…", tone: "active" },
  processing: { label: "Understanding…", tone: "info" },
  updating: { label: "Updating order…", tone: "info" },
  awaiting_clarification: { label: "Awaiting your reply", tone: "warning" },
  speaking: { label: "Speaking", tone: "info" },
  reconnecting: { label: "Reconnecting…", tone: "warning" },
  stopped: { label: "Microphone off", tone: "neutral" },
  error: { label: "Microphone unavailable", tone: "danger" },
};

const TONE_CLASSES: Record<"neutral" | "active" | "warning" | "danger" | "info", string> = {
  neutral: "border-border bg-surface-muted text-foreground",
  active: "border-foreground bg-primary text-primary-foreground",
  warning: "border-[#D97706]/40 bg-warning-bg text-warning",
  danger: "border-danger/40 bg-danger-bg text-danger",
  info: "border-info/30 bg-info-bg text-info",
};

const PROFILE_EXAMPLES: Record<string, string[]> = {
  sweets: [
    "साढ़े सात सौ ग्राम काजू कतली",
    "750 gram kaju katli, adha kilo motichoor laddu aur chhe samose",
    "bill banao",
  ],
  grocery: [
    "do Good Day",
    "do kilo chawal aur teen Maggi chaudah wale",
    "Maggi teen nahi chaar kar do",
  ],
};

export function VoicePanel({
  storeId,
  ready,
  voice,
  asrMode,
  speechService,
  whisper,
  onFinishRecording,
  audioSignal,
  busy,
  textDraft,
  command,
  commandError,
  history,
  onTextDraftChange,
  onSubmitText,
  onToggleListening,
  onSetFeedbackMode,
  onSetAsrMode,
  onInterruptFeedback,
  onPickAlternative,
  onConfirmRecoveredInterim,
  onDismissRecoveredInterim,
  onStartMicTest,
  onStopMicTest,
  onSelectAudioDevice,
}: VoicePanelProps) {
  const [micSettingsOpen, setMicSettingsOpen] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const textInputRef = useRef<HTMLInputElement | null>(null);

  const status = STATE_DISPLAY[voice.state];
  const isListening = voice.state === "listening" || voice.state === "hearing";
  const isProcessing = voice.state === "processing" || voice.state === "updating" || busy;
  const examples = PROFILE_EXAMPLES[storeId] ?? PROFILE_EXAMPLES.sweets;
  const lastFinalText = command?.text ?? "";
  const capture = asrMode === "whisper" ? whisper : null;

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || isProcessing || !textDraft.trim()) return;
    void onSubmitText();
  };

  const handleEditHeard = () => {
    if (!lastFinalText) return;
    onTextDraftChange(lastFinalText);
    textInputRef.current?.focus();
  };

  const captureActive = capture?.audioContextState === "running" && voice.intendedListening;
  const rms = captureActive ? capture.rms ?? 0 : audioSignal.rms;
  const meterPercent = Math.min(100, Math.round(rms * 320));

  return (
    <aside
      aria-label="Voice assistant and command input"
      className="no-print flex w-full shrink-0 flex-col justify-between gap-4 border-t border-border bg-surface p-4 lg:w-[376px] lg:border-l lg:border-t-0 lg:p-5 xl:w-[408px]"
    >
      <div className="space-y-3.5">
        {/* Status & feedback mode selector */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            role="status"
            aria-live="polite"
            className={`inline-flex items-center gap-1.5 rounded-control border px-2.5 py-1 text-xs font-semibold ${TONE_CLASSES[status.tone]}`}
          >
            {voice.state === "error" && <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />}
            {(voice.state === "processing" || voice.state === "reconnecting") && (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            )}
            {isListening && <Mic className="h-3.5 w-3.5" aria-hidden="true" />}
            {voice.state === "idle" && <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-hidden="true" />}
            <span>{status.label}</span>
          </span>

          <div className="flex items-center gap-1.5">
            {voice.state === "speaking" ? (
              <button
                type="button"
                onClick={onInterruptFeedback}
                className="inline-flex min-h-9 items-center gap-1 rounded-control border border-foreground bg-foreground px-2.5 text-xs font-medium text-surface"
              >
                <Square className="h-3 w-3" aria-hidden="true" />
                <span>Stop speaking</span>
              </button>
            ) : (
              <div
                role="group"
                aria-label="Spoken feedback mode"
                className="inline-flex rounded-control border border-border bg-surface-muted p-0.5 text-[11px]"
              >
                {(
                  [
                    { id: "essential", label: "Essential" },
                    { id: "silent", label: "Silent" },
                    { id: "conversational", label: "Voice" },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={voice.feedbackMode === m.id}
                    onClick={() => onSetFeedbackMode(m.id)}
                    className={`min-h-8 rounded-[6px] px-2 font-medium transition-colors ${
                      voice.feedbackMode === m.id
                        ? "bg-surface text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {m.id === "silent" ? (
                      <span className="inline-flex items-center gap-1">
                        <VolumeX className="h-3 w-3" aria-hidden="true" />
                        <span>{m.label}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        {m.id === "conversational" && <Volume2 className="h-3 w-3" aria-hidden="true" />}
                        <span>{m.label}</span>
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Signature microphone stage */}
        <div className="flex flex-col items-center rounded-panel border border-border bg-background px-4 py-5 text-center">
          <div className="relative flex items-center justify-center">
            {isListening && (
              <span
                aria-hidden="true"
                className="animate-verbl-ring absolute -inset-2 rounded-full border-2 border-primary"
              />
            )}
            <button
              type="button"
              disabled={!ready}
              onClick={onToggleListening}
              aria-pressed={voice.intendedListening}
              aria-label={voice.intendedListening ? "Stop listening" : "Start listening"}
              className={`relative inline-flex h-20 w-20 items-center justify-center rounded-full border-2 transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:h-24 sm:w-24 ${
                isListening
                  ? "border-foreground bg-primary text-primary-foreground"
                  : voice.intendedListening
                    ? "border-foreground bg-foreground text-surface"
                    : "border-control-border bg-surface text-foreground hover:border-foreground hover:bg-surface-muted"
              }`}
            >
              {voice.intendedListening ? (
                <Mic className="h-8 w-8" aria-hidden="true" />
              ) : voice.state === "error" || !voice.supported ? (
                <MicOff className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
              ) : (
                <Mic className="h-8 w-8" aria-hidden="true" />
              )}
            </button>
          </div>

          <p className="mt-3 text-sm font-semibold text-foreground">
            {voice.intendedListening
              ? voice.speechDetected
                ? "Speech detected — keep speaking"
                : "Continuous session active — tap to stop"
              : voice.supported
                ? "Tap to start voice billing"
                : "Speech unavailable — use text input"}
          </p>

          {voice.supported && (
            <MicShortcutHint active={voice.intendedListening} className="mt-1.5 justify-center" />
          )}

          {/* Truthful signal/activity indicator */}
          {audioSignal.active || captureActive ? (
            <div className="mt-2.5 w-full max-w-[200px] space-y-1">
              <div className="h-2 w-full overflow-hidden rounded-full bg-border">
                <div
                  className={`h-full transition-all duration-75 ${
                    (captureActive ? (capture.peak ?? 0) >= 0.98 : audioSignal.clipping) ? "bg-danger" : "bg-foreground"
                  }`}
                  style={{ width: `${meterPercent}%` }}
                />
              </div>
              <p className="tabular-nums text-[10px] text-muted-foreground">
                Live signal: {Math.max(-96, Math.round(20 * Math.log10(rms)))} dBFS
              </p>
            </div>
          ) : (
            <div
              className="mt-2.5 flex h-5 items-center justify-center gap-1"
              aria-label={isListening ? "Listening state indicator active" : "Listening state indicator idle"}
            >
              {[0, 1, 2, 3, 4].map((bar) => (
                <span
                  key={bar}
                  style={isListening ? { animationDelay: `${bar * 120}ms` } : undefined}
                  className={`w-1 rounded-full transition-colors ${
                    isListening ? "animate-verbl-bar h-4 bg-foreground" : "h-1.5 bg-border"
                  }`}
                />
              ))}
            </div>
          )}

          <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
            {voice.languageMode === "en"
              ? "English (en-IN)"
              : voice.languageMode === "hi"
                ? "Hindi (hi-IN)"
                : "Hinglish mode (STT: hi-IN)"}{" "}
            ·{" "}
            {asrMode === "whisper"
              ? "Local Faster Whisper (in-memory VAD)"
              : "Browser STT (single locale/session; may use vendor services)"}
          </p>

          {speechService?.available && (
            <div
              role="group"
              aria-label="Speech recognition provider"
              className="mt-2 inline-flex rounded-control border border-border bg-surface-muted p-0.5 text-[11px]"
            >
              {(
                [
                  { id: "browser", label: "Browser STT" },
                  { id: "whisper", label: "Local Whisper" },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={asrMode === p.id}
                  disabled={voice.intendedListening}
                  onClick={() => onSetAsrMode(p.id)}
                  className={`min-h-7 rounded-[6px] px-2 font-medium transition-colors ${
                    asrMode === p.id
                      ? "bg-surface text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Alternative conflict resolution prompt */}
        {voice.conflictAlternatives.length > 1 && (
          <div className="space-y-2 rounded-card border border-[#D97706]/45 bg-warning-bg p-3">
            <p className="text-xs font-semibold text-warning">
              Multiple speech interpretations matched — confirm what you said:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {voice.conflictAlternatives.map((alt) => (
                <button
                  key={alt.text}
                  type="button"
                  disabled={!ready || isProcessing}
                  onClick={() => onPickAlternative(alt.text)}
                  className="min-h-9 rounded-control border border-control-border bg-surface px-2.5 text-xs font-medium text-foreground hover:bg-primary/25 disabled:opacity-50"
                >
                  {alt.text}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Live transcript, editable recovery & server acknowledgement */}
        <div className="space-y-2 rounded-card border border-border bg-background p-3.5">
          {voice.interimTranscript ? (
            <p className="text-xs italic text-muted-foreground" aria-live="off">
              Hearing… {voice.interimTranscript}
            </p>
          ) : voice.diagnostics.bufferedFragment ? (
            <p className="text-xs italic text-muted-foreground" aria-live="off">
              Waiting for continuation… {voice.diagnostics.bufferedFragment}
            </p>
          ) : null}

          <RecoveredInterimBanner
            transcript={voice.recoveredInterimTranscript}
            disabled={!ready || isProcessing}
            onConfirm={onConfirmRecoveredInterim}
            onDismiss={onDismissRecoveredInterim}
          />

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Heard
              </p>
              {lastFinalText && (
                <button
                  type="button"
                  onClick={handleEditHeard}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                >
                  <Edit3 className="h-3 w-3" aria-hidden="true" />
                  <span>Edit & resend</span>
                </button>
              )}
            </div>
            <p className="min-h-5 text-sm text-foreground">
              {lastFinalText || <span className="text-muted-foreground">{command?.source === "touch" ? "Manual cart action" : "No command yet."}</span>}
            </p>
            {command?.normalized &&
              lastFinalText &&
              command.normalized.trim().toLowerCase() !== lastFinalText.trim().toLowerCase() && (
                <p className="text-xs text-muted-foreground">
                  Interpreted:{" "}
                  <span className="font-medium text-foreground">{command.normalized}</span>
                </p>
              )}
          </div>

          <div className="border-t border-border pt-2" aria-live="polite">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Verbl
            </p>
            <p className="min-h-5 text-sm font-medium text-foreground">
              {!ready ? (
                <span className="font-normal text-muted-foreground">Loading cart…</span>
              ) : (
                command?.feedback || (
                  <span className="font-normal text-muted-foreground">
                    {command?.status === "sending" ? "Processing command…" : "Ready for your order."}
                  </span>
                )
              )}
            </p>
          </div>

          {(voice.errorMessage || commandError) && (
            <div
              role="alert"
              className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-control border border-danger/35 bg-danger-bg px-3 py-2 text-xs font-medium text-danger"
            >
              <span>{commandError ?? voice.errorMessage}</span>
              {voice.errorMessage && !voice.intendedListening && voice.supported && (
                <button
                  type="button"
                  onClick={onToggleListening}
                  className="rounded border border-danger/40 bg-surface px-2 py-1 text-[11px] font-semibold text-foreground"
                >
                  Retry mic
                </button>
              )}
            </div>
          )}
        </div>

        {/* Collapsible Microphone Setup & Signal Test */}
        <div className="rounded-card border border-border bg-background">
          <button
            type="button"
            aria-expanded={micSettingsOpen}
            onClick={() => setMicSettingsOpen((v) => !v)}
            className="flex min-h-10 w-full items-center justify-between px-3 text-xs font-semibold text-foreground"
          >
            <span className="inline-flex items-center gap-1.5">
              <SlidersHorizontal className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Microphone setup & signal check</span>
            </span>
            <ChevronDown
              className={`h-4 w-4 text-muted-foreground transition-transform ${micSettingsOpen ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </button>

          {micSettingsOpen && (
            <div className="space-y-2.5 border-t border-border p-3 text-xs">
              <div className="flex items-center justify-between text-muted-foreground">
                <span>Permission: <strong className="text-foreground">{captureActive ? "granted" : audioSignal.permission}</strong></span>
                <button
                  type="button"
                  onClick={audioSignal.active ? onStopMicTest : onStartMicTest}
                  disabled={voice.intendedListening}
                  className="min-h-8 rounded-control border border-control-border bg-surface px-2.5 text-xs font-medium text-foreground hover:bg-surface-muted"
                >
                  {audioSignal.active ? "Stop test" : "Test microphone"}
                </button>
              </div>

              {audioSignal.devices.length > 0 && (
                <label className="block space-y-1">
                  <span className="text-muted-foreground">Input device for Local Whisper and microphone test</span>
                  <select
                    value={audioSignal.selectedDeviceId}
                    disabled={voice.intendedListening}
                    onChange={(e) => onSelectAudioDevice(e.target.value)}
                    className="min-h-9 w-full rounded-control border border-control-border bg-surface px-2 text-xs text-foreground"
                  >
                    <option value="">System default</option>
                    {audioSignal.devices.filter((d) => d.deviceId).map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label} {d.isDefault ? "(Default)" : ""}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {audioSignal.lowSignal && (
                <p className="rounded-control border border-[#D97706]/40 bg-warning-bg px-2.5 py-1.5 text-[11px] text-warning">
                  Low microphone signal detected. Move closer to the mic or raise OS input volume.
                </p>
              )}
              {audioSignal.clipping && (
                <p className="rounded-control border border-danger/40 bg-danger-bg px-2.5 py-1.5 text-[11px] text-danger">
                  Audio clipping detected. Lower microphone gain slightly to avoid distortion.
                </p>
              )}
              {audioSignal.error && (
                <p className="text-[11px] text-danger">{audioSignal.error}</p>
              )}

              <p className="text-[11px] leading-snug text-muted-foreground">
                Microphone test settings: echo cancellation {String(audioSignal.appliedConstraints.echoCancellation ?? "—")}, noise suppression {String(audioSignal.appliedConstraints.noiseSuppression ?? "—")}, automatic gain {String(audioSignal.appliedConstraints.autoGainControl ?? "—")}.
                {" "}Standard Web Speech API captures via the OS default microphone independently of this test stream.
              </p>
            </div>
          )}
        </div>

        {/* Collapsible Developer Diagnostics (disabled by default, transient only) */}
        <div className="rounded-card border border-border bg-background">
          <button
            type="button"
            aria-expanded={diagnosticsOpen}
            onClick={() => setDiagnosticsOpen((v) => !v)}
            className="flex min-h-10 w-full items-center justify-between px-3 text-xs font-semibold text-foreground"
          >
            <span className="inline-flex items-center gap-1.5">
              <Activity className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Speech diagnostics (dev)</span>
            </span>
            <ChevronDown
              className={`h-4 w-4 text-muted-foreground transition-transform ${diagnosticsOpen ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </button>

          {diagnosticsOpen && (
            <dl className="space-y-1 border-t border-border p-3 font-mono text-[11px] text-muted-foreground">
              <div>Provider: <span className="text-foreground">{voice.capabilities.providerName}</span></div>
              <div>Locale: <span className="text-foreground">{voice.diagnostics.actualLocale}</span> ({voice.languageMode}) · gen {voice.diagnostics.instanceGeneration}</div>
              <div>State: <span className="text-foreground">{voice.state}</span> · feedback: {voice.diagnostics.feedbackState} · intended: {String(voice.diagnostics.intendedListening)} · active: {String(voice.diagnostics.recognitionActive)}</div>
              <div>Audio/Speech: {String(voice.audioDetected)} / {String(voice.speechDetected)}</div>
              <div>Events: interim {voice.diagnostics.interimEventCount} · final {voice.diagnostics.finalEventCount}</div>
              <div>Last finalized: <span className="text-foreground">{voice.diagnostics.lastFinalizedTranscript || "—"}</span></div>
              <div>Buffered fragment: {voice.diagnostics.bufferedFragment ?? "none"}</div>
              <div>Dispatch: <span className="text-foreground">{voice.diagnostics.lastDispatchStatus}</span> · {command?.elapsedMs ?? "—"} ms{voice.diagnostics.lastRejectedReason ? ` · rejected: ${voice.diagnostics.lastRejectedReason}` : ""}</div>
              <div>Restarts: {voice.diagnostics.restartCount} · reason: {voice.diagnostics.lastRestartReason ?? "—"}</div>
              {command && <div className="break-all">ID {command.id} · generation {command.generation ?? "—"} · utterance {command.utteranceId ?? "—"} · cart version {command.version ?? "—"}</div>}
              {command?.normalized && <div>Normalized command: {command.normalized}</div>}
              <div>Error code: {voice.errorCategory ?? "none"}{voice.diagnostics.lastErrorCode ? ` (raw: ${voice.diagnostics.lastErrorCode}${voice.diagnostics.lastErrorMessage ? ` — ${voice.diagnostics.lastErrorMessage}` : ""})` : ""}</div>
              <div>Lifecycle: starts {voice.diagnostics.startRequestedCount} · onstart {voice.diagnostics.onstartCount} · audio {voice.diagnostics.onaudiostartCount} · sound {voice.diagnostics.onsoundstartCount} · speech {voice.diagnostics.onspeechstartCount} · onend {voice.diagnostics.onendCount}</div>
              <div>Context: {voice.diagnostics.interactionContext} (ready: {String(voice.diagnostics.interactionContextReady)}) · term: {voice.diagnostics.terminationReason ?? "—"}</div>
              <div>Phrase biasing: supported={String(voice.diagnostics.phraseBiasingSupported)} · active={String(voice.diagnostics.phraseBiasingActive)} · {voice.diagnostics.phraseBiasingResult}</div>
              {asrMode === "whisper" && <>
                <div>Loaded model: {speechService?.modelLoaded ? speechService.model : "pending"} · {speechService?.device ?? "—"} · {speechService?.computeType ?? "—"}</div>
                <div>Capture: {capture?.audioContextState ?? "idle"} · {capture?.deviceLabel || "—"} · track {capture?.sampleRate ?? "—"} Hz · context {capture?.contextSampleRate ?? "—"} Hz</div>
                <div>Echo cancellation / noise suppression / auto gain: {[capture?.echoCancellation, capture?.noiseSuppression, capture?.autoGainControl].map(v => String(v ?? "—")).join(" / ")}</div>
                <div>RMS / peak: {capture?.rms?.toFixed(4) ?? "—"} / {capture?.peak?.toFixed(4) ?? "—"}</div>
                <div>Noise floor / onset / offset: {[capture?.noiseFloor, capture?.onsetThreshold, capture?.offsetThreshold].map(v => v?.toFixed(4) ?? "—").join(" / ")}</div>
                <div>Finalized: {capture?.lastDurationMs ?? "—"} ms · {capture?.lastRequestBytes ?? "—"} bytes · queue {capture?.queueLength ?? 0}</div>
                <div>HTTP {capture?.lastHttpStatus ?? "—"} · queue wait {capture?.queueWaitMs ?? "—"} ms · request {capture?.requestMs ?? "—"} ms · inference {capture?.inferenceMs ?? "—"} ms</div>
                <div>Primary: {capture?.primaryTranscript || "—"}</div>
                {capture?.secondaryTranscript && <div>Secondary: {capture.secondaryTranscript}</div>}
                <div className="break-all">Session {capture?.sessionId ?? "—"} · utterance {capture?.utteranceId ?? "—"} · {capture?.finalizedAt ?? "—"}</div>
                <div>Final events: {capture?.finalEventCount ?? 0} · {capture?.outcome ?? "idle"}</div>
                {capture?.lastError && <div>Last capture error: {capture.lastError}</div>}
                <button type="button" disabled={!captureActive} onClick={onFinishRecording}
                  className="min-h-8 rounded-control border border-control-border px-2 disabled:opacity-50">Finish recording now</button>
              </>}
              {voice.lastAlternatives.length > 0 && (
                <div>
                  Alts:{" "}
                  {voice.lastAlternatives
                    .map((a) => `${a.text}${a.confidence !== undefined ? ` (${a.confidence.toFixed(2)})` : ""}`)
                    .join(" | ")}
                </div>
              )}
            </dl>
          )}
        </div>

        {/* Recent session log (in-memory only) */}
        {history.length > 1 && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Recent commands
            </p>
            <ul className="max-h-24 space-y-1 overflow-y-auto text-xs">
              {history.slice(1, 4).map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-center justify-between gap-2 rounded-control bg-surface-muted px-2.5 py-1.5"
                >
                  <span className="truncate font-medium text-foreground">{entry.text}</span>
                  <span className="shrink-0 text-[10px] uppercase text-muted-foreground">
                    {entry.source}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Text command fallback + sample chips */}
      <div className="space-y-3 border-t border-border pt-4">
        <form onSubmit={handleFormSubmit} className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="text-command-input" className="text-xs font-semibold text-foreground">
              Type a command
            </label>
            <span className="tabular-nums text-[11px] text-muted-foreground">
              {textDraft.length}/500
            </span>
          </div>
          <div className="flex gap-2">
            <input
              ref={textInputRef}
              id="text-command-input"
              type="text"
              maxLength={500}
              value={textDraft}
              onChange={(e) => onTextDraftChange(e.target.value)}
              placeholder="Type a billing command…"
              className="min-h-11 min-w-0 flex-1 rounded-control border border-control-border bg-surface px-3 text-sm text-foreground"
            />
            <button
              type="submit"
              disabled={!ready || isProcessing || !textDraft.trim()}
              aria-label="Send text command"
              title={!ready ? "Loading cart…" : undefined}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-control bg-foreground px-3.5 text-sm font-medium text-surface transition-colors hover:bg-[#252C25] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isProcessing ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </form>

        <div className="space-y-1.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            Sample text commands (same parser as speech):
          </p>
          <div className="flex flex-wrap gap-1.5">
            {examples.map((sample) => (
              <button
                key={sample}
                type="button"
                disabled={!ready || isProcessing}
                onClick={() => void onSubmitText(sample)}
                className="min-h-9 rounded-control border border-border bg-surface-muted px-2.5 py-1 text-left text-xs text-foreground transition-colors hover:border-control-border hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50"
              >
                {sample}
              </button>
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
}
