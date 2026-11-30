import type { CartSnapshot } from "@/application/cart";
import type { CatalogueEntry } from "@/application/repositories";
import {
  isLikelyIncompleteFragment,
  selectBestTranscriptAlternative,
} from "@/intelligence/alternatives";
import { buildCatalogueRecognitionHints } from "./web-speech-provider";
import type {
  FeedbackMode,
  FeedbackProvider,
  PhraseBiasingResult,
  RecoveredInterimReason,
  SpeechAlternative,
  SpeechCapabilities,
  SpeechDispatchStatus,
  SpeechErrorCode,
  SpeechEvent,
  SpeechLifecycleDiagnostics,
  SpeechLocale,
  SpeechProvider,
  TranscriptProvenance,
  VoiceEngineState,
  VoiceInteractionContext,
  VoiceLanguageMode,
} from "./types";

export const MAX_VOICE_QUEUE = 5;
export const MAX_ERROR_RESTARTS = 2;
export const DEFAULT_INCOMPLETE_COALESCE_MS = 1200;
export const DEFAULT_INTERIM_STALL_MS = 1800;
export const DEFAULT_SPEECH_END_FLUSH_MS = 650;

const FATAL_SPEECH_ERRORS = new Set<SpeechErrorCode>([
  "unsupported",
  "not-allowed",
  "service-not-allowed",
  "audio-capture",
  "language-not-supported",
]);

const SILENT_INTERACTION_CONTEXTS = new Set<VoiceInteractionContext>([
  "CHECKOUT_REVIEW",
  "CHECKOUT_CONFIRMATION",
  "SALE_COMPLETED",
]);

export function isSilentInteractionContext(context: VoiceInteractionContext): boolean {
  return SILENT_INTERACTION_CONTEXTS.has(context);
}

export interface VoiceControllerSnapshot {
  state: VoiceEngineState;
  interactionContext: VoiceInteractionContext;
  supported: boolean;
  ttsSupported: boolean;
  capabilities: SpeechCapabilities;
  feedbackMode: FeedbackMode;
  muted: boolean;
  feedbackMutedForContext: boolean;
  languageMode: VoiceLanguageMode;
  locale: SpeechLocale;
  audioDetected: boolean;
  speechDetected: boolean;
  interimTranscript: string;
  recoveredInterimTranscript: string | null;
  recoveredInterimReason: RecoveredInterimReason | null;
  lastFinalTranscript: string;
  lastAlternatives: SpeechAlternative[];
  conflictAlternatives: SpeechAlternative[];
  errorMessage: string | null;
  errorCategory: SpeechErrorCode | null;
  queueDepth: number;
  restartCount: number;
  lastLatencyMs: number | null;
  intendedListening: boolean;
  diagnostics: SpeechLifecycleDiagnostics;
}

export interface DispatchCommandInput {
  commandId: string;
  utteranceId: string;
  originalText: string;
  text: string;
  provenance: TranscriptProvenance;
  locale: SpeechLocale;
  languageMode: VoiceLanguageMode;
  interactionContext: VoiceInteractionContext;
  storeId: string;
  cartId: string;
  sessionGeneration: number;
}

export interface DispatchCommandOutcome {
  accepted: boolean;
  hasPendingClarifications: boolean;
  requiresAttention?: boolean;
  feedbackText?: string;
  rejectedReason?: string;
}

export interface VoiceSessionControllerOptions {
  speechProvider: SpeechProvider;
  feedbackProvider: FeedbackProvider;
  createId?: () => string;
  incompleteCoalesceMs?: number;
  interimStallMs?: number;
  speechEndFlushMs?: number;
  onDispatch: (input: DispatchCommandInput) => Promise<DispatchCommandOutcome>;
  onChange: (snapshot: VoiceControllerSnapshot) => void;
}

interface QueuedUtterance {
  utteranceId: string;
  commandId: string;
  originalText: string;
  text: string;
  provenance: TranscriptProvenance;
  locale: SpeechLocale;
  languageMode: VoiceLanguageMode;
  interactionContext: VoiceInteractionContext;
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
  private readonly interimStallMs: number;
  private readonly speechEndFlushMs: number;
  private readonly onDispatch: VoiceSessionControllerOptions["onDispatch"];
  private readonly onChange: VoiceSessionControllerOptions["onChange"];

