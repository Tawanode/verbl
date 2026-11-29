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

export type SpeechLocale = "en-IN" | "hi-IN";
export type VoiceLanguageMode = "hi" | "en" | "hinglish";
export type FeedbackMode = "silent" | "essential" | "conversational";

export type SpeechErrorCode =
  | "unsupported"
  | "not-allowed"
  | "service-not-allowed"
  | "audio-capture"
  | "no-speech"
  | "network"
  | "aborted"
  | "unknown";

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

export interface SpeechStartOptions {
  sessionId: string;
  locale: SpeechLocale;
  languageMode?: VoiceLanguageMode;
  maxAlternatives?: number;
  onStart: () => void;
  onAudioStart?: () => void;
  onSpeechStart?: () => void;
  onSpeechEnd?: () => void;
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
