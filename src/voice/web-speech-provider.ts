import type { CatalogueEntry } from "../application/repositories";
import type {
  SpeechAlternative,
  SpeechCapabilities,
  SpeechErrorCode,
  SpeechPhraseHint,
  SpeechProvider,
  SpeechStartOptions,
} from "./types";

interface BrowserSpeechRecognitionPhraseCtor {
  new (phrase: string, boost?: number): unknown;
}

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
  phrases?: unknown[];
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
    SpeechRecognitionPhrase?: BrowserSpeechRecognitionPhraseCtor;
    __VERBL_TEST_SPEECH_PROVIDER__?: SpeechProvider;
  }
}

export function buildCatalogueRecognitionHints(
  catalogue: readonly CatalogueEntry[],
  locale: "en-IN" | "hi-IN" = "en-IN",
  maxHints = 24,
): SpeechPhraseHint[] {
  const hints: SpeechPhraseHint[] = [];
  const seen = new Set<string>();
  const addHint = (raw: string, boost: number) => {
    if (hints.length >= maxHints) return;
    const cleaned = raw.trim().replace(/\s+/g, " ");
    if (cleaned.length < 3 || cleaned.length > 48) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    hints.push({ phrase: cleaned, boost });
  };

  for (const entry of catalogue) {
    addHint(entry.name, 4);
    if (entry.label !== entry.name) addHint(entry.label, 3.5);
  }
  for (const entry of catalogue) {
    if (hints.length >= maxHints) break;
    for (const alias of entry.aliases) {
      const hasDev = /[\u0900-\u097F]/u.test(alias.alias);
      if (locale === "en-IN" && hasDev) continue;
      addHint(alias.alias, 3);
      if (hints.length >= maxHints) break;
    }
  }
  return hints;
}

function getSpeechPhraseConstructor(): BrowserSpeechRecognitionPhraseCtor | undefined {
  if (typeof window === "undefined") return undefined;
  return typeof window.SpeechRecognitionPhrase === "function"
    ? window.SpeechRecognitionPhrase
    : undefined;
}

function applyContextualPhraseHints(
  instance: BrowserSpeechRecognitionInstance,
  hints: readonly SpeechPhraseHint[] | undefined,
): { active: boolean; result: "inactive" | "applied" | "unsupported" | "rejected_fallback" } {
  if (!hints || hints.length === 0) {
    return { active: false, result: "inactive" };
  }
  const PhraseCtor = getSpeechPhraseConstructor();
  if (!PhraseCtor || !("phrases" in instance)) {
    return { active: false, result: "unsupported" };
  }
  try {
    const built = hints
      .slice(0, 24)
      .map((h) => new PhraseCtor(h.phrase, h.boost ?? 3));
    instance.phrases = built;
    return { active: true, result: "applied" };
  } catch {
    // Gracefully fall back if browser exposes WebIDL phrases without runtime support.
    return { active: false, result: "rejected_fallback" };
  }
}

function getSpeechConstructor(): SpeechRecognitionConstructor | undefined {
  if (typeof window === "undefined") return undefined;
  return window.SpeechRecognition ?? window.webkitSpeechRecognition;
}

function getTestProvider(): SpeechProvider | undefined {
  if (process.env.NODE_ENV !== "development" || process.env.NEXT_PUBLIC_VERBL_E2E !== "1") {
    return undefined;
  }
  return typeof window === "undefined" ? undefined : window.__VERBL_TEST_SPEECH_PROVIDER__;
}

function mapSpeechError(
  rawError: string,
  rawMessage?: string,
  locale?: string,
): { code: SpeechErrorCode; message: string } {
  const detail = rawMessage?.trim() ? ` (${rawMessage.trim()})` : "";
  switch (rawError) {
    case "not-allowed":
      return {
        code: "not-allowed",
        message: "Microphone permission was denied. Allow access in your browser or use text input below.",
      };
    case "service-not-allowed":
      return {
        code: "service-not-allowed",
        message: "Browser speech service is blocked or disabled. Use Chrome/Edge online speech or text commands below.",
      };
    case "audio-capture":
      return {
        code: "audio-capture",
        message: "No working microphone audio was captured. Check your Bluetooth/default mic input or type your command.",
      };
    case "language-not-supported":
      return {
        code: "language-not-supported",
        message: `Browser speech recognition does not support ${locale ?? "this language"} here. Switch language or use text commands.`,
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
        message: `Speech recognition failed (${rawError || "unknown"}${detail}). Check microphone/network or use text input.`,
      };
  }
}

export class BrowserSpeechProvider implements SpeechProvider {
  private recognition: BrowserSpeechRecognitionInstance | null = null;
  private instanceSeq = 0;

  isSupported(): boolean {
    const testProvider = getTestProvider();
    if (testProvider) return testProvider.isSupported();
    return Boolean(getSpeechConstructor());
  }

