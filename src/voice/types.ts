export type VoiceEngineState =
  | "idle"
  | "requesting_permission"
  | "listening"
  | "hearing"
  | "processing"
  | "updating"
  | "awaiting_clarification"
  | "speaking"
  | "reconnecting"
  | "stopped"
  | "error";

export type VoiceInteractionContext =
  | "CART_BILLING"
  | "CHECKOUT_REVIEW"
  | "CHECKOUT_CONFIRMATION"
  | "SALE_COMPLETED";

export type SpeechLocale = "en-IN" | "hi-IN";
export type VoiceLanguageMode = "hi" | "en" | "hinglish";
export type FeedbackMode = "silent" | "essential" | "conversational";

export type SpeechErrorCode =
  | "unsupported"
  | "not-allowed"
  | "service-not-allowed"
  | "audio-capture"
  | "language-not-supported"
  | "no-speech"
  | "network"
  | "aborted"
  | "unknown";

export type PhraseBiasingResult = "inactive" | "applied" | "unsupported" | "rejected_fallback";

export type SpeechDispatchStatus = "idle" | "dispatching" | "accepted" | "rejected" | "error";

export type TranscriptProvenance =
  | "finalized"
  | "operator_confirmed_interim"
  | "operator_selected_alternative";

export type RecoveredInterimReason =
  | "interim_stall_timeout"
  | "speech_end_flush"
  | "onend_interim_flush";

const EXECUTABLE_PROVENANCE = new Set<string>([
  "finalized",
  "operator_confirmed_interim",
  "operator_selected_alternative",
]);

export function isExecutableProvenance(provenance: unknown): provenance is TranscriptProvenance {
  return typeof provenance === "string" && EXECUTABLE_PROVENANCE.has(provenance);
}

export interface SpeechLifecycleDiagnostics {
  startRequestedCount: number;
  actualLocale: SpeechLocale;
  instanceGeneration: number;
  onstartCount: number;
  onaudiostartCount: number;
  onsoundstartCount: number;
  onspeechstartCount: number;
  onendCount: number;
  interimEventCount: number;
  finalEventCount: number;
  lastFinalizedTranscript: string;
  lastDispatchStatus: SpeechDispatchStatus;
  lastDispatchProvenance: TranscriptProvenance | null;
  bufferedFragment: string | null;
  lastRejectedReason: string | null;
  feedbackState: "idle" | "speaking";
  lastRestartReason: string | null;
  intendedListening: boolean;
  recognitionActive: boolean;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  restartCount: number;
  terminationReason: string | null;
  phraseBiasingSupported: boolean;
  phraseBiasingActive: boolean;
  phraseBiasingResult: PhraseBiasingResult;
  interactionContext: VoiceInteractionContext;
  interactionContextReady: boolean;
}

export interface SpeechAlternative {
  text: string;
  confidence?: number;
}

export interface SpeechEvent {
  sessionId: string;
  utteranceId: string;
  text: string;
  final: boolean;
  alternatives?: SpeechAlternative[];
  lowConfidenceNumeric?: boolean;
  asrLatencyMs?: number;
}

export interface SpeechPhraseHint {
  phrase: string;
  boost?: number;
}

export interface SpeechStartOptions {
  sessionId: string;
  locale: SpeechLocale;
  languageMode?: VoiceLanguageMode;
  maxAlternatives?: number;
  phraseHints?: readonly SpeechPhraseHint[];
  onStart: () => void;
  onAudioStart?: () => void;
  onSoundStart?: () => void;
  onSpeechStart?: () => void;
  onSpeechEnd?: () => void;
  onLifecycleEvent?: (event: {
    kind: "start_requested" | "phrase_biasing" | "raw_error";
    instanceGeneration?: number;
    phraseBiasingActive?: boolean;
    phraseBiasingResult?: PhraseBiasingResult;
    rawError?: string;
    rawMessage?: string;
  }) => void;
  onUtteranceError?: (message: string) => void;
  onEvent: (event: SpeechEvent) => void;
  onError: (code: SpeechErrorCode, message: string) => void;
  onEnd: () => void;
}

export interface SpeechCapabilities {
  providerName: string;
  speechSupported: boolean;
  maxAlternativesSupported: boolean;
  audioTrackStartSupported: boolean;
  continuousSupported: boolean;
  phraseBiasingSupported?: boolean;
}

export interface SpeechProvider {
  isSupported(): boolean;
  getCapabilities?(): SpeechCapabilities;
  setLanguageMode?(mode: VoiceLanguageMode): void;
  start(options: SpeechStartOptions): Promise<void>;
  stop(): void;
  dispose(): void;
}

export interface FeedbackSpeakOptions {
  locale: SpeechLocale;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: () => void;
}

export interface FeedbackProvider {
  isSupported(): boolean;
  speak(text: string, options: FeedbackSpeakOptions): void;
  playTone?(kind: "ack" | "clarify"): void;
  cancel(): void;
}
