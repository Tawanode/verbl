import { afterEach, describe, expect, it, vi } from "vitest";
import type { CatalogueEntry } from "@/application/repositories";
import { MicrophoneDiagnosticsMonitor } from "@/voice/audio-diagnostics";
import { VoiceSessionController } from "@/voice/session-controller";
import type { FeedbackProvider, FeedbackSpeakOptions } from "@/voice/types";
import { BrowserSpeechProvider } from "@/voice/web-speech-provider";

const SAMPLE_CATALOGUE: CatalogueEntry[] = [
  {
    productId: "sweets-S01",
    variantId: "sweets-S01",
    sku: "S01",
    name: "Kaju Katli",
    label: "Kaju Katli",
    barcode: null,
    dimension: "MASS",
    displayUnit: "g",
    priceBasisQty: 1000,
    rateMinor: 100000,
    stockQty: 10000,
    lowStockQty: 0,
    revision: 1,
    attributes: {},
    aliases: [{ alias: "kaju kathli", locale: "en-IN" }],
  },
];

class SilentFeedback implements FeedbackProvider {
  isSupported() {
    return true;
  }
  speak(_text: string, opts: FeedbackSpeakOptions) {
    opts.onStart?.();
    opts.onEnd?.();
  }
  cancel() {}
}

describe("M7.2.6 Microphone startup, phrase-biasing fallback, retry & diagnostic cleanup", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("handles unsupported phrase-biasing APIs, throwing phrase setters, and startup rejections with safe plain STT retry", async () => {
    class MockPhrase {
      constructor(public phrase: string, public boost?: number) {}
    }

    // 1. Phrase biasing fails asynchronously on startup (onerror before onstart) -> retries plain STT cleanly
    const createdInstances: Array<{
      lang: string;
      phrases?: unknown[];
      aborted: boolean;
      onstart: (() => void) | null;
      onerror: ((e: { error: string; message?: string }) => void) | null;
      onend: (() => void) | null;
      start(): void;
      stop(): void;
      abort(): void;
    }> = [];

    class FallbackOnErrorRecognition {
      continuous = false;
      interimResults = false;
      lang = "";
      maxAlternatives = 1;
      phrases?: unknown[];
      aborted = false;
      onstart: (() => void) | null = null;
      onerror: ((e: { error: string; message?: string }) => void) | null = null;
      onend: (() => void) | null = null;
      onresult: null = null;
      constructor() {
        createdInstances.push(this);
      }
      start() {
        if (this.phrases && this.phrases.length > 0) {
          this.onerror?.({ error: "phrases-not-supported", message: "phrases rejected" });
          return;
        }
        this.onstart?.();
      }
      stop() {}
      abort() {
        this.aborted = true;
      }
    }

    vi.stubGlobal("window", {
      SpeechRecognition: FallbackOnErrorRecognition,
      SpeechRecognitionPhrase: MockPhrase,
    });

    const provider = new BrowserSpeechProvider();
    const ctrl = new VoiceSessionController({
      speechProvider: provider,
      feedbackProvider: new SilentFeedback(),
      onDispatch: async () => ({ accepted: true, hasPendingClarifications: false }),
      onChange: () => undefined,
    });
    ctrl.setContext("sweets", "cart-1", false, SAMPLE_CATALOGUE, null);
    ctrl.setLanguageMode("en");

    await ctrl.start();
    const snap = ctrl.getSnapshot();
    expect(createdInstances).toHaveLength(2);
    expect(createdInstances[0].phrases?.length).toBeGreaterThan(0);
    expect(createdInstances[0].aborted).toBe(true);
    expect(createdInstances[1].phrases).toBeUndefined();
    expect(createdInstances[1].lang).toBe("en-IN");
    expect(snap.state).toBe("listening");
    expect(snap.diagnostics.phraseBiasingResult).toBe("rejected_fallback");
    expect(snap.diagnostics.phraseBiasingActive).toBe(false);
    expect(snap.diagnostics.onstartCount).toBe(1);

    // 2. Throwing phrase setter during unsupported runtime also recovers cleanly
    class ThrowingSetterRec {
      continuous = false;
      interimResults = false;
      lang = "";
      maxAlternatives = 1;
      onstart: (() => void) | null = null;
      onerror: null = null;
      onend: null = null;
      onresult: null = null;
      set phrases(_v: unknown[] | undefined) {
        throw new TypeError("WebIDL phrase error");
      }
      start() {
        this.onstart?.();
      }
      stop() {}
      abort() {}
    }

    vi.stubGlobal("window", {
      SpeechRecognition: ThrowingSetterRec,
      SpeechRecognitionPhrase: MockPhrase,
    });

    const p2 = new BrowserSpeechProvider();
    let started2 = false;
    await p2.start({
      sessionId: "s-2",
      locale: "en-IN",
      phraseHints: [{ phrase: "Kaju Katli", boost: 4 }],
      onStart: () => {
        started2 = true;
      },
      onEvent: () => undefined,
      onError: () => undefined,
      onEnd: () => undefined,
    });
    expect(started2).toBe(true);
  });

  it("handles immediate unexpected onend with bounded retries, terminal errors without double restart, and Retry mic reset", async () => {
    vi.useFakeTimers();

    class LifecycleFakeRec {
      static list: LifecycleFakeRec[] = [];
      continuous = false;
      interimResults = false;
      lang = "";
      maxAlternatives = 1;
      onstart: (() => void) | null = null;
      onerror: ((e: { error: string; message?: string }) => void) | null = null;
      onend: (() => void) | null = null;
      onresult: null = null;
      constructor() {
        LifecycleFakeRec.list.push(this);
      }
      start() {
        // Defer events to test explicit lifecycle control
      }
      stop() {}
      abort() {}
    }

    vi.stubGlobal("window", { SpeechRecognition: LifecycleFakeRec });

    const ctrl = new VoiceSessionController({
      speechProvider: new BrowserSpeechProvider(),
      feedbackProvider: new SilentFeedback(),
      onDispatch: async () => ({ accepted: true, hasPendingClarifications: false }),
      onChange: () => undefined,
    });
    ctrl.setContext("sweets", "cart-2", false, SAMPLE_CATALOGUE, null);

    // 1. Immediate unexpected onend (never fired onstart) retries up to MAX_ERROR_RESTARTS=2 then stops
    await ctrl.start();
    expect(LifecycleFakeRec.list).toHaveLength(1);
    LifecycleFakeRec.list[0].onend?.();
    expect(ctrl.getSnapshot().state).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(250);
    expect(LifecycleFakeRec.list).toHaveLength(2);

    LifecycleFakeRec.list[1].onend?.();
    await vi.advanceTimersByTimeAsync(600);
    expect(LifecycleFakeRec.list).toHaveLength(3);

    LifecycleFakeRec.list[2].onend?.();
    expect(ctrl.getSnapshot().state).toBe("error");
    expect(ctrl.getSnapshot().intendedListening).toBe(false);
    expect(ctrl.getSnapshot().diagnostics.terminationReason).toBe("immediate_onend_exhausted");

    // 2. Retry mic cleanly resets retry counters and establishes a fresh session
    await ctrl.start();
    expect(LifecycleFakeRec.list).toHaveLength(4);
    const activeRec = LifecycleFakeRec.list[3];
    activeRec.onstart?.();
    expect(ctrl.getSnapshot().state).toBe("listening");
    expect(ctrl.getSnapshot().diagnostics.lastErrorCode).toBeNull();

    // Old instance callbacks arriving after a new session starts MUST be ignored
    LifecycleFakeRec.list[0].onerror?.({ error: "not-allowed" });
    LifecycleFakeRec.list[0].onend?.();
    expect(ctrl.getSnapshot().state).toBe("listening");

    // 3. Terminal error (language-not-supported) followed by onend must NOT double-restart
    activeRec.onerror?.({ error: "language-not-supported", message: "en-IN unavailable" });
    activeRec.onend?.();
    await vi.advanceTimersByTimeAsync(1000);
    expect(LifecycleFakeRec.list).toHaveLength(4);
    expect(ctrl.getSnapshot().state).toBe("error");
    expect(ctrl.getSnapshot().errorCategory).toBe("language-not-supported");
    expect(ctrl.getSnapshot().diagnostics.lastErrorCode).toBe("language-not-supported");
    expect(ctrl.getSnapshot().diagnostics.lastErrorMessage).toBe("en-IN unavailable");
  });

  it("enforces exact locales for English (en-IN), Hindi (hi-IN), and Hinglish (hi-IN)", async () => {
    const langs: string[] = [];
    class LocaleFakeRec {
      continuous = false;
      interimResults = false;
      lang = "";
      maxAlternatives = 1;
      onstart: (() => void) | null = null;
      onerror: null = null;
      onend: null = null;
      onresult: null = null;
      start() {
        langs.push(this.lang);
        this.onstart?.();
      }
      stop() {}
      abort() {}
    }

    vi.stubGlobal("window", { SpeechRecognition: LocaleFakeRec });
    const ctrl = new VoiceSessionController({
      speechProvider: new BrowserSpeechProvider(),
      feedbackProvider: new SilentFeedback(),
      onDispatch: async () => ({ accepted: true, hasPendingClarifications: false }),
      onChange: () => undefined,
    });
    ctrl.setContext("sweets", "cart-loc", false, SAMPLE_CATALOGUE, null);

    ctrl.setLanguageMode("en");
    await ctrl.start();
    ctrl.setLanguageMode("hi");
    ctrl.setLanguageMode("hinglish");
    expect(langs).toEqual(["en-IN", "hi-IN", "hi-IN"]);
  });

  it("releases every diagnostic MediaStream track on stopTest/dispose and surfaces disconnected Bluetooth errors", async () => {
    const stopSpy = vi.fn();
    const removeListenerSpy = vi.fn();
    const fakeTrack = { stop: stopSpy, getSettings: () => ({ echoCancellation: true }) };
    const fakeStream = { getTracks: () => [fakeTrack], getAudioTracks: () => [fakeTrack] };

    vi.stubGlobal("navigator", {
      mediaDevices: {
        getSupportedConstraints: () => ({ deviceId: true, echoCancellation: true }),
        enumerateDevices: async () => [{ kind: "audioinput", deviceId: "bt-1", label: "Noise Buds N1 Pro" }],
        getUserMedia: vi.fn(async () => fakeStream),
        addEventListener: vi.fn(),
        removeEventListener: removeListenerSpy,
      },
    });

    const monitor = new MicrophoneDiagnosticsMonitor(() => undefined);
    await monitor.startTest("bt-1");
    expect(monitor.getSnapshot().active).toBe(true);

    monitor.stopTest();
    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(monitor.getSnapshot().active).toBe(false);

    // Disconnected Bluetooth device throws NotFoundError -> actionable message
    const err = new Error("Requested device not found");
    err.name = "NotFoundError";
    (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockRejectedValueOnce(err);
    await monitor.startTest("bt-1");
    expect(monitor.getSnapshot().active).toBe(false);
    expect(monitor.getSnapshot().error).toContain("unavailable or disconnected");

    monitor.dispose();
    expect(removeListenerSpy).toHaveBeenCalledTimes(1);
  });
});
