import type { CartSnapshot } from "@/application/cart";
import type { CatalogueEntry } from "@/application/repositories";
import {
  isLikelyIncompleteFragment,
  selectBestTranscriptAlternative,
} from "@/intelligence/alternatives";
import type {
  FeedbackMode,
  FeedbackProvider,
  SpeechAlternative,
  SpeechCapabilities,
  SpeechErrorCode,
  SpeechEvent,
  SpeechLocale,
  SpeechProvider,
  VoiceEngineState,
  VoiceLanguageMode,
} from "./types";

export const MAX_VOICE_QUEUE = 5;
export const MAX_ERROR_RESTARTS = 2;
export const DEFAULT_INCOMPLETE_COALESCE_MS = 750;

const FATAL_SPEECH_ERRORS = new Set<SpeechErrorCode>([
  "unsupported",
  "not-allowed",
  "service-not-allowed",
  "audio-capture",
]);

export interface VoiceControllerSnapshot {
  state: VoiceEngineState;
  supported: boolean;
  ttsSupported: boolean;
  capabilities: SpeechCapabilities;
  feedbackMode: FeedbackMode;
  muted: boolean;
  languageMode: VoiceLanguageMode;
  locale: SpeechLocale;
  audioDetected: boolean;
  speechDetected: boolean;
  interimTranscript: string;
  lastFinalTranscript: string;
  lastAlternatives: SpeechAlternative[];
  conflictAlternatives: SpeechAlternative[];
  errorMessage: string | null;
  errorCategory: SpeechErrorCode | null;
  queueDepth: number;
  restartCount: number;
  lastLatencyMs: number | null;
  intendedListening: boolean;
}

export interface DispatchCommandInput {
  commandId: string;
  utteranceId: string;
  originalText: string;
  text: string;
  locale: SpeechLocale;
  storeId: string;
  cartId: string;
  sessionGeneration: number;
}

export interface DispatchCommandOutcome {
  accepted: boolean;
  hasPendingClarifications: boolean;
  requiresAttention?: boolean;
  feedbackText?: string;
}

export interface VoiceSessionControllerOptions {
  speechProvider: SpeechProvider;
  feedbackProvider: FeedbackProvider;
  createId?: () => string;
  incompleteCoalesceMs?: number;
  onDispatch: (input: DispatchCommandInput) => Promise<DispatchCommandOutcome>;
  onChange: (snapshot: VoiceControllerSnapshot) => void;
}

interface QueuedUtterance {
  utteranceId: string;
  commandId: string;
  originalText: string;
  text: string;
  locale: SpeechLocale;
  asrLatencyMs?: number;
}

export function localeForLanguageMode(mode: VoiceLanguageMode): SpeechLocale {
  return mode === "en" ? "en-IN" : "hi-IN";
}

export class VoiceSessionController {
  private readonly speech: SpeechProvider;
  private readonly feedback: FeedbackProvider;
  private readonly createId: () => string;
  private readonly incompleteCoalesceMs: number;
  private readonly onDispatch: VoiceSessionControllerOptions["onDispatch"];
  private readonly onChange: VoiceSessionControllerOptions["onChange"];

  private state: VoiceEngineState = "idle";
  private storeId = "";
  private cartId = "";
  private catalogue: CatalogueEntry[] = [];
  private cart: CartSnapshot | null = null;
  private languageMode: VoiceLanguageMode = "hinglish";
  private locale: SpeechLocale = "hi-IN";
  private feedbackMode: FeedbackMode = "essential";
  private hasPending = false;

  private sessionGeneration = 0;
  private nextDispatchToken = 0;
  private intendedListening = false;
  private recognitionActive = false;
  private audioDetected = false;
  private speechDetected = false;
  private totalRestarts = 0;
  private errorRestartCount = 0;
  private isSpeaking = false;
  private activeDispatchId: number | null = null;
  private hadErrorThisCycle = false;