  private state: VoiceEngineState = "idle";
  private interactionContext: VoiceInteractionContext = "CART_BILLING";
  private interactionContextReady = true;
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
  private activeSpeakToken = 0;
  private syntheticFinalSeq = 0;
  private intendedListening = false;
  private recognitionActive = false;
  private audioDetected = false;
  private speechDetected = false;
  private totalRestarts = 0;
  private errorRestartCount = 0;
  private isSpeaking = false;
  private activeDispatchId: number | null = null;
  private hadErrorThisCycle = false;
  private cycleHadStart = false;
  private startRequestedCount = 0;
  private instanceGeneration = 0;
  private onstartCount = 0;
  private onaudiostartCount = 0;
  private onsoundstartCount = 0;
  private onspeechstartCount = 0;
  private onendCount = 0;
  private interimEventCount = 0;
  private finalEventCount = 0;
  private lastDispatchStatus: SpeechDispatchStatus = "idle";
  private lastDispatchProvenance: TranscriptProvenance | null = null;
  private lastRejectedReason: string | null = null;
  private lastRestartReason: string | null = null;
  private lastErrorCode: string | null = null;
  private lastErrorMessage: string | null = null;
  private terminationReason: string | null = null;
  private phraseBiasingActive = false;
  private phraseBiasingResult: PhraseBiasingResult = "inactive";

  private interimTranscript = "";
  private recoveredInterimTranscript: string | null = null;
  private recoveredInterimReason: RecoveredInterimReason | null = null;
  private lastFinalTranscript = "";
  private lastAlternatives: SpeechAlternative[] = [];
  private conflictAlternatives: SpeechAlternative[] = [];
  private errorMessage: string | null = null;
  private errorCategory: SpeechErrorCode | null = null;
  private lastLatencyMs: number | null = null;
  private queue: QueuedUtterance[] = [];
  private seenUtteranceIds = new Set<string>();
  private lastPromotedInterim: {
    normalized: string;
    at: number;
    instanceGen: number;
  } | null = null;

