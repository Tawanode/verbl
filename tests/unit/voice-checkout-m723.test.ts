import { describe, expect, it, vi } from "vitest";
import { VoiceSessionController } from "@/voice/session-controller";
import type {
  FeedbackProvider,
  FeedbackSpeakOptions,
  SpeechErrorCode,
  SpeechProvider,
  SpeechStartOptions,
} from "@/voice/types";

class CheckoutMockSpeechProvider implements SpeechProvider {
  supported = true;
  starts = 0;
  stops = 0;
  disposes = 0;
  startedLocales: string[] = [];
  current: SpeechStartOptions | null = null;

  isSupported(): boolean {
    return this.supported;
  }

  async start(options: SpeechStartOptions): Promise<void> {
    this.starts += 1;
    this.startedLocales.push(options.locale);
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
}

class CheckoutMockFeedbackProvider implements FeedbackProvider {
  supported = true;
  spoken: { text: string; locale: string }[] = [];

  isSupported(): boolean {
    return this.supported;
  }

  speak(text: string, options: FeedbackSpeakOptions): void {
    this.spoken.push({ text, locale: options.locale });
    options.onStart?.();
    options.onEnd?.();
  }

  cancel(): void {
    // no-op
  }
}

describe("M7.2.3 VoiceSessionController language lifecycle & checkout context transitions", () => {
  it("maps en -> en-IN and hi/hinglish -> hi-IN, disposes recognizer cleanly on switch, and discards stale callbacks", async () => {
    const speech = new CheckoutMockSpeechProvider();
    const feedback = new CheckoutMockFeedbackProvider();
    const dispatched: { locale: string; languageMode: string; text: string }[] = [];

    const ctrl = new VoiceSessionController({
      speechProvider: speech,
      feedbackProvider: feedback,
      incompleteCoalesceMs: 0,
      onChange: () => undefined,
      onDispatch: async (input) => {
        dispatched.push({
          locale: input.locale,
          languageMode: input.languageMode,
          text: input.text,
        });
        return { accepted: true, hasPendingClarifications: false, feedback: "Added" };
      },
    });

    ctrl.setContext("grocery", "grocery-draft", false);
    ctrl.setLanguageMode("en");
    expect(ctrl.getSnapshot().locale).toBe("en-IN");
    expect(ctrl.getSnapshot().languageMode).toBe("en");

    await ctrl.start();
    expect(speech.startedLocales).toEqual(["en-IN"]);
    const enCallbacks = speech.current!;

    // Switch English -> Hinglish while actively listening
    ctrl.setLanguageMode("hinglish");
    await vi.waitFor(() => expect(speech.startedLocales).toEqual(["en-IN", "hi-IN"]));
    expect(speech.disposes).toBeGreaterThanOrEqual(1);
    expect(ctrl.getSnapshot().locale).toBe("hi-IN");
    expect(ctrl.getSnapshot().languageMode).toBe("hinglish");

    // Late callback from old English recognizer must be dropped silently
    enCallbacks.onEvent({
      sessionId: enCallbacks.sessionId,
      utteranceId: "stale-en",
      text: "Add milk",
      final: true,
    });
    await Promise.resolve();
    expect(dispatched).toEqual([]);

    // Active hi-IN callback executes cleanly
    speech.emitTranscript("hi-1", "एक किलो चीनी", true);
    await vi.waitFor(() => expect(dispatched).toHaveLength(1));
    expect(dispatched[0]).toEqual({
      locale: "hi-IN",
      languageMode: "hinglish",
      text: "एक किलो चीनी",
    });

    // Switch Hinglish -> Hindi keeps hi-IN without resetting cart
    ctrl.setLanguageMode("hi");
    expect(ctrl.getSnapshot().locale).toBe("hi-IN");
  });

  it("pauses active listening while checkout loads, resumes once ready, and keeps manual checkout mic OFF", async () => {
    const speech = new CheckoutMockSpeechProvider();
    const feedback = new CheckoutMockFeedbackProvider();
    const contexts: string[] = [];

    const ctrl = new VoiceSessionController({
      speechProvider: speech,
      feedbackProvider: feedback,
      incompleteCoalesceMs: 0,
      onChange: () => undefined,
      onDispatch: async (input) => {
        contexts.push(input.interactionContext);
        return { accepted: true, hasPendingClarifications: false };
      },
    });

    ctrl.setContext("sweets", "sweets-draft", false);
    await ctrl.start();
    expect(ctrl.getSnapshot().state).toBe("listening");
    expect(ctrl.getSnapshot().interactionContext).toBe("CART_BILLING");

    // Transition via voice to CHECKOUT_REVIEW while quote is still loading
    const startsBeforeCheckout = speech.starts;
    ctrl.setInteractionContext("CHECKOUT_REVIEW", { ready: false });
    expect(ctrl.getSnapshot().intendedListening).toBe(true);
    expect(ctrl.getSnapshot().state).toBe("reconnecting");
    expect(speech.starts).toBe(startsBeforeCheckout);

    // Once quote is ready, active mic resumes automatically in CHECKOUT_REVIEW
    ctrl.markInteractionContextReady();
    await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("listening"));
    expect(speech.starts).toBe(startsBeforeCheckout + 1);
    expect(ctrl.getSnapshot().interactionContext).toBe("CHECKOUT_REVIEW");

    // Short fragment like "Cash" must dispatch immediately in checkout without cart 600ms coalesce hold
    speech.emitTranscript("chk-1", "Cash", true);
    await vi.waitFor(() => expect(contexts).toEqual(["CHECKOUT_REVIEW"]));

    // Return to cart preserves listening
    ctrl.setInteractionContext("CART_BILLING", { ready: true });
    await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("listening"));

    // Stop mic and open checkout manually -> mic stays OFF
    ctrl.stop();
    expect(ctrl.getSnapshot().intendedListening).toBe(false);
    ctrl.setInteractionContext("CHECKOUT_REVIEW", { ready: false });
    ctrl.markInteractionContextReady();
    await Promise.resolve();
    expect(ctrl.getSnapshot().intendedListening).toBe(false);
    expect(ctrl.getSnapshot().state).toBe("idle");
  });
});