  private interimTranscript = "";
  private lastFinalTranscript = "";
  private lastAlternatives: SpeechAlternative[] = [];
  private conflictAlternatives: SpeechAlternative[] = [];
  private errorMessage: string | null = null;
  private errorCategory: SpeechErrorCode | null = null;
  private lastLatencyMs: number | null = null;
  private queue: QueuedUtterance[] = [];
  private seenUtteranceIds = new Set<string>();

  private pendingFragment: {
    text: string;
    utteranceId: string;
    alternatives: SpeechAlternative[];
    lowConfidenceNumeric?: boolean;
    asrLatencyMs?: number;
  } | null = null;
  private coalesceTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: VoiceSessionControllerOptions) {
    this.speech = options.speechProvider;
    this.feedback = options.feedbackProvider;
    this.createId = options.createId ?? (() => crypto.randomUUID());
    this.incompleteCoalesceMs = options.incompleteCoalesceMs ?? DEFAULT_INCOMPLETE_COALESCE_MS;
    this.onDispatch = options.onDispatch;
    this.onChange = options.onChange;
  }

  getSnapshot(): VoiceControllerSnapshot {
    const capabilities: SpeechCapabilities = this.speech.getCapabilities?.() ?? {
      providerName: this.speech.isSupported() ? "Browser Speech" : "Unavailable",
      speechSupported: this.speech.isSupported(),
      maxAlternativesSupported: this.speech.isSupported(),
      audioTrackStartSupported: false,
      continuousSupported: this.speech.isSupported(),
    };
    return {
      state: this.state,
      supported: this.speech.isSupported(),
      ttsSupported: this.feedback.isSupported(),
      capabilities,
      feedbackMode: this.feedbackMode,
      muted: this.feedbackMode === "silent",
      languageMode: this.languageMode,
      locale: this.locale,
      audioDetected: this.audioDetected,
      speechDetected: this.speechDetected,
      interimTranscript: this.interimTranscript,
      lastFinalTranscript: this.lastFinalTranscript,
      lastAlternatives: this.lastAlternatives,
      conflictAlternatives: this.conflictAlternatives,
      errorMessage: this.errorMessage,
      errorCategory: this.errorCategory,
      queueDepth: this.queue.length,
      restartCount: this.totalRestarts,
      lastLatencyMs: this.lastLatencyMs,
      intendedListening: this.intendedListening,
    };
  }

  isCurrentGeneration(generation: number): boolean {
    return this.sessionGeneration === generation;
  }

  private emit(): void {
    this.onChange(this.getSnapshot());
  }

  setContext(
    storeId: string,
    cartId: string,
    hasPendingClarifications: boolean,
    catalogue?: CatalogueEntry[],
    cart?: CartSnapshot | null,
  ): void {
    const contextChanged = this.storeId !== storeId || this.cartId !== cartId;
    this.hasPending = hasPendingClarifications;
    if (catalogue) this.catalogue = catalogue;
    if (cart !== undefined) this.cart = cart;

    if (!contextChanged) {
      if (
        !this.intendedListening &&
        this.activeDispatchId === null &&
        !this.isSpeaking &&
        (this.state === "idle" || this.state === "awaiting_clarification" || this.state === "stopped")
      ) {
        const nextState: VoiceEngineState = hasPendingClarifications ? "awaiting_clarification" : "idle";
        if (this.state !== nextState) {
          this.state = nextState;
          this.emit();
        }
      }
      return;
    }

    this.stopInternal("context_switch");
    this.storeId = storeId;
    this.cartId = cartId;
    this.lastFinalTranscript = "";
    this.lastAlternatives = [];
    this.conflictAlternatives = [];
    this.errorMessage = null;
    this.errorCategory = null;
    this.seenUtteranceIds.clear();
    this.state = hasPendingClarifications ? "awaiting_clarification" : "idle";
    this.emit();
  }

  setLanguageMode(mode: VoiceLanguageMode): void {
    const nextLocale = localeForLanguageMode(mode);
    const changed = this.languageMode !== mode || this.locale !== nextLocale;
    this.languageMode = mode;
    this.locale = nextLocale;
    if (changed) {
      this.speech.setLanguageMode?.(mode);
    }
    if (!changed) return;
    if (this.intendedListening) {
      this.stopInternal("locale_change");
      void this.start();
    } else {
      this.emit();
    }
  }

  setLocale(locale: SpeechLocale): void {
    this.setLanguageMode(locale === "en-IN" ? "en" : "hi");
  }

  setFeedbackMode(mode: FeedbackMode): void {
    this.feedbackMode = mode;
    if (mode === "silent" && this.isSpeaking) {
      this.interruptFeedback();
    } else {
      this.emit();
    }
  }

  setMuted(muted: boolean): void {
    this.setFeedbackMode(muted ? "silent" : "essential");
  }

  interruptFeedback(): void {
    this.feedback.cancel();
    if (!this.isSpeaking) return;
    this.isSpeaking = false;
    this.restoreRestingOrResume(this.sessionGeneration);
  }

  async start(): Promise<void> {
    if (!this.storeId || !this.cartId) return;
    if (!this.speech.isSupported()) {
      this.intendedListening = false;
      this.state = "error";
      this.errorCategory = "unsupported";
      this.errorMessage =
        "Speech recognition is unavailable in this browser. Use Chrome or Edge, or type commands below.";
      this.emit();
      return;
    }

    this.feedback.cancel();
    this.clearTimers();
    this.isSpeaking = false;
    this.intendedListening = true;
    this.errorRestartCount = 0;
    this.hadErrorThisCycle = false;
    this.errorMessage = null;
    this.errorCategory = null;
    this.interimTranscript = "";
    this.conflictAlternatives = [];
    const gen = ++this.sessionGeneration;
    this.state = "requesting_permission";
    this.emit();

    await this.beginRecognition(gen, this.storeId, this.cartId);
  }

  stop(): void {
    this.stopInternal("user_stop");
    this.state = this.hasPending ? "awaiting_clarification" : "stopped";
    this.emit();
  }

  dispose(): void {
    this.stopInternal("dispose");
    this.speech.dispose();
  }

  pickConflictAlternative(text: string): void {
    if (!this.storeId || !this.cartId || !this.conflictAlternatives.some((a) => a.text === text)) return;
    const originalText = this.lastFinalTranscript;
    this.conflictAlternatives = [];
    this.lastFinalTranscript = text;
    const gen = this.sessionGeneration;
    this.queue.push({
      utteranceId: `alt-${this.createId()}`,
      commandId: this.createId(),
      originalText,
      text,
      locale: this.locale,
    });
    this.emit();
    void this.drainQueue(gen, this.storeId, this.cartId);
  }

  speakOutcome(text: string, isAttention = false): void {
    if (this.feedbackMode === "silent") return;
    if (this.feedbackMode === "essential" && !isAttention) {
      this.feedback.playTone?.("ack");
      return;
    }
    if (!text.trim() || !this.feedback.isSupported()) return;

    const gen = this.sessionGeneration;
    const capturedStore = this.storeId;
    const capturedCart = this.cartId;

    this.isSpeaking = true;
    if (this.intendedListening) {
      this.recognitionActive = false;
      this.speech.stop();
    }
    this.state = "speaking";
    this.emit();

    this.feedback.speak(text, {
      locale: this.locale,
      onEnd: () => {
        if (!this.isCurrent(gen, capturedStore, capturedCart)) return;
        this.isSpeaking = false;
        this.restoreRestingOrResume(gen);
      },
      onError: () => {
        if (!this.isCurrent(gen, capturedStore, capturedCart)) return;
        this.isSpeaking = false;
        this.restoreRestingOrResume(gen);
      },
    });
  }

  private clearTimers(): void {
    if (this.coalesceTimer) {
      clearTimeout(this.coalesceTimer);
      this.coalesceTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private stopInternal(reason: "user_stop" | "context_switch" | "locale_change" | "dispose"): void {
    this.intendedListening = false;
    this.recognitionActive = false;
    this.audioDetected = false;
    this.speechDetected = false;
    this.clearTimers();
    this.pendingFragment = null;
    this.sessionGeneration += 1;
    this.queue = [];
    this.conflictAlternatives = [];
    this.interimTranscript = "";
    this.isSpeaking = false;
    this.activeDispatchId = null;
    this.speech.stop();
    this.feedback.cancel();
    if (reason === "dispose") {
      this.seenUtteranceIds.clear();
    }
  }

  private isCurrent(gen: number, storeId: string, cartId: string): boolean {
    return gen === this.sessionGeneration && storeId === this.storeId && cartId === this.cartId;
  }

  private async beginRecognition(gen: number, storeId: string, cartId: string): Promise<void> {
    if (!this.isCurrent(gen, storeId, cartId) || !this.intendedListening) return;
    this.hadErrorThisCycle = false;

    await this.speech.start({
      sessionId: `s-${gen}`,
      locale: this.locale,
      languageMode: this.languageMode,
      maxAlternatives: 3,
      onStart: () => {
        if (!this.isCurrent(gen, storeId, cartId) || !this.intendedListening) return;
        this.recognitionActive = true;
        this.errorMessage = null;
        this.errorCategory = null;
        if (this.activeDispatchId === null && !this.isSpeaking) {
          this.state = "listening";
          this.emit();
        }
      },
      onAudioStart: () => {
        if (!this.isCurrent(gen, storeId, cartId) || !this.intendedListening) return;
        this.audioDetected = true;
        this.errorRestartCount = 0;
        this.emit();
      },
      onSpeechStart: () => {
        if (!this.isCurrent(gen, storeId, cartId) || !this.intendedListening) return;
        this.speechDetected = true;
        this.errorRestartCount = 0;
        if (this.activeDispatchId === null && !this.isSpeaking) {
          this.state = "hearing";
          this.emit();
        }
      },
      onSpeechEnd: () => {
        if (!this.isCurrent(gen, storeId, cartId) || !this.intendedListening) return;
        this.speechDetected = false;
        if (this.activeDispatchId === null && !this.isSpeaking && this.state === "hearing") {
          this.state = "listening";
          this.emit();
        }
      },
      onEvent: (event) => {
        this.handleSpeechEvent(event, gen, storeId, cartId);
      },
      onError: (code, message) => {
        this.handleSpeechError(code, message, gen, storeId, cartId);
      },
      onUtteranceError: (message) => {
        if (!this.isCurrent(gen, storeId, cartId) || !this.intendedListening) return;
        this.errorMessage = message;
        this.emit();
      },
      onEnd: () => {
        this.handleSpeechEnd(gen, storeId, cartId);
      },
    });
  }

  private handleSpeechEvent(event: SpeechEvent, gen: number, storeId: string, cartId: string): void {
    if (!this.isCurrent(gen, storeId, cartId) || !this.intendedListening || this.isSpeaking) {
      return;
    }

    const trimmed = event.text.trim();
    if (!trimmed) return;

    if (!event.final) {
      this.interimTranscript = trimmed;
      if (this.activeDispatchId === null) {
        this.state = "hearing";
      }
      this.emit();
      return;
    }

    if (this.seenUtteranceIds.has(event.utteranceId)) {
      return;
    }
    this.seenUtteranceIds.add(event.utteranceId);
    this.errorMessage = null;
    this.errorRestartCount = 0;
    this.interimTranscript = "";

    const rawAlts: SpeechAlternative[] =
      event.alternatives && event.alternatives.length > 0
        ? event.alternatives
        : [{ text: trimmed }];

    if (this.pendingFragment) {
      if (this.coalesceTimer) {
        clearTimeout(this.coalesceTimer);
        this.coalesceTimer = null;
      }
      const mergedText = `${this.pendingFragment.text} ${trimmed}`.trim();
      const mergedAlts: SpeechAlternative[] = [{ text: mergedText }];
      const fragLowConf = this.pendingFragment.lowConfidenceNumeric || event.lowConfidenceNumeric;
      const fragLatency =
        typeof this.pendingFragment.asrLatencyMs === "number" || typeof event.asrLatencyMs === "number"
          ? (this.pendingFragment.asrLatencyMs ?? 0) + (event.asrLatencyMs ?? 0)
          : undefined;
      this.pendingFragment = null;
      this.finalizeAndEnqueue(
        mergedText,
        event.utteranceId,
        mergedAlts,
        gen,
        storeId,
        cartId,
        fragLowConf,
        fragLatency,
      );
      return;
    }

    if (
      this.incompleteCoalesceMs > 0 &&
      isLikelyIncompleteFragment(trimmed, this.catalogue, this.hasPending)
    ) {
      this.pendingFragment = {
        text: trimmed,
        utteranceId: event.utteranceId,
        alternatives: rawAlts,
        lowConfidenceNumeric: event.lowConfidenceNumeric,
        asrLatencyMs: event.asrLatencyMs,
      };
      this.lastFinalTranscript = trimmed;
      this.emit();
      this.coalesceTimer = setTimeout(() => {
        this.coalesceTimer = null;
        if (!this.pendingFragment || !this.isCurrent(gen, storeId, cartId)) return;
        const frag = this.pendingFragment;
        this.pendingFragment = null;
        this.finalizeAndEnqueue(
          frag.text,
          frag.utteranceId,
          frag.alternatives,
          gen,
          storeId,
          cartId,
          frag.lowConfidenceNumeric,
          frag.asrLatencyMs,
        );
      }, this.incompleteCoalesceMs);
      return;
    }

    this.finalizeAndEnqueue(
      trimmed,
      event.utteranceId,
      rawAlts,
      gen,
      storeId,
      cartId,
      event.lowConfidenceNumeric,
      event.asrLatencyMs,
    );
  }

  private finalizeAndEnqueue(
    primaryText: string,
    utteranceId: string,
    alternatives: SpeechAlternative[],
    gen: number,
    storeId: string,
    cartId: string,
    lowConfidenceNumeric?: boolean,
    asrLatencyMs?: number,
  ): void {
    this.lastAlternatives = alternatives;
    this.conflictAlternatives = [];

    const evaluation = selectBestTranscriptAlternative(
      alternatives,
      this.catalogue,
      this.cart,
      lowConfidenceNumeric,
    );
    if (evaluation.status === "conflict") {
      this.lastFinalTranscript = primaryText;
      this.conflictAlternatives = evaluation.candidates;
      this.state = "awaiting_clarification";
      this.emit();
      return;
    }

    const chosenText = evaluation.text || primaryText;
    this.lastFinalTranscript = chosenText;

    if (this.queue.length >= MAX_VOICE_QUEUE) {
      this.intendedListening = false;
      this.speech.stop();
      this.errorCategory = "unknown";
      this.errorMessage = "Command queue is full. Wait for pending items to finish, then tap Start listening.";
      this.state = "error";
      this.emit();
      return;
    }

    this.queue.push({
      utteranceId,
      commandId: this.createId(),
      originalText: primaryText,
      text: chosenText,
      locale: this.locale,
      asrLatencyMs,
    });
    this.emit();
    void this.drainQueue(gen, storeId, cartId);
  }

  private handleSpeechError(
    code: SpeechErrorCode,
    message: string,
    gen: number,
    storeId: string,
    cartId: string,
  ): void {
    if (!this.isCurrent(gen, storeId, cartId)) return;
    if (this.isSpeaking && code === "aborted") return;

    this.hadErrorThisCycle = true;
    this.errorCategory = code;

    if (FATAL_SPEECH_ERRORS.has(code)) {
      this.intendedListening = false;
      this.recognitionActive = false;
      this.audioDetected = false;
      this.speechDetected = false;
      this.interimTranscript = "";
      this.errorMessage = message;
      this.state = "error";
      this.speech.stop();
      this.emit();
      return;
    }

    if (code === "no-speech" && this.intendedListening) {
      // Quiet pauses are normal in continuous merchant billing; keep listening seamlessly.
      return;
    }

    if (code === "network" && this.intendedListening && this.errorRestartCount < MAX_ERROR_RESTARTS) {
      this.errorMessage = message;
      this.state = "reconnecting";
      this.emit();
      return;
    }

    if (code !== "aborted") {
      this.intendedListening = false;
      this.recognitionActive = false;
      this.interimTranscript = "";
      this.errorMessage = message;
      this.state = "error";
      this.emit();
    }
  }

  private handleSpeechEnd(gen: number, storeId: string, cartId: string): void {
    if (!this.isCurrent(gen, storeId, cartId)) return;
    this.recognitionActive = false;
    this.speechDetected = false;
    if (this.isSpeaking || !this.intendedListening) {
      return;
    }

    if (this.activeDispatchId !== null) {
      return;
    }

    if (this.hadErrorThisCycle) {
      if (this.errorRestartCount < MAX_ERROR_RESTARTS) {
        const delayMs = this.errorRestartCount === 0 ? 250 : 600;
        this.errorRestartCount += 1;
        this.totalRestarts += 1;
        this.state = "reconnecting";
        this.emit();
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          void this.beginRecognition(gen, storeId, cartId);
        }, delayMs);
        return;
      }

      this.intendedListening = false;
      this.interimTranscript = "";
      this.errorMessage =
        this.errorMessage ?? "Listening paused after repeated interruptions. Tap Start listening or type your command.";
      this.state = "error";
      this.emit();
      return;
    }

    // Healthy browser recognition cycle completed: restart immediately to maintain fluid conversation.
    this.totalRestarts += 1;
    void this.beginRecognition(gen, storeId, cartId);
  }

  private async drainQueue(gen: number, storeId: string, cartId: string): Promise<void> {
    if (this.activeDispatchId !== null) return;
    const next = this.queue.shift();
    if (!next) {
      this.restoreRestingOrResume(gen);
      return;
    }

    const dispatchToken = ++this.nextDispatchToken;
    this.activeDispatchId = dispatchToken;
    this.state = "processing";
    this.emit();
    const startedAt = performance.now();

    try {
      const outcome = await this.onDispatch({
        commandId: next.commandId,
        utteranceId: next.utteranceId,
        originalText: next.originalText,
        text: next.text,
        locale: next.locale,
        storeId,
        cartId,
        sessionGeneration: gen,
      });

      if (!this.isCurrent(gen, storeId, cartId)) {
        return;
      }

      this.lastLatencyMs = Math.round((next.asrLatencyMs ?? 0) + (performance.now() - startedAt));
      this.hasPending = outcome.hasPendingClarifications;

      if (this.queue.length > 0) {
        this.activeDispatchId = null;
        await this.drainQueue(gen, storeId, cartId);
        return;
      }

      const attention = Boolean(outcome.requiresAttention || outcome.hasPendingClarifications || !outcome.accepted);
      if (outcome.feedbackText) {
        if (this.feedbackMode === "conversational" || (this.feedbackMode === "essential" && attention)) {
          if (this.feedback.isSupported()) {
            this.activeDispatchId = null;
            this.speakOutcome(outcome.feedbackText, attention);
            return;
          }
        } else if (this.feedbackMode === "essential") {
          this.feedback.playTone?.("ack");
        }
      }
    } catch {
      if (!this.isCurrent(gen, storeId, cartId)) {
        return;
      }
    } finally {
      if (this.activeDispatchId === dispatchToken) {
        this.activeDispatchId = null;
      }
    }

    if (this.isCurrent(gen, storeId, cartId) && !this.isSpeaking) {
      this.restoreRestingOrResume(gen);
    }
  }

  private restoreRestingOrResume(gen: number): void {
    if (gen !== this.sessionGeneration) return;
    if (this.intendedListening) {
      this.state = "listening";
      this.emit();
      if (!this.recognitionActive) {
        void this.beginRecognition(gen, this.storeId, this.cartId);
      }
      return;
    }
    this.state = this.hasPending ? "awaiting_clarification" : "idle";
    this.emit();
  }
}
