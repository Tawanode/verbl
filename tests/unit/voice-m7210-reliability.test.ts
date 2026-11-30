import { describe, expect, it, vi } from "vitest";
import type { CatalogueEntry } from "@/application/repositories";
import { isLikelyIncompleteFragment } from "@/intelligence/alternatives";
import { VoiceSessionController } from "@/voice/session-controller";
import { BrowserFeedbackProvider } from "@/voice/speech-feedback";
import { BrowserSpeechProvider } from "@/voice/web-speech-provider";
import type {
  FeedbackProvider,
  FeedbackSpeakOptions,
  SpeechErrorCode,
  SpeechProvider,
  SpeechStartOptions,
} from "@/voice/types";

class LifecycleSpeechMock implements SpeechProvider {
  supported = true;
  starts = 0;
  stops = 0;
  disposes = 0;
  current: SpeechStartOptions | null = null;
  lastLocale: string | null = null;

  isSupported(): boolean {
    return this.supported;
  }

  async start(options: SpeechStartOptions): Promise<void> {
    this.starts += 1;
    this.lastLocale = options.locale;
    this.current = options;
    options.onLifecycleEvent?.({
      kind: "start_requested",
      instanceGeneration: this.starts,
    });
    options.onStart();
  }

  stop(): void {
    this.stops += 1;
  }

  dispose(): void {
    this.disposes += 1;
    this.current = null;
  }

  emitSpeechStart(): void {
    this.current?.onSpeechStart?.();
  }

  emitSpeechEnd(): void {
    this.current?.onSpeechEnd?.();
  }

  emitTranscript(utteranceId: string, text: string, final: boolean): void {
    this.current?.onEvent({
      sessionId: this.current.sessionId,
      utteranceId,
      text,
      final,
    });
  }

  emitError(code: SpeechErrorCode, message: string = code): void {
    this.current?.onError(code, message);
  }

  emitEnd(): void {
    this.current?.onEnd();
  }
}

class LifecycleFeedbackMock implements FeedbackProvider {
  supported = true;
  spoken: string[] = [];
  tones: Array<"ack" | "clarify"> = [];
  activeOptions: FeedbackSpeakOptions | null = null;

  isSupported(): boolean {
    return this.supported;
  }

  speak(text: string, options: FeedbackSpeakOptions): void {
    this.spoken.push(text);
    this.activeOptions = options;
    options.onStart?.();
  }

  playTone(kind: "ack" | "clarify"): void {
    this.tones.push(kind);
  }

  cancel(): void {
    this.activeOptions = null;
  }

  finishEnd(): void {
    const opts = this.activeOptions;
    this.activeOptions = null;
    opts?.onEnd?.();
  }

  finishError(): void {
    const opts = this.activeOptions;
    this.activeOptions = null;
    opts?.onError?.();
  }
}

class FakeBrowserRecognition {
  static instances: FakeBrowserRecognition[] = [];
  continuous = false;
  interimResults = false;
  lang = "";
  maxAlternatives = 1;
  onstart: (() => void) | null = null;
  onaudiostart: (() => void) | null = null;
  onsoundstart: (() => void) | null = null;
  onspeechstart: (() => void) | null = null;
  onspeechend: (() => void) | null = null;
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onend: (() => void) | null = null;
  aborted = false;
  stopped = false;

  constructor() {
    FakeBrowserRecognition.instances.push(this);
  }

  start(): void {
    this.onstart?.();
  }

  stop(): void {
    this.stopped = true;
  }

  abort(): void {
    this.aborted = true;
  }
}

const TEST_CATALOGUE: CatalogueEntry[] = [
  {
    productId: "sweets-p-S01",
    name: "Kaju Katli",
    variantId: "sweets-S01",
    sku: "S01",
    label: "Standard",
    barcode: null,
    dimension: "weight",
    displayUnit: "g",
    priceBasisQty: 1000,
    rateMinor: 100000,
    stockQty: 10000,
    revision: 1,
    lowStockQty: 500,
    attributes: {},
    aliases: [{ alias: "kaju katli", locale: "en-IN" }],
  },
  {
    productId: "grocery-p-G01",
    name: "Milk",
    variantId: "grocery-G01",
    sku: "G01",
    label: "Milk",
    barcode: null,
    dimension: "volume",
    displayUnit: "mL",
    priceBasisQty: 1000,
    rateMinor: 6000,
    stockQty: 50000,
    revision: 1,
    lowStockQty: 1000,
    attributes: {},
    aliases: [{ alias: "milk", locale: "en-IN" }],
  },
];

