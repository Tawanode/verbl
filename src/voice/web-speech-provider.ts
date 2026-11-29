import type {
  SpeechAlternative,
  SpeechCapabilities,
  SpeechErrorCode,
  SpeechProvider,
  SpeechStartOptions,
} from "./types";

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
  confidence?: number;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: BrowserSpeechRecognitionResult;
  };
}

interface BrowserSpeechRecognitionErrorEvent {
  error: string;
  message?: string;
}

interface BrowserSpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onaudiostart?: (() => void) | null;
  onsoundstart?: (() => void) | null;
  onspeechstart?: (() => void) | null;
  onspeechend?: (() => void) | null;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionConstructor = new () => BrowserSpeechRecognitionInstance;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
    __VERBL_TEST_SPEECH_PROVIDER__?: SpeechProvider;
  }
}

function getSpeechConstructor(): SpeechRecognitionConstructor | undefined {
  if (typeof window === "undefined") return undefined;
  return window.SpeechRecognition ?? window.webkitSpeechRecognition;
}

function mapSpeechError(rawError: string): { code: SpeechErrorCode; message: string } {
  switch (rawError) {
    case "not-allowed":
      return {
        code: "not-allowed",
        message: "Microphone permission was denied. Allow access in your browser or use text input below.",
      };
    case "service-not-allowed":
      return {
        code: "service-not-allowed",
        message: "Browser speech service is blocked. Use text commands or manual entry instead.",
      };
    case "audio-capture":
      return {
        code: "audio-capture",
        message: "No working microphone was detected. Check your audio input or type your command.",
      };
    case "no-speech":
      return {
        code: "no-speech",
        message: "No speech detected yet.",
      };
    case "network":
      return {
        code: "network",
        message: "Speech service network interruption. Your cart is safe — reconnecting or use text fallback.",
      };
    case "aborted":
      return {
        code: "aborted",
        message: "Listening was stopped.",
      };
    default:
      return {
        code: "unknown",
        message: "Speech recognition ended unexpectedly. Use text input or retry.",
      };
  }
}

export class BrowserSpeechProvider implements SpeechProvider {
  private recognition: BrowserSpeechRecognitionInstance | null = null;
  private instanceSeq = 0;

  isSupported(): boolean {
    if (typeof window !== "undefined" && window.__VERBL_TEST_SPEECH_PROVIDER__) {
      return window.__VERBL_TEST_SPEECH_PROVIDER__.isSupported();
    }
    return Boolean(getSpeechConstructor());
  }

  getCapabilities(): SpeechCapabilities {
    if (typeof window !== "undefined" && window.__VERBL_TEST_SPEECH_PROVIDER__?.getCapabilities) {
      return window.__VERBL_TEST_SPEECH_PROVIDER__.getCapabilities();
    }
    const Ctor = getSpeechConstructor();
    return {
      providerName: Ctor
        ? typeof window !== "undefined" && window.SpeechRecognition
          ? "Web Speech API (SpeechRecognition)"
          : "Web Speech API (webkitSpeechRecognition)"
        : "Unavailable",
      speechSupported: Boolean(Ctor),
      maxAlternativesSupported: Boolean(Ctor),
      audioTrackStartSupported: Boolean(Ctor && Ctor.prototype?.start?.length >= 1),
      continuousSupported: Boolean(Ctor),
    };
  }

  async start(options: SpeechStartOptions): Promise<void> {
    if (typeof window !== "undefined" && window.__VERBL_TEST_SPEECH_PROVIDER__) {
      return window.__VERBL_TEST_SPEECH_PROVIDER__.start(options);
    }

    const Ctor = getSpeechConstructor();
    if (!Ctor) {
      options.onError(
        "unsupported",
        "Speech recognition is not supported in this browser. Use Chrome or Edge, or type commands below.",
      );
      return;
    }

    this.dispose();
    const seq = ++this.instanceSeq;
    const instance = new Ctor();
    instance.continuous = true;
    instance.interimResults = true;
    instance.maxAlternatives = options.maxAlternatives ?? 3;
    instance.lang = options.locale;

    instance.onstart = () => {
      if (this.recognition !== instance) return;
      options.onStart();
    };

    instance.onaudiostart = () => {
      if (this.recognition !== instance) return;
      options.onAudioStart?.();
    };

    instance.onsoundstart = () => {
      if (this.recognition !== instance) return;
      options.onAudioStart?.();
    };

    instance.onspeechstart = () => {
      if (this.recognition !== instance) return;
      options.onSpeechStart?.();
    };

    instance.onspeechend = () => {
      if (this.recognition !== instance) return;
      options.onSpeechEnd?.();
    };

    instance.onresult = (event) => {
      if (this.recognition !== instance) return;
      let interimBuffer = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const primary = result[0]?.transcript ?? "";
        if (!primary) continue;
        if (result.isFinal) {
          const alternatives: SpeechAlternative[] = [];
          const count = Math.min(result.length || 1, options.maxAlternatives ?? 3);
          for (let a = 0; a < count; a += 1) {
            const alt = result[a];
            if (alt?.transcript?.trim()) {
              alternatives.push({
                text: alt.transcript.trim(),
                ...(typeof alt.confidence === "number" ? { confidence: alt.confidence } : {}),
              });
            }
          }
          options.onEvent({
            sessionId: options.sessionId,
            utteranceId: `${options.sessionId}-${seq}-${i}`,
            text: primary,
            final: true,
            alternatives,
          });
        } else {
          interimBuffer += (interimBuffer ? " " : "") + primary;
        }
      }
      if (interimBuffer) {
        options.onEvent({
          sessionId: options.sessionId,
          utteranceId: `${options.sessionId}-${seq}-interim`,
          text: interimBuffer,
          final: false,
        });
      }
    };

    instance.onerror = (event) => {
      if (this.recognition !== instance) return;
      const mapped = mapSpeechError(event.error);
      options.onError(mapped.code, mapped.message);
    };

    instance.onend = () => {
      if (this.recognition !== instance) return;
      this.recognition = null;
      options.onEnd();
    };

    this.recognition = instance;
    try {
      instance.start();
    } catch {
      this.recognition = null;
      options.onError(
        "unknown",
        "Could not start microphone recognition. Check permissions or type commands below.",
      );
    }
  }

  stop(): void {
    if (typeof window !== "undefined" && window.__VERBL_TEST_SPEECH_PROVIDER__) {
      window.__VERBL_TEST_SPEECH_PROVIDER__.stop();
      return;
    }
    const instance = this.recognition;
    if (!instance) return;
    try {
      instance.stop();
    } catch {
      this.dispose();
    }
  }

  dispose(): void {
    if (typeof window !== "undefined" && window.__VERBL_TEST_SPEECH_PROVIDER__) {
      window.__VERBL_TEST_SPEECH_PROVIDER__.dispose();
      return;
    }
    const instance = this.recognition;
    this.recognition = null;
    if (!instance) return;
    instance.onstart = null;
    instance.onaudiostart = null;
    instance.onsoundstart = null;
    instance.onspeechstart = null;
    instance.onspeechend = null;
    instance.onresult = null;
    instance.onerror = null;
    instance.onend = null;
    try {
      instance.abort();
    } catch {
      // Ignore browser cleanup errors on already-ended instances.
    }
  }
}
