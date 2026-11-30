import { describe, expect, it, vi } from "vitest";
import type { CatalogueEntry } from "@/application/repositories";
import {
  isLikelyIncompleteFragment,
  selectBestTranscriptAlternative,
} from "@/intelligence/alternatives";
import { MAX_ERROR_RESTARTS, VoiceSessionController } from "@/voice/session-controller";
import { BrowserSpeechProvider } from "@/voice/web-speech-provider";
import type {
  FeedbackProvider,
  FeedbackSpeakOptions,
  SpeechErrorCode,
  SpeechProvider,
  SpeechStartOptions,
} from "@/voice/types";

class MockSpeechProvider implements SpeechProvider {
  supported = true;
  starts = 0;
  stops = 0;
  disposes = 0;
  current: SpeechStartOptions | null = null;

  isSupported(): boolean {
    return this.supported;
  }

  async start(options: SpeechStartOptions): Promise<void> {
    this.starts += 1;
    this.current = options;
    options.onStart();
  }

  stop(): void {
    this.stops += 1;
  }

  dispose(): void {
    this.disposes += 1;
    this.current = null;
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

class MockFeedbackProvider implements FeedbackProvider {
  supported = true;
  spoken: string[] = [];
  cancellations = 0;
  activeOptions: FeedbackSpeakOptions | null = null;

  isSupported(): boolean {
    return this.supported;
  }

  speak(text: string, options: FeedbackSpeakOptions): void {
    this.spoken.push(text);
    this.activeOptions = options;
    options.onStart?.();
  }

  cancel(): void {
    this.cancellations += 1;
    this.activeOptions = null;
  }

  finish(): void {
    const opts = this.activeOptions;
    this.activeOptions = null;
    opts?.onEnd?.();
  }
}

it("ignores the E2E speech provider in production even if the test flag is set", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_VERBL_E2E", "1");
  vi.stubGlobal("window", {
    get __VERBL_TEST_SPEECH_PROVIDER__() {
      throw new Error("Production consulted the E2E provider");
    },
  });
  try {
    const provider = new BrowserSpeechProvider();
    const onError = vi.fn();
    expect(provider.isSupported()).toBe(false);
    expect(provider.getCapabilities().speechSupported).toBe(false);
    await provider.start({
      sessionId: "production", locale: "en-IN",
      onStart: vi.fn(), onEnd: vi.fn(), onEvent: vi.fn(), onError,
    });
    expect(onError).toHaveBeenCalledWith("unsupported", expect.any(String));
    provider.stop();
    provider.dispose();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

describe("M4 VoiceSessionController simulated lifecycle safeguards", () => {
  it("never starts automatically, ignores interim transcripts, and deduplicates final utterance IDs", async () => {
    const speech = new MockSpeechProvider();
    const feedback = new MockFeedbackProvider();
  feedback.supported = false;
  const dispatched: { commandId: string; text: string }[] = [];
  let seq = 0;

  const ctrl = new VoiceSessionController({
    speechProvider: speech,
    feedbackProvider: feedback,
    incompleteCoalesceMs: 0,
    createId: () => `cmd-${++seq}`,
      onChange: () => undefined,
      onDispatch: async (input) => {
        dispatched.push({ commandId: input.commandId, text: input.text });
        return { accepted: true, hasPendingClarifications: false };
      },
    });

    ctrl.setContext("sweets", "sweets-draft", false);
    expect(speech.starts).toBe(0);
    expect(ctrl.getSnapshot().state).toBe("idle");

    await ctrl.start();
    expect(ctrl.getSnapshot().state).toBe("listening");

    // Interim transcript must never dispatch
    speech.emitTranscript("u-1", "750 gram", false);
    expect(ctrl.getSnapshot().interimTranscript).toBe("750 gram");
    expect(dispatched).toHaveLength(0);

    // Duplicate final utteranceId dispatches only once
    speech.emitTranscript("u-1", "750 gram kaju katli", true);
    speech.emitTranscript("u-1", "750 gram kaju katli", true);
    await vi.waitFor(() => expect(dispatched).toHaveLength(1));
    expect(dispatched[0]).toEqual({ commandId: "cmd-1", text: "750 gram kaju katli" });

    // Deliberate repeat with fresh utteranceId gets a fresh commandId
    speech.emitTranscript("u-2", "750 gram kaju katli", true);
    await vi.waitFor(() => expect(dispatched).toHaveLength(2));
    expect(dispatched[1].commandId).toBe("cmd-2");
  });

  it("discards late events after stop() or store/cart context switch", async () => {
    const speech = new MockSpeechProvider();
    const feedback = new MockFeedbackProvider();
    const dispatched: string[] = [];

    const ctrl = new VoiceSessionController({
      speechProvider: speech,
      feedbackProvider: feedback,
      onChange: () => undefined,
      onDispatch: async (input) => {
        dispatched.push(`${input.storeId}:${input.text}`);
        return { accepted: true, hasPendingClarifications: false };
      },
    });

    ctrl.setContext("sweets", "sweets-draft", false);
    await ctrl.start();
    const staleCallbacks = speech.current!;

    // Switch store while recognition callbacks might still fire late
    ctrl.setContext("grocery", "grocery-draft", false);
    expect(ctrl.getSnapshot().intendedListening).toBe(false);

    staleCallbacks.onEvent({
      sessionId: staleCallbacks.sessionId,
      utteranceId: "late-1",
      text: "two samose",
      final: true,
    });

    await Promise.resolve();
    expect(dispatched).toEqual([]);
  });

  it("continues seamlessly across healthy STT pauses, bounds error restarts, and halts cleanly on permission denial", async () => {
    const speech = new MockSpeechProvider();
    const feedback = new MockFeedbackProvider();
    const ctrl = new VoiceSessionController({
      speechProvider: speech,
      feedbackProvider: feedback,
      incompleteCoalesceMs: 0,
      onChange: () => undefined,
      onDispatch: async () => ({ accepted: true, hasPendingClarifications: false }),
    });

    ctrl.setContext("sweets", "sweets-draft", false);
    await ctrl.start();
    expect(speech.starts).toBe(1);

    // Healthy pause cycles must keep continuous listening alive beyond MAX_ERROR_RESTARTS
    for (let i = 0; i < 4; i += 1) {
      speech.emitEnd();
      await Promise.resolve();
    }
    expect(speech.starts).toBe(5);
    expect(ctrl.getSnapshot().intendedListening).toBe(true);
    expect(ctrl.getSnapshot().restartCount).toBe(4);

    // Bounded error restarts stop cleanly once exhausted
    vi.useFakeTimers();
    try {
      for (let i = 0; i <= MAX_ERROR_RESTARTS; i += 1) {
        speech.emitError("network", "Network dropout");
        speech.emitEnd();
        await vi.advanceTimersByTimeAsync(700);
      }
    } finally {
      vi.useRealTimers();
    }
    expect(ctrl.getSnapshot().intendedListening).toBe(false);
    expect(ctrl.getSnapshot().state).toBe("error");
    expect(ctrl.getSnapshot().errorCategory).toBe("network");

    await ctrl.start();
    speech.emitError("not-allowed", "Permission denied");
    expect(ctrl.getSnapshot().state).toBe("error");
    expect(ctrl.getSnapshot().intendedListening).toBe(false);

    speech.supported = false;
    await ctrl.start();
    expect(ctrl.getSnapshot().state).toBe("error");
  });

  it("isolates TTS playback in conversational mode, keeps essential mode non-interrupting, and supports interruptFeedback()", async () => {
    const speech = new MockSpeechProvider();
    const feedback = new MockFeedbackProvider();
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
          feedbackText: "Updated Samosa. Total ₹30.00.",
        };
      },
    });

    ctrl.setContext("sweets", "sweets-draft", false);
    await ctrl.start();

    // Essential default must NOT interrupt recognition with TTS on ordinary accepted additions
    speech.emitTranscript("u-essential", "two samose", true);
    await vi.waitFor(() => expect(dispatched).toEqual(["two samose"]));
    expect(feedback.spoken).toEqual([]);
    expect(ctrl.getSnapshot().state).toBe("listening");

    // Conversational mode speaks and isolates recognition until finished or interrupted
    ctrl.setFeedbackMode("conversational");
    speech.emitTranscript("u-1", "two samose", true);

    await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("speaking"));
    expect(speech.stops).toBeGreaterThanOrEqual(1);
    expect(feedback.spoken).toEqual(["Updated Samosa. Total ₹30.00."]);

    // Simulated acoustic loopback during TTS must be ignored
    speech.emitTranscript("u-self", "two samose", true);
    expect(dispatched).toEqual(["two samose", "two samose"]);

    // After TTS finishes, listening resumes cleanly
    feedback.finish();
    await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("listening"));

    // Interrupting TTS resumes listening immediately
    speech.emitTranscript("u-2", "two samose", true);
    await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("speaking"));
    ctrl.interruptFeedback();
    expect(feedback.cancellations).toBeGreaterThanOrEqual(1);
    await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("listening"));
  });

  it("coalesces incomplete quantity/unit fragments across brief pauses and evaluates recognition alternatives safely", async () => {
    vi.useFakeTimers();
    const speech = new MockSpeechProvider();
    const feedback = new MockFeedbackProvider();
    const dispatched: string[] = [];
    try {
      const ctrl = new VoiceSessionController({
        speechProvider: speech,
        feedbackProvider: feedback,
        incompleteCoalesceMs: 100,
        onChange: () => undefined,
        onDispatch: async (input) => {
          dispatched.push(input.text);
          return { accepted: true, hasPendingClarifications: false };
        },
      });
      ctrl.setContext("sweets", "sweets-draft", false);
      await ctrl.start();

      expect(isLikelyIncompleteFragment("साढ़े सात सौ ग्राम", [], false)).toBe(true);
      speech.emitTranscript("frag-1", "साढ़े सात सौ ग्राम", true);
      expect(dispatched).toEqual([]);

      await vi.advanceTimersByTimeAsync(50);
      speech.emitTranscript("frag-2", "काजू कतली", true);
      await vi.advanceTimersByTimeAsync(1);
      expect(dispatched).toEqual(["साढ़े सात सौ ग्राम काजू कतली"]);
    } finally {
      vi.useRealTimers();
    }

    const catalogue: CatalogueEntry[] = [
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
        stockQty: 5000,
        revision: 1,
        lowStockQty: 500,
        attributes: {},
        aliases: [
          { alias: "kaju katli", locale: "en-IN" },
          { alias: "काजू कतली", locale: "hi-IN" },
        ],
      },
      {
        productId: "sweets-p-S03",
        name: "Samosa",
        variantId: "sweets-S03",
        sku: "S03",
        label: "Piece",
        barcode: null,
        dimension: "count",
        displayUnit: "piece",
        priceBasisQty: 1,
        rateMinor: 1500,
        stockQty: 100,
        revision: 1,
        lowStockQty: 10,
        attributes: {},
        aliases: [
          { alias: "samosa", locale: "en-IN" },
          { alias: "समोसा", locale: "hi-IN" },
          { alias: "समोसे", locale: "hi-IN" },
        ],
      },
    ];

    const pickedAlt = selectBestTranscriptAlternative(
      [{ text: "750 gram kaju cat lee" }, { text: "750 gram kaju katli" }],
      catalogue,
      null,
    );
    expect(pickedAlt).toEqual({
      status: "selected",
      text: "750 gram kaju katli",
      reason: "alternative_matched",
    });

    const conflict = selectBestTranscriptAlternative(
      [{ text: "दो समोसे" }, { text: "दो सौ ग्राम काजू कतली" }],
      catalogue,
      null,
    );
    expect(conflict.status).toBe("conflict");
  });

  it("coalesces natural Hindi pause fragments like 'सात समोसे और' + 'डाल दो' and 'Bill बना' + 'दे'", async () => {
    vi.useFakeTimers();
    const speech = new MockSpeechProvider();
    const feedback = new MockFeedbackProvider();
    const dispatched: string[] = [];
    try {
      const ctrl = new VoiceSessionController({
        speechProvider: speech,
        feedbackProvider: feedback,
        onChange: () => undefined,
        onDispatch: async (input) => {
          dispatched.push(input.text);
          return { accepted: true, hasPendingClarifications: false };
        },
      });
      ctrl.setContext("sweets", "sweets-draft", false);
      await ctrl.start();

      expect(isLikelyIncompleteFragment("सात समोसे और", [], false)).toBe(true);
      expect(isLikelyIncompleteFragment("Bill बना", [], false)).toBe(true);

      speech.emitTranscript("m42-1a", "सात समोसे और", true);
      await vi.advanceTimersByTimeAsync(550);
      expect(dispatched).toEqual([]);

      speech.emitTranscript("m42-1b", "डाल दो", true);
      await vi.advanceTimersByTimeAsync(1);
      expect(dispatched).toEqual(["सात समोसे और डाल दो"]);

      speech.emitTranscript("m42-2a", "Bill बना", true);
      await vi.advanceTimersByTimeAsync(400);
      speech.emitTranscript("m42-2b", "दे", true);
      await vi.advanceTimersByTimeAsync(1);
      expect(dispatched).toEqual(["सात समोसे और डाल दो", "Bill बना दे"]);
    } finally {
      vi.useRealTimers();
    }
  });
});