describe("M7.2.10 English continuous speech reliability & diagnostics", () => {
  it("Scenario A: executes full multi-command Sweet Shop English sequence sequentially in en-IN", async () => {
    const speech = new LifecycleSpeechMock();
    const feedback = new LifecycleFeedbackMock();
    const dispatched: string[] = [];

    const ctrl = new VoiceSessionController({
      speechProvider: speech,
      feedbackProvider: feedback,
      incompleteCoalesceMs: 0,
      onChange: () => undefined,
      onDispatch: async (input) => {
        dispatched.push(input.text);
        return {
          accepted: true,
          hasPendingClarifications: false,
          feedbackText: `Applied: ${input.text}`,
        };
      },
    });

    ctrl.setContext("sweets", "sweets-draft", false, TEST_CATALOGUE);
    ctrl.setLanguageMode("en");
    ctrl.setFeedbackMode("conversational");
    await ctrl.start();

    const commands = [
      "Add 1 L of lassi",
      "Add one kilo Kaju Katli",
      "Add one kilogram of Motichoor Laddu",
      "Add three Samosas",
      "Make Kaju Katli half",
      "Remove two Samosas",
      "Give me the bill",
    ];

    for (let i = 0; i < commands.length; i += 1) {
      const cmd = commands[i];
      speech.emitSpeechStart();
      speech.emitTranscript(`u-seq-${i}-int`, cmd.split(" ").slice(0, 2).join(" "), false);
      expect(ctrl.getSnapshot().state).toBe("hearing");
      speech.emitTranscript(`u-seq-${i}-fin`, cmd, true);
      await vi.waitFor(() => expect(dispatched).toHaveLength(i + 1));
      await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("speaking"));
      feedback.finishEnd();
      await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("listening"));
    }

    expect(dispatched).toEqual(commands);
    const diag = ctrl.getSnapshot().diagnostics;
    expect(diag.actualLocale).toBe("en-IN");
    expect(diag.interimEventCount).toBe(commands.length);
    expect(diag.finalEventCount).toBe(commands.length);
    expect(diag.lastFinalizedTranscript).toBe("Give me the bill");
    expect(diag.lastDispatchStatus).toBe("accepted");
    expect(diag.feedbackState).toBe("idle");
    expect(diag.intendedListening).toBe(true);
    expect(diag.recognitionActive).toBe(true);
  });

  it("Scenario B: recovers listening cleanly across Voice TTS end/error/cancel, Essential, and Silent modes", async () => {
    const speech = new LifecycleSpeechMock();
    const feedback = new LifecycleFeedbackMock();
    const dispatched: string[] = [];

    const ctrl = new VoiceSessionController({
      speechProvider: speech,
      feedbackProvider: feedback,
      incompleteCoalesceMs: 0,
      onChange: () => undefined,
      onDispatch: async (input) => {
        dispatched.push(input.text);
        return {
          accepted: true,
          hasPendingClarifications: false,
          feedbackText: `Spoken ${input.text}`,
        };
      },
    });

    ctrl.setContext("sweets", "sweets-draft", false);
    ctrl.setLanguageMode("en");
    ctrl.setFeedbackMode("conversational");
    await ctrl.start();

    // TTS onError must still restore listening
    speech.emitTranscript("b-1", "Add 1 L of lassi", true);
    await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("speaking"));
    expect(ctrl.getSnapshot().diagnostics.feedbackState).toBe("speaking");
    feedback.finishError();
    await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("listening"));
    expect(ctrl.getSnapshot().diagnostics.feedbackState).toBe("idle");

    // Stale cancelled utterance callback must NOT double-trigger or corrupt subsequent speaking turn
    speech.emitTranscript("b-2", "Add two samosas", true);
    await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("speaking"));
    const staleOpts = feedback.activeOptions!;
    ctrl.interruptFeedback();
    await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("listening"));
    staleOpts.onEnd?.();
    expect(ctrl.getSnapshot().state).toBe("listening");

    // Essential mode plays tone for accepted items and keeps recognition alive
    ctrl.setFeedbackMode("essential");
    speech.emitTranscript("b-3", "Add three samosas", true);
    await vi.waitFor(() => expect(dispatched).toHaveLength(3));
    expect(feedback.tones).toContain("ack");
    expect(ctrl.getSnapshot().state).toBe("listening");

    // Silent mode never speaks or plays tones
    const spokenBefore = feedback.spoken.length;
    const tonesBefore = feedback.tones.length;
    ctrl.setFeedbackMode("silent");
    speech.emitTranscript("b-4", "Add one kilo Kaju Katli", true);
    await vi.waitFor(() => expect(dispatched).toHaveLength(4));
    expect(feedback.spoken.length).toBe(spokenBefore);
    expect(feedback.tones.length).toBe(tonesBefore);
    expect(ctrl.getSnapshot().state).toBe("listening");

    // Real BrowserFeedbackProvider.cancel() invalidates active utterance callbacks
    vi.useFakeTimers();
    try {
      const ended = vi.fn();
      const fakeUtterance: Record<string, unknown> = {};
      vi.stubGlobal("SpeechSynthesisUtterance", function FakeUtterance() {
        return fakeUtterance;
      });
      vi.stubGlobal("window", {
        speechSynthesis: {
          getVoices: () => [],
          speak: () => undefined,
          cancel: () => undefined,
        },
      });
      const realFb = new BrowserFeedbackProvider();
      realFb.speak("Testing cancel safety", { locale: "en-IN", onEnd: ended });
      realFb.cancel();
      (fakeUtterance.onend as (() => void) | undefined)?.();
      await vi.advanceTimersByTimeAsync(5000);
      expect(ended).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("Scenario C: stages stalled or onend-interrupted interim transcripts without auto-execution, deduplicates late repeats after confirmation, and ignores no-speech pauses", async () => {
    vi.useFakeTimers();
    const speech = new LifecycleSpeechMock();
    const feedback = new LifecycleFeedbackMock();
    const dispatched: Array<{ text: string; provenance: string }> = [];

    try {
      const ctrl = new VoiceSessionController({
        speechProvider: speech,
        feedbackProvider: feedback,
        incompleteCoalesceMs: 1200,
        interimStallMs: 1800,
        speechEndFlushMs: 650,
        onChange: () => undefined,
        onDispatch: async (input) => {
          dispatched.push({ text: input.text, provenance: input.provenance });
          return { accepted: true, hasPendingClarifications: false };
        },
      });

      ctrl.setContext("sweets", "sweets-draft", false, TEST_CATALOGUE);
      ctrl.setLanguageMode("en");
      await ctrl.start();

      // 1. Browser fires onend with unfinalized interim -> staged safely (NOT auto-dispatched)
      speech.emitTranscript("c-int-1", "Add 1 L of lassi", false);
      expect(ctrl.getSnapshot().interimTranscript).toBe("Add 1 L of lassi");
      speech.emitEnd();
      await vi.advanceTimersByTimeAsync(1);
      expect(dispatched).toEqual([]);
      expect(ctrl.getSnapshot().interimTranscript).toBe("");
      expect(ctrl.getSnapshot().recoveredInterimTranscript).toBe("Add 1 L of lassi");
      expect(ctrl.getSnapshot().recoveredInterimReason).toBe("onend_interim_flush");

      // Operator explicitly confirms recovered interim -> dispatches with operator_confirmed_interim provenance
      expect(ctrl.confirmRecoveredInterim()).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(dispatched).toEqual([{ text: "Add 1 L of lassi", provenance: "operator_confirmed_interim" }]);
      expect(ctrl.getSnapshot().recoveredInterimTranscript).toBeNull();
      expect(ctrl.getSnapshot().diagnostics.lastFinalizedTranscript).toBe("Add 1 L of lassi");

      // 2. Repeated no-speech quiet pauses do NOT trip MAX_ERROR_RESTARTS
      for (let i = 0; i < 6; i += 1) {
        speech.emitError("no-speech", "No speech detected yet.");
        speech.emitEnd();
        await vi.advanceTimersByTimeAsync(1);
      }
      expect(ctrl.getSnapshot().intendedListening).toBe(true);
      expect(ctrl.getSnapshot().state).toBe("listening");
      expect(ctrl.getSnapshot().diagnostics.lastRestartReason).toBe("no_speech_pause");

      // 3. Stalled interim after onspeechend stages safely after speechEndFlushMs and deduplicates late matching isFinal once confirmed
      speech.emitSpeechStart();
      speech.emitTranscript("c-int-2", "Add one kilo Kaju Katli", false);
      speech.emitSpeechEnd();
      await vi.advanceTimersByTimeAsync(640);
      expect(ctrl.getSnapshot().recoveredInterimTranscript).toBeNull();
      await vi.advanceTimersByTimeAsync(20);
      expect(dispatched).toHaveLength(1);
      expect(ctrl.getSnapshot().recoveredInterimTranscript).toBe("Add one kilo Kaju Katli");
      expect(ctrl.getSnapshot().recoveredInterimReason).toBe("speech_end_flush");

      expect(ctrl.confirmRecoveredInterim()).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(dispatched).toEqual([
        { text: "Add 1 L of lassi", provenance: "operator_confirmed_interim" },
        { text: "Add one kilo Kaju Katli", provenance: "operator_confirmed_interim" },
      ]);

      // Late Chrome isFinal with identical text on same instanceGeneration is suppressed once
      speech.emitTranscript("c-fin-late", "Add one kilo Kaju Katli", true);
      await vi.advanceTimersByTimeAsync(1);
      expect(dispatched).toHaveLength(2);
      expect(ctrl.getSnapshot().diagnostics.lastRejectedReason).toBe("duplicate_confirmed_interim");

      // 4. Subsequent intentional finalized repeats execute cleanly
      speech.emitTranscript("c-fin-repeat", "Add two samosas", true);
      await vi.advanceTimersByTimeAsync(1);
      speech.emitTranscript("c-fin-repeat-2", "Add two samosas", true);
      await vi.advanceTimersByTimeAsync(1);
      expect(dispatched).toEqual([
        { text: "Add 1 L of lassi", provenance: "operator_confirmed_interim" },
        { text: "Add one kilo Kaju Katli", provenance: "operator_confirmed_interim" },
        { text: "Add two samosas", provenance: "finalized" },
        { text: "Add two samosas", provenance: "finalized" },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Scenario D & E: tracks BrowserSpeechProvider multi-resultIndex, dedups indices, detaches on stop(), and increments instanceGeneration", async () => {
    FakeBrowserRecognition.instances = [];
    vi.stubGlobal("window", {
      SpeechRecognition: FakeBrowserRecognition,
    });
    const dispatched: Array<{ id: string; text: string }> = [];

    try {
      const speech = new BrowserSpeechProvider();
      const feedback: FeedbackProvider = {
        isSupported: () => false,
        speak: vi.fn(),
        cancel: vi.fn(),
      };
      const ctrl = new VoiceSessionController({
        speechProvider: speech,
        feedbackProvider: feedback,
        incompleteCoalesceMs: 0,
        onChange: () => undefined,
        onDispatch: async (input) => {
          dispatched.push({ id: input.commandId, text: input.text });
          return { accepted: true, hasPendingClarifications: false };
        },
      });

      ctrl.setContext("sweets", "sweets-draft", false);
      ctrl.setLanguageMode("en");
      await ctrl.start();
      expect(ctrl.getSnapshot().diagnostics.instanceGeneration).toBe(1);
      const inst1 = FakeBrowserRecognition.instances[0];
      expect(inst1.lang).toBe("en-IN");

      // Multi-resultIndex event with index 0 & 1 final plus duplicate replay of index 0
      inst1.onresult?.({
        resultIndex: 0,
        results: {
          length: 2,
          0: Object.assign([{ transcript: "Add 1 L of lassi", confidence: 0.96 }], { isFinal: true, length: 1 }),
          1: Object.assign([{ transcript: "Add two samosas", confidence: 0.94 }], { isFinal: true, length: 1 }),
        },
      });
      await vi.waitFor(() => expect(dispatched).toHaveLength(2));

      // Replay resultIndex 0 on same instance -> ignored cleanly
      inst1.onresult?.({
        resultIndex: 0,
        results: {
          length: 2,
          0: Object.assign([{ transcript: "Add 1 L of lassi", confidence: 0.96 }], { isFinal: true, length: 1 }),
          1: Object.assign([{ transcript: "Add two samosas", confidence: 0.94 }], { isFinal: true, length: 1 }),
        },
      });
      await Promise.resolve();
      expect(dispatched).toHaveLength(2);

      // Healthy cycle restart creates new instanceGeneration and detaches/aborts old instance on stop
      inst1.onend?.();
      await vi.waitFor(() => expect(FakeBrowserRecognition.instances).toHaveLength(2));
      expect(ctrl.getSnapshot().diagnostics.instanceGeneration).toBe(2);
      const inst2 = FakeBrowserRecognition.instances[1];

      ctrl.stop();
      expect(inst2.aborted).toBe(true);
      expect(inst2.onresult).toBeNull();
      expect(inst2.onend).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("Scenario F: coalesces incomplete English pauses without delaying complete bill/checkout commands, and clears on stop/switch", async () => {
    vi.useFakeTimers();
    const speech = new LifecycleSpeechMock();
    const feedback = new LifecycleFeedbackMock();
    const dispatched: string[] = [];

    try {
      expect(isLikelyIncompleteFragment("Add one kilogram of", TEST_CATALOGUE, false)).toBe(true);
      expect(isLikelyIncompleteFragment("Add two packets of", TEST_CATALOGUE, false)).toBe(true);
      expect(isLikelyIncompleteFragment("Add one kilo", TEST_CATALOGUE, false)).toBe(true);
      expect(isLikelyIncompleteFragment("Remove two", TEST_CATALOGUE, false)).toBe(true);
      expect(isLikelyIncompleteFragment("Make the milk", TEST_CATALOGUE, false)).toBe(true);
      expect(isLikelyIncompleteFragment("Prepare", TEST_CATALOGUE, false)).toBe(true);

      // Complete bill/checkout commands must NEVER be delayed as fragments
      expect(isLikelyIncompleteFragment("Give me Bill", TEST_CATALOGUE, false)).toBe(false);
      expect(isLikelyIncompleteFragment("Give me the bill", TEST_CATALOGUE, false)).toBe(false);
      expect(isLikelyIncompleteFragment("Prepare the bill", TEST_CATALOGUE, false)).toBe(false);
      expect(isLikelyIncompleteFragment("Start a new bill", TEST_CATALOGUE, false)).toBe(false);

      const ctrl = new VoiceSessionController({
        speechProvider: speech,
        feedbackProvider: feedback,
        incompleteCoalesceMs: 1200,
        interimStallMs: 0,
        speechEndFlushMs: 0,
        onChange: () => undefined,
        onDispatch: async (input) => {
          dispatched.push(input.text);
          return { accepted: true, hasPendingClarifications: false };
        },
      });

      ctrl.setContext("sweets", "sweets-draft", false, TEST_CATALOGUE);
      ctrl.setLanguageMode("en");
      await ctrl.start();

      // Incomplete fragment + interim arrival extends coalesce window cleanly -> completes
      speech.emitTranscript("f-1a", "Add one kilo", true);
      expect(ctrl.getSnapshot().diagnostics.bufferedFragment).toBe("Add one kilo");
      await vi.advanceTimersByTimeAsync(900);
      speech.emitTranscript("f-1b-int", "Kaju", false);
      await vi.advanceTimersByTimeAsync(500);
      // Should still be waiting because interim extended the coalesce timer
      expect(dispatched).toEqual([]);
      speech.emitTranscript("f-1b", "Kaju Katli", true);
      await vi.advanceTimersByTimeAsync(1);
      expect(dispatched).toEqual(["Add one kilo Kaju Katli"]);
      expect(ctrl.getSnapshot().diagnostics.bufferedFragment).toBeNull();

      // Fragment pairs
      const pairs: Array<[string, string, string]> = [
        ["Add one kilogram of", "Motichoor Laddu", "Add one kilogram of Motichoor Laddu"],
        ["Add two packets of", "Maggi fourteen rupees", "Add two packets of Maggi fourteen rupees"],
        ["Remove two", "Samosas", "Remove two Samosas"],
        ["Make the milk", "Half", "Make the milk Half"],
        ["Prepare", "The bill", "Prepare The bill"],
      ];
      for (let i = 0; i < pairs.length; i += 1) {
        const [a, b, expected] = pairs[i];
        speech.emitTranscript(`p-${i}a`, a, true);
        await vi.advanceTimersByTimeAsync(400);
        speech.emitTranscript(`p-${i}b`, b, true);
        await vi.advanceTimersByTimeAsync(1);
        expect(dispatched[dispatched.length - 1]).toBe(expected);
      }

      // Complete command "Give me the bill" dispatches IMMEDIATELY with 0 delay
      speech.emitTranscript("f-bill", "Give me the bill", true);
      await vi.advanceTimersByTimeAsync(1);
      expect(dispatched[dispatched.length - 1]).toBe("Give me the bill");

      // Stale buffered fragment clears cleanly on store/context switch
      speech.emitTranscript("f-stale", "Add one kilo", true);
      expect(ctrl.getSnapshot().diagnostics.bufferedFragment).toBe("Add one kilo");
      ctrl.stop();
      expect(ctrl.getSnapshot().diagnostics.bufferedFragment).toBeNull();
      await vi.advanceTimersByTimeAsync(1500);
      expect(dispatched[dispatched.length - 1]).toBe("Give me the bill");
    } finally {
      vi.useRealTimers();
    }
  });
});