  private pendingFragment: {
    text: string;
    utteranceId: string;
    alternatives: SpeechAlternative[];
    provenance: TranscriptProvenance;
    lowConfidenceNumeric?: boolean;
    asrLatencyMs?: number;
  } | null = null;
  private coalesceTimer: ReturnType<typeof setTimeout> | null = null;
  private interimFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: VoiceSessionControllerOptions) {
    this.speech = options.speechProvider;
    this.feedback = options.feedbackProvider;
    this.createId = options.createId ?? (() => crypto.randomUUID());
    this.incompleteCoalesceMs = options.incompleteCoalesceMs ?? DEFAULT_INCOMPLETE_COALESCE_MS;
    this.interimStallMs = options.interimStallMs ?? DEFAULT_INTERIM_STALL_MS;
    this.speechEndFlushMs = options.speechEndFlushMs ?? DEFAULT_SPEECH_END_FLUSH_MS;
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
      interactionContext: this.interactionContext,
      supported: this.speech.isSupported(),
      ttsSupported: this.feedback.isSupported(),
      capabilities,
      feedbackMode: this.feedbackMode,
      muted: this.feedbackMode === "silent",
      feedbackMutedForContext: isSilentInteractionContext(this.interactionContext),
      languageMode: this.languageMode,
      locale: this.locale,
      audioDetected: this.audioDetected,
      speechDetected: this.speechDetected,
      interimTranscript: this.interimTranscript,
      recoveredInterimTranscript: this.recoveredInterimTranscript,
      recoveredInterimReason: this.recoveredInterimReason,
      lastFinalTranscript: this.lastFinalTranscript,
      lastAlternatives: this.lastAlternatives,
      conflictAlternatives: this.conflictAlternatives,
      errorMessage: this.errorMessage,
      errorCategory: this.errorCategory,
      queueDepth: this.queue.length,
      restartCount: this.totalRestarts,
      lastLatencyMs: this.lastLatencyMs,
      intendedListening: this.intendedListening,
      diagnostics: {
        startRequestedCount: this.startRequestedCount,
        actualLocale: this.locale,
        instanceGeneration: this.instanceGeneration,
        onstartCount: this.onstartCount,
        onaudiostartCount: this.onaudiostartCount,
        onsoundstartCount: this.onsoundstartCount,
        onspeechstartCount: this.onspeechstartCount,
        onendCount: this.onendCount,
        interimEventCount: this.interimEventCount,
        finalEventCount: this.finalEventCount,
        lastFinalizedTranscript: this.lastFinalTranscript,
        lastDispatchStatus: this.lastDispatchStatus,
        lastDispatchProvenance: this.lastDispatchProvenance,
        bufferedFragment: this.pendingFragment?.text ?? null,
        lastRejectedReason: this.lastRejectedReason,
        feedbackState: this.isSpeaking ? "speaking" : "idle",
        lastRestartReason: this.lastRestartReason,
        intendedListening: this.intendedListening,
        recognitionActive: this.recognitionActive,
        lastErrorCode: this.lastErrorCode,
        lastErrorMessage: this.lastErrorMessage,
        restartCount: this.totalRestarts,
        terminationReason: this.terminationReason,
        phraseBiasingSupported: Boolean(capabilities.phraseBiasingSupported),
        phraseBiasingActive: this.phraseBiasingActive,
        phraseBiasingResult: this.phraseBiasingResult,
        interactionContext: this.interactionContext,
        interactionContextReady: this.interactionContextReady,
      },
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
    this.interactionContext = "CART_BILLING";
    this.interactionContextReady = true;
    this.storeId = storeId;
    this.cartId = cartId;
    this.lastFinalTranscript = "";
    this.lastAlternatives = [];
    this.conflictAlternatives = [];
    this.errorMessage = null;
    this.errorCategory = null;
    this.recoveredInterimTranscript = null;
    this.recoveredInterimReason = null;
    this.lastPromotedInterim = null;
    this.seenUtteranceIds.clear();
    this.state = hasPendingClarifications ? "awaiting_clarification" : "idle";
    this.emit();
  }

  setInteractionContext(next: VoiceInteractionContext, options?: { ready?: boolean }): void {
    const prev = this.interactionContext;
    const isCheckoutSubTransition =
      (prev === "CHECKOUT_REVIEW" && next === "CHECKOUT_CONFIRMATION") ||
      (prev === "CHECKOUT_CONFIRMATION" && next === "CHECKOUT_REVIEW");

    if (prev === next) {
      const nextReady = options?.ready ?? this.interactionContextReady;
      if (this.interactionContextReady !== nextReady) {
        if (!nextReady && this.intendedListening) {
          this.stopInternal("context_switch");
          this.interactionContextReady = false;
          this.intendedListening = true;
          this.state = "reconnecting";
          this.emit();
          return;
        }
        this.interactionContextReady = nextReady;
        if (nextReady && this.intendedListening && !this.isSpeaking && !this.recognitionActive && this.activeDispatchId === null) {
          void this.beginRecognition(this.sessionGeneration, this.storeId, this.cartId);
        } else {
          this.emit();
        }
      }
      return;
    }

    if (isCheckoutSubTransition) {
      this.interactionContext = next;
      if (options?.ready !== undefined) {
        this.interactionContextReady = options.ready;
      }
      // Changing checkout context invalidates any outstanding unfinalized recovered proposal.
      this.recoveredInterimTranscript = null;
      this.recoveredInterimReason = null;
      if (this.isSpeaking) {
        this.activeSpeakToken += 1;
        this.isSpeaking = false;
        this.feedback.cancel();
      }
      this.emit();
      return;
    }

    const wasListening = this.intendedListening;
    this.stopInternal("context_switch");
    this.interactionContext = next;
    this.interactionContextReady = options?.ready ?? true;
    if (wasListening && this.storeId && this.cartId) {
      this.intendedListening = true;
      this.state = this.interactionContextReady ? "listening" : "reconnecting";
      this.emit();
      if (this.interactionContextReady) {
        void this.beginRecognition(this.sessionGeneration, this.storeId, this.cartId);
      }
    } else {
      this.state = this.hasPending ? "awaiting_clarification" : "idle";
      this.emit();
    }
  }

  markInteractionContextReady(): void {
    if (this.interactionContextReady) return;
    this.interactionContextReady = true;
    if (this.intendedListening && !this.isSpeaking && !this.recognitionActive && this.activeDispatchId === null) {
      void this.beginRecognition(this.sessionGeneration, this.storeId, this.cartId);
    } else {
      this.emit();
    }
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
    this.activeSpeakToken += 1;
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

    this.activeSpeakToken += 1;
    this.feedback.cancel();
    this.clearTimers();
    this.isSpeaking = false;
    this.intendedListening = true;
    this.errorRestartCount = 0;
    this.hadErrorThisCycle = false;
    this.cycleHadStart = false;
    this.errorMessage = null;
    this.errorCategory = null;
    this.lastErrorCode = null;
    this.lastErrorMessage = null;
    this.terminationReason = null;
    this.lastRejectedReason = null;
    this.interimTranscript = "";
    this.recoveredInterimTranscript = null;
    this.recoveredInterimReason = null;
    this.pendingFragment = null;
    this.lastPromotedInterim = null;
    this.conflictAlternatives = [];
    const gen = ++this.sessionGeneration;
    if (!this.interactionContextReady) {
      this.state = "reconnecting";
      this.emit();
      return;
    }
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
      provenance: "operator_selected_alternative",
      locale: this.locale,
      languageMode: this.languageMode,
      interactionContext: this.interactionContext,
    });
    this.emit();
    void this.drainQueue(gen, this.storeId, this.cartId);
  }

  speakOutcome(text: string, isAttention = false): void {
    if (isSilentInteractionContext(this.interactionContext)) return;
    if (this.feedbackMode === "silent") return;
    if (this.feedbackMode === "essential" && !isAttention) {
      this.feedback.playTone?.("ack");
      return;
    }
    if (!text.trim() || !this.feedback.isSupported()) return;

    const gen = this.sessionGeneration;
    const capturedStore = this.storeId;
    const capturedCart = this.cartId;
    const speakToken = ++this.activeSpeakToken;

    this.clearInterimFlushTimer();
    this.interimTranscript = "";
    this.recoveredInterimTranscript = null;
    this.recoveredInterimReason = null;
    this.speechDetected = false;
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
        if (speakToken !== this.activeSpeakToken || !this.isCurrent(gen, capturedStore, capturedCart)) return;
        this.isSpeaking = false;
        this.restoreRestingOrResume(gen);
      },
      onError: () => {
        if (speakToken !== this.activeSpeakToken || !this.isCurrent(gen, capturedStore, capturedCart)) return;
        this.isSpeaking = false;
        this.restoreRestingOrResume(gen);
      },
    });
  }

  private clearInterimFlushTimer(): void {
    if (this.interimFlushTimer) {
      clearTimeout(this.interimFlushTimer);
      this.interimFlushTimer = null;
    }
  }

  private clearTimers(): void {
    if (this.coalesceTimer) {
      clearTimeout(this.coalesceTimer);
      this.coalesceTimer = null;
    }
    this.clearInterimFlushTimer();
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
    this.terminationReason = reason;
    this.activeSpeakToken += 1;
    this.clearTimers();
    this.pendingFragment = null;
    this.lastPromotedInterim = null;
    this.sessionGeneration += 1;
    this.queue = [];
    this.conflictAlternatives = [];
    this.interimTranscript = "";
    this.recoveredInterimTranscript = null;
    this.recoveredInterimReason = null;
    this.isSpeaking = false;
    this.activeDispatchId = null;
    this.speech.stop();
    if (reason === "locale_change" || reason === "context_switch" || reason === "dispose") {
      this.speech.dispose();
    }
    this.feedback.cancel();
    if (reason === "dispose") {
      this.seenUtteranceIds.clear();
    }
  }

  private isCurrent(gen: number, storeId: string, cartId: string): boolean {
    return gen === this.sessionGeneration && storeId === this.storeId && cartId === this.cartId;
  }

  private async beginRecognition(gen: number, storeId: string, cartId: string): Promise<void> {
    if (!this.isCurrent(gen, storeId, cartId) || !this.intendedListening || !this.interactionContextReady) {
      return;
    }
    this.hadErrorThisCycle = false;
    this.cycleHadStart = false;
    this.startRequestedCount += 1;

    await this.speech.start({
      sessionId: `s-${gen}`,
      locale: this.locale,
      languageMode: this.languageMode,
      maxAlternatives: 3,
      phraseHints: buildCatalogueRecognitionHints(this.catalogue, this.locale, 24),
      onLifecycleEvent: (ev) => {
        if (!this.isCurrent(gen, storeId, cartId)) return;
        if (ev.kind === "start_requested") {
          this.instanceGeneration = ev.instanceGeneration ?? this.instanceGeneration + 1;
        } else if (ev.kind === "phrase_biasing") {
          this.phraseBiasingActive = Boolean(ev.phraseBiasingActive);
          this.phraseBiasingResult = ev.phraseBiasingResult ?? "inactive";
        } else if (ev.kind === "raw_error") {
          this.lastErrorCode = ev.rawError ?? null;
          this.lastErrorMessage = ev.rawMessage ?? null;
        }
        this.emit();
      },
      onStart: () => {
        if (!this.isCurrent(gen, storeId, cartId) || !this.intendedListening) return;
        this.recognitionActive = true;
        this.cycleHadStart = true;
        this.onstartCount += 1;
        this.errorMessage = null;
        this.errorCategory = null;
        this.terminationReason = "active";
        if (this.activeDispatchId === null && !this.isSpeaking) {
          this.state = "listening";
          this.emit();
        }
      },
      onAudioStart: () => {
        if (!this.isCurrent(gen, storeId, cartId) || !this.intendedListening) return;
        this.audioDetected = true;
        this.cycleHadStart = true;
        this.onaudiostartCount += 1;
        this.errorRestartCount = 0;
        this.emit();
      },
      onSoundStart: () => {
        if (!this.isCurrent(gen, storeId, cartId) || !this.intendedListening) return;
        this.onsoundstartCount += 1;
      },
      onSpeechStart: () => {
        if (!this.isCurrent(gen, storeId, cartId) || !this.intendedListening) return;
        this.speechDetected = true;
        this.cycleHadStart = true;
        this.onspeechstartCount += 1;
        this.errorRestartCount = 0;
        if (this.activeDispatchId === null && !this.isSpeaking) {
          this.state = "hearing";
          this.emit();
        }
      },
      onSpeechEnd: () => {
        if (!this.isCurrent(gen, storeId, cartId) || !this.intendedListening) return;
        this.speechDetected = false;
        if (this.interimTranscript.trim() && !this.isSpeaking && this.speechEndFlushMs > 0) {
          this.scheduleInterimFlush(gen, storeId, cartId, this.speechEndFlushMs, "speech_end_flush");
        }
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

  private scheduleInterimFlush(
    gen: number,
    storeId: string,
    cartId: string,
    delayMs: number,
    reason: "interim_stall_timeout" | "speech_end_flush",
  ): void {
    this.clearInterimFlushTimer();
    if (delayMs <= 0) return;
    this.interimFlushTimer = setTimeout(() => {
      this.interimFlushTimer = null;
      this.stageRecoveredInterim(gen, storeId, cartId, reason);
    }, delayMs);
  }

  private scheduleCoalesceFlush(gen: number, storeId: string, cartId: string): void {
    if (this.coalesceTimer) {
      clearTimeout(this.coalesceTimer);
      this.coalesceTimer = null;
    }
    if (!this.pendingFragment || this.incompleteCoalesceMs <= 0) return;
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
        frag.provenance,
        frag.lowConfidenceNumeric,
        frag.asrLatencyMs,
      );
    }, this.incompleteCoalesceMs);
  }

  private stageRecoveredInterim(
    gen: number,
    storeId: string,
    cartId: string,
    reason: RecoveredInterimReason,
  ): boolean {
    this.clearInterimFlushTimer();
    if (!this.isCurrent(gen, storeId, cartId) || !this.intendedListening || this.isSpeaking) {
      return false;
    }
    const text = this.interimTranscript.trim();
    if (!text) return false;
    // Security invariant: unfinalized interim transcripts must never auto-execute.
    // Stage for explicit operator confirmation or superseding final recognition.
    this.interimTranscript = "";
    this.recoveredInterimTranscript = text;
    this.recoveredInterimReason = reason;
    this.lastRestartReason = reason;
    this.speechDetected = false;
    if (this.activeDispatchId === null && !this.isSpeaking) {
      this.state = this.hasPending ? "awaiting_clarification" : "listening";
    }
    this.emit();
    return true;
  }

  confirmRecoveredInterim(): boolean {
    if (!this.storeId || !this.cartId || !this.recoveredInterimTranscript) {
      return false;
    }
    const text = this.recoveredInterimTranscript.trim();
    this.recoveredInterimTranscript = null;
    this.recoveredInterimReason = null;
    if (!text) {
      this.emit();
      return false;
    }
    const gen = this.sessionGeneration;
    this.lastPromotedInterim = {
      normalized: text.toLowerCase(),
      at: Date.now(),
      instanceGen: this.instanceGeneration,
    };
    const syntheticId = `interim-confirmed-${gen}-${this.instanceGeneration}-${++this.syntheticFinalSeq}`;
    this.seenUtteranceIds.add(syntheticId);
    this.finalEventCount += 1;
    this.errorMessage = null;
    this.errorRestartCount = 0;
    this.processFinalizedText(
      text,
      syntheticId,
      [{ text }],
      gen,
      this.storeId,
      this.cartId,
      "operator_confirmed_interim",
    );
    return true;
  }

  dismissRecoveredInterim(): void {
    if (!this.recoveredInterimTranscript && !this.recoveredInterimReason) return;
    this.recoveredInterimTranscript = null;
    this.recoveredInterimReason = null;
    this.emit();
  }

  private handleSpeechEvent(event: SpeechEvent, gen: number, storeId: string, cartId: string): void {
    if (!this.isCurrent(gen, storeId, cartId) || !this.intendedListening || this.isSpeaking) {
      return;
    }

    const trimmed = event.text.trim();
    if (!trimmed) return;

    if (!event.final) {
      this.interimEventCount += 1;
      this.interimTranscript = trimmed;
      this.recoveredInterimTranscript = null;
      this.recoveredInterimReason = null;
      if (this.pendingFragment && this.coalesceTimer) {
        this.scheduleCoalesceFlush(gen, storeId, cartId);
      }
      if (this.interimStallMs > 0) {
        this.scheduleInterimFlush(gen, storeId, cartId, this.interimStallMs, "interim_stall_timeout");
      }
      if (this.activeDispatchId === null) {
        this.state = "hearing";
      }
      this.emit();
      return;
    }

    this.clearInterimFlushTimer();
    // Genuine finalized transcript always supersedes any unfinalized staged interim hypothesis.
    this.recoveredInterimTranscript = null;
    this.recoveredInterimReason = null;

    const normalizedFinal = trimmed.toLowerCase();
    if (
      this.lastPromotedInterim &&
      this.lastPromotedInterim.instanceGen === this.instanceGeneration &&
      this.lastPromotedInterim.normalized === normalizedFinal
    ) {
      this.lastPromotedInterim = null;
      this.lastRejectedReason = "duplicate_confirmed_interim";
      this.emit();
      return;
    }
    this.lastPromotedInterim = null;

    if (this.seenUtteranceIds.has(event.utteranceId)) {
      this.lastRejectedReason = "duplicate_utterance_id";
      this.emit();
      return;
    }
    this.seenUtteranceIds.add(event.utteranceId);
    this.finalEventCount += 1;
    this.errorMessage = null;
    this.errorRestartCount = 0;
    this.interimTranscript = "";

    const rawAlts: SpeechAlternative[] =
      event.alternatives && event.alternatives.length > 0
        ? event.alternatives
        : [{ text: trimmed }];

    this.processFinalizedText(
      trimmed,
      event.utteranceId,
      rawAlts,
      gen,
      storeId,
      cartId,
      "finalized",
      event.lowConfidenceNumeric,
      event.asrLatencyMs,
    );
  }

  private processFinalizedText(
    trimmed: string,
    utteranceId: string,
    rawAlts: SpeechAlternative[],
    gen: number,
    storeId: string,
    cartId: string,
    provenance: TranscriptProvenance,
    lowConfidenceNumeric?: boolean,
    asrLatencyMs?: number,
  ): void {
    if (this.pendingFragment) {
      if (this.coalesceTimer) {
        clearTimeout(this.coalesceTimer);
        this.coalesceTimer = null;
      }
      const mergedText = `${this.pendingFragment.text} ${trimmed}`.trim();
      const mergedAlts: SpeechAlternative[] = [{ text: mergedText }];
      const fragLowConf = this.pendingFragment.lowConfidenceNumeric || lowConfidenceNumeric;
      const fragLatency =
        typeof this.pendingFragment.asrLatencyMs === "number" || typeof asrLatencyMs === "number"
          ? (this.pendingFragment.asrLatencyMs ?? 0) + (asrLatencyMs ?? 0)
          : undefined;
      this.pendingFragment = null;
      this.finalizeAndEnqueue(
        mergedText,
        utteranceId,
        mergedAlts,
        gen,
        storeId,
        cartId,
        provenance,
        fragLowConf,
        fragLatency,
      );
      return;
    }

    if (
      this.interactionContext === "CART_BILLING" &&
      this.incompleteCoalesceMs > 0 &&
      isLikelyIncompleteFragment(trimmed, this.catalogue, this.hasPending)
    ) {
      this.pendingFragment = {
        text: trimmed,
        utteranceId,
        alternatives: rawAlts,
        provenance,
        lowConfidenceNumeric,
        asrLatencyMs,
      };
      this.lastFinalTranscript = trimmed;
      this.emit();
      this.scheduleCoalesceFlush(gen, storeId, cartId);
      return;
    }

    this.finalizeAndEnqueue(
      trimmed,
      utteranceId,
      rawAlts,
      gen,
      storeId,
      cartId,
      provenance,
      lowConfidenceNumeric,
      asrLatencyMs,
    );
  }

  private finalizeAndEnqueue(
    primaryText: string,
    utteranceId: string,
    alternatives: SpeechAlternative[],
    gen: number,
    storeId: string,
    cartId: string,
    provenance: TranscriptProvenance,
    lowConfidenceNumeric?: boolean,
    asrLatencyMs?: number,
  ): void {
    this.lastAlternatives = alternatives;
    this.conflictAlternatives = [];

    const evaluation =
      this.interactionContext === "CART_BILLING"
        ? selectBestTranscriptAlternative(
            alternatives,
            this.catalogue,
            this.cart,
            lowConfidenceNumeric,
          )
        : { status: "selected" as const, text: primaryText, reason: "primary" as const };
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
      provenance,
      locale: this.locale,
      languageMode: this.languageMode,
      interactionContext: this.interactionContext,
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

    if (code === "no-speech" && this.intendedListening) {
      // Quiet pauses are normal in continuous merchant billing; keep listening seamlessly.
      this.lastRestartReason = "no_speech_pause";
      this.emit();
      return;
    }

    this.hadErrorThisCycle = true;
    this.errorCategory = code;
    if (!this.lastErrorCode) {
      this.lastErrorCode = code;
    }

    if (FATAL_SPEECH_ERRORS.has(code)) {
      this.intendedListening = false;
      this.recognitionActive = false;
      this.audioDetected = false;
      this.speechDetected = false;
      this.interimTranscript = "";
      this.errorMessage = message;
      this.terminationReason = `onerror:${this.lastErrorCode ?? code}`;
      this.lastRestartReason = `fatal:${code}`;
      this.state = "error";
      this.speech.stop();
      this.emit();
      return;
    }

    if (code === "network" && this.intendedListening && this.errorRestartCount < MAX_ERROR_RESTARTS) {
      this.errorMessage = message;
      this.lastRestartReason = "network_reconnect";
      this.state = "reconnecting";
      this.emit();
      return;
    }

    if (code !== "aborted") {
      this.intendedListening = false;
      this.recognitionActive = false;
      this.interimTranscript = "";
      this.errorMessage = message;
      this.terminationReason = `onerror:${this.lastErrorCode ?? code}`;
      this.lastRestartReason = `error:${code}`;
      this.state = "error";
      this.emit();
    }
  }

  private handleSpeechEnd(gen: number, storeId: string, cartId: string): void {
    if (!this.isCurrent(gen, storeId, cartId)) return;
    this.onendCount += 1;
    this.recognitionActive = false;
    this.speechDetected = false;
    this.clearInterimFlushTimer();

    const unfinalized = this.interimTranscript.trim();
    if (!this.isSpeaking && this.intendedListening && unfinalized && !this.hadErrorThisCycle) {
      this.stageRecoveredInterim(gen, storeId, cartId, "onend_interim_flush");
    } else {
      this.interimTranscript = "";
    }

    if (this.isSpeaking || !this.intendedListening) {
      this.emit();
      return;
    }

    if (this.activeDispatchId !== null) {
      return;
    }

    const unexpectedImmediateEnd = !this.cycleHadStart;
    if (this.hadErrorThisCycle || unexpectedImmediateEnd) {
      if (this.errorRestartCount < MAX_ERROR_RESTARTS) {
        const delayMs = this.errorRestartCount === 0 ? 250 : 600;
        this.errorRestartCount += 1;
        this.totalRestarts += 1;
        this.lastRestartReason = unexpectedImmediateEnd && !this.hadErrorThisCycle
          ? "immediate_onend_backoff"
          : `error_backoff:${this.lastErrorCode ?? this.errorCategory ?? "unknown"}`;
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
      this.terminationReason = unexpectedImmediateEnd && !this.hadErrorThisCycle
        ? "immediate_onend_exhausted"
        : `retry_exhausted:${this.lastErrorCode ?? this.errorCategory ?? "unknown"}`;
      this.lastRestartReason = this.terminationReason;
      this.errorMessage =
        this.errorMessage ?? "Listening paused after repeated interruptions. Tap Start listening or type your command.";
      this.state = "error";
      this.emit();
      return;
    }

    // Healthy browser recognition cycle completed: restart immediately to maintain fluid conversation.
    this.totalRestarts += 1;
    if (this.lastRestartReason !== "no_speech_pause" && this.lastRestartReason !== "onend_interim_flush") {
      this.lastRestartReason = "healthy_cycle_restart";
    }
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
    this.lastDispatchStatus = "dispatching";
    this.lastDispatchProvenance = next.provenance;
    this.lastRejectedReason = null;
    this.state = "processing";
    this.emit();
    const startedAt = performance.now();

    try {
      const outcome = await this.onDispatch({
        commandId: next.commandId,
        utteranceId: next.utteranceId,
        originalText: next.originalText,
        text: next.text,
        provenance: next.provenance,
        locale: next.locale,
        languageMode: next.languageMode,
        interactionContext: next.interactionContext,
        storeId,
        cartId,
        sessionGeneration: gen,
      });

      if (!this.isCurrent(gen, storeId, cartId)) {
        return;
      }

      this.lastLatencyMs = Math.round((next.asrLatencyMs ?? 0) + (performance.now() - startedAt));
      this.hasPending = outcome.hasPendingClarifications;
      if (outcome.accepted && !outcome.rejectedReason) {
        this.lastDispatchStatus = "accepted";
        this.lastRejectedReason = null;
      } else {
        this.lastDispatchStatus = "rejected";
        this.lastRejectedReason = outcome.rejectedReason ?? outcome.feedbackText ?? "dispatch_rejected";
      }

      if (this.queue.length > 0) {
        this.activeDispatchId = null;
        await this.drainQueue(gen, storeId, cartId);
        return;
      }

      const attention = Boolean(outcome.requiresAttention || outcome.hasPendingClarifications || !outcome.accepted);
      if (outcome.feedbackText && !isSilentInteractionContext(this.interactionContext)) {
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
    } catch (err) {
      if (!this.isCurrent(gen, storeId, cartId)) {
        return;
      }
      this.lastDispatchStatus = "error";
      this.lastRejectedReason = err instanceof Error ? err.message : "dispatch_error";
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
      if (!this.interactionContextReady) {
        this.state = "reconnecting";
        this.emit();
        return;
      }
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