  getCapabilities(): SpeechCapabilities {
    const testProvider = getTestProvider();
    if (testProvider?.getCapabilities) return testProvider.getCapabilities();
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
      phraseBiasingSupported: Boolean(Ctor && getSpeechPhraseConstructor()),
    };
  }

  async start(options: SpeechStartOptions): Promise<void> {
    const testProvider = getTestProvider();
    if (testProvider) return testProvider.start(options);

    const Ctor = getSpeechConstructor();
    if (!Ctor) {
      options.onError(
        "unsupported",
        "Speech recognition is not supported in this browser. Use Chrome or Edge, or type commands below.",
      );
      return;
    }

    this.startInstance(Ctor, options, true);
  }

  private startInstance(
    Ctor: SpeechRecognitionConstructor,
    options: SpeechStartOptions,
    allowPhraseHints: boolean,
  ): void {
    this.dispose();
    const seq = ++this.instanceSeq;
    const instance = new Ctor();
    instance.continuous = true;
    instance.interimResults = true;
    instance.maxAlternatives = options.maxAlternatives ?? 3;
    instance.lang = options.locale;

    let startedOrCaptured = false;
    let phraseActive = false;
    const emittedFinalIndices = new Set<number>();
    let nextUnfinalizedIndex = 0;
    if (allowPhraseHints) {
      const biasing = applyContextualPhraseHints(instance, options.phraseHints);
      phraseActive = biasing.active;
      options.onLifecycleEvent?.({
        kind: "phrase_biasing",
        phraseBiasingActive: biasing.active,
        phraseBiasingResult: biasing.result,
      });
    } else {
      options.onLifecycleEvent?.({
        kind: "phrase_biasing",
        phraseBiasingActive: false,
        phraseBiasingResult: "rejected_fallback",
      });
    }

    options.onLifecycleEvent?.({
      kind: "start_requested",
      instanceGeneration: seq,
    });

    instance.onstart = () => {
      if (this.recognition !== instance) return;
      startedOrCaptured = true;
      options.onStart();
    };

    instance.onaudiostart = () => {
      if (this.recognition !== instance) return;
      startedOrCaptured = true;
      options.onAudioStart?.();
    };

    instance.onsoundstart = () => {
      if (this.recognition !== instance) return;
      startedOrCaptured = true;
      options.onSoundStart?.();
      options.onAudioStart?.();
    };

    instance.onspeechstart = () => {
      if (this.recognition !== instance) return;
      startedOrCaptured = true;
      options.onSpeechStart?.();
    };

    instance.onspeechend = () => {
      if (this.recognition !== instance) return;
      options.onSpeechEnd?.();
    };

    instance.onresult = (event) => {
      if (this.recognition !== instance) return;
      startedOrCaptured = true;
      let interimBuffer = "";
      const rawStart = typeof event.resultIndex === "number" && event.resultIndex >= 0 ? event.resultIndex : 0;
      const startIdx = Math.min(rawStart, nextUnfinalizedIndex);
      for (let i = startIdx; i < event.results.length; i += 1) {
        const result = event.results[i];
        const primary = result?.[0]?.transcript ?? "";
        if (!primary) {
          if (result?.isFinal && i === nextUnfinalizedIndex) {
            nextUnfinalizedIndex = i + 1;
          }
          continue;
        }
        if (result.isFinal) {
          if (emittedFinalIndices.has(i)) continue;
          emittedFinalIndices.add(i);
          if (i >= nextUnfinalizedIndex) {
            nextUnfinalizedIndex = i + 1;
          }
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
      options.onLifecycleEvent?.({
        kind: "raw_error",
        rawError: event.error,
        rawMessage: event.message,
      });

      if (
        phraseActive &&
        !startedOrCaptured &&
        event.error !== "not-allowed" &&
        event.error !== "service-not-allowed" &&
        event.error !== "audio-capture"
      ) {
        this.startInstance(Ctor, options, false);
        return;
      }

      const mapped = mapSpeechError(event.error, event.message, options.locale);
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
    } catch (err) {
      if (phraseActive) {
        this.startInstance(Ctor, options, false);
        return;
      }
      this.recognition = null;
      const errMsg = err instanceof Error && err.message ? err.message : "";
      options.onLifecycleEvent?.({
        kind: "raw_error",
        rawError: "start_exception",
        rawMessage: errMsg,
      });
      options.onError(
        "unknown",
        `Could not start microphone recognition${errMsg ? ` (${errMsg})` : ""}. Check permissions or type commands below.`,
      );
    }
  }

  private releaseInstance(): void {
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
      try {
        instance.stop();
      } catch {
        // Ignore browser cleanup errors on already-ended instances.
      }
    }
  }

  stop(): void {
    const testProvider = getTestProvider();
    if (testProvider) return testProvider.stop();
    this.releaseInstance();
  }

  dispose(): void {
    const testProvider = getTestProvider();
    if (testProvider) return testProvider.dispose();
    this.releaseInstance();
  }
}
