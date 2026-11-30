import { describe, expect, it, vi } from "vitest";
import { VoiceSessionController } from "@/voice/session-controller";
import { BrowserFeedbackProvider } from "@/voice/speech-feedback";
import { BrowserSpeechProvider } from "@/voice/web-speech-provider";
import type {
  FeedbackProvider,
  FeedbackSpeakOptions,
  SpeechProvider,
  SpeechStartOptions,
} from "@/voice/types";

class FakeRecognitionInstance {
  static instances: FakeRecognitionInstance[] = [];
  continuous = false;
  interimResults = false;
  lang = "";
  maxAlternatives = 1;
  onstart: (() => void) | null = null;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  onend: (() => void) | null = null;
  started = false;
  aborted = false;

  constructor() {
    FakeRecognitionInstance.instances.push(this);
  }

  start(): void {
    this.started = true;
    this.onstart?.();
  }

  stop(): void {
    // Real Web Speech stop() ends recognition asynchronously rather than clearing handles inline
  }

  abort(): void {
    this.aborted = true;
  }
}

describe("M7.2.4 production test-hook security & BrowserSpeechProvider locale verification", () => {
  it("ignores __VERBL_TEST_FEEDBACK_PROVIDER__ and __VERBL_TEST_SPEECH_PROVIDER__ in production even if E2E flag is set", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_VERBL_E2E", "1");
    vi.stubGlobal("window", {
      get __VERBL_TEST_SPEECH_PROVIDER__() {
        throw new Error("Production accessed __VERBL_TEST_SPEECH_PROVIDER__");
      },
      get __VERBL_TEST_FEEDBACK_PROVIDER__() {
        throw new Error("Production accessed __VERBL_TEST_FEEDBACK_PROVIDER__");
      },
    });
    try {
      const speech = new BrowserSpeechProvider();
      expect(speech.isSupported()).toBe(false);
      expect(speech.getCapabilities().speechSupported).toBe(false);

      const feedback = new BrowserFeedbackProvider();
      expect(feedback.isSupported()).toBe(false);
      const onEnd = vi.fn();
      feedback.speak("Confirm sale", { locale: "en-IN", onEnd });
      expect(onEnd).toHaveBeenCalledTimes(1);
      feedback.playTone("ack");
      feedback.cancel();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("allows __VERBL_TEST_FEEDBACK_PROVIDER__ only in explicit development E2E mode", () => {
    const speakSpy = vi.fn();
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_VERBL_E2E", "1");
    vi.stubGlobal("window", {
      __VERBL_TEST_FEEDBACK_PROVIDER__: {
        isSupported: () => true,
        speak: speakSpy,
        cancel: vi.fn(),
      },
    });
    try {
      const feedback = new BrowserFeedbackProvider();
      expect(feedback.isSupported()).toBe(true);
      feedback.speak("Total is ₹515.00.", { locale: "en-IN" });
      expect(speakSpy).toHaveBeenCalledWith("Total is ₹515.00.", { locale: "en-IN" });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("sets real SpeechRecognition.lang to en-IN / hi-IN and aborts stale instance on language switches", async () => {
    FakeRecognitionInstance.instances = [];
    vi.stubGlobal("window", {
      SpeechRecognition: FakeRecognitionInstance,
    });
    const dispatched: string[] = [];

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
          dispatched.push(`${input.locale}:${input.text}`);
          return { accepted: true, hasPendingClarifications: false };
        },
      });

      ctrl.setContext("sweets", "sweets-draft", false);
      ctrl.setLanguageMode("en");
      await ctrl.start();

      expect(FakeRecognitionInstance.instances).toHaveLength(1);
      const enInst = FakeRecognitionInstance.instances[0];
      expect(enInst.lang).toBe("en-IN");
      expect(ctrl.getSnapshot().intendedListening).toBe(true);

      // Switch to Hinglish while active -> aborts EN instance, starts HI instance cleanly
      ctrl.setLanguageMode("hinglish");
      await vi.waitFor(() => expect(FakeRecognitionInstance.instances).toHaveLength(2));
      const hiInst = FakeRecognitionInstance.instances[1];
      expect(enInst.aborted).toBe(true);
      expect(hiInst.lang).toBe("hi-IN");
      expect(ctrl.getSnapshot().intendedListening).toBe(true);

      // Late event on aborted EN handler is inert (cleared on dispose)
      expect(enInst.onresult).toBeNull();
      expect(dispatched).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not report listening or restart recognition while checkout quote is still loading after TTS", async () => {
    let speakOpts: FeedbackSpeakOptions | null = null;
    let starts = 0;
    const speech: SpeechProvider = {
      isSupported: () => true,
      async start(opts: SpeechStartOptions) {
        starts += 1;
        opts.onStart();
      },
      stop: vi.fn(),
      dispose: vi.fn(),
    };
    const feedback: FeedbackProvider = {
      isSupported: () => true,
      speak: vi.fn((_t, opts: FeedbackSpeakOptions) => {
        speakOpts = opts;
        opts.onStart?.();
      }),
      cancel: vi.fn(),
    };

    const ctrl = new VoiceSessionController({
      speechProvider: speech,
      feedbackProvider: feedback,
      incompleteCoalesceMs: 0,
      onChange: () => undefined,
      onDispatch: async () => ({ accepted: true, hasPendingClarifications: false }),
    });

    ctrl.setContext("sweets", "sweets-draft", false);
    await ctrl.start();
    expect(starts).toBe(1);

    // Ongoing CART_BILLING TTS gets cancelled upon entering CHECKOUT_REVIEW while quote loads
    ctrl.speakOutcome("Your bill is ready for review.", true);
    expect(ctrl.getSnapshot().state).toBe("speaking");
    expect(feedback.speak).toHaveBeenCalledTimes(1);

    const cancelsBefore = vi.mocked(feedback.cancel).mock.calls.length;
    ctrl.setInteractionContext("CHECKOUT_REVIEW", { ready: false });
    expect(vi.mocked(feedback.cancel).mock.calls.length).toBeGreaterThan(cancelsBefore);
    expect(ctrl.getSnapshot().state).toBe("reconnecting");

    // Checkout speakOutcome is silently suppressed while quote loads (does not start TTS or recognition early)
    ctrl.speakOutcome("Checkout review", true);
    expect(feedback.speak).toHaveBeenCalledTimes(1);
    (speakOpts as FeedbackSpeakOptions | null)?.onEnd?.();
    expect(ctrl.getSnapshot().state).toBe("reconnecting");
    expect(starts).toBe(1);

    // Once quote is ready, recognition starts cleanly without restarting for suppressed speech
    ctrl.markInteractionContextReady();
    await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("listening"));
    expect(starts).toBe(2);
  });
});
