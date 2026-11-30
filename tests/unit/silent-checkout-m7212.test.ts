import { describe, expect, it, vi } from "vitest";
import { attachMicToggleShortcut } from "@/voice/keyboard-shortcut";
import { isSilentInteractionContext, VoiceSessionController } from "@/voice/session-controller";
import type {
  FeedbackProvider,
  FeedbackSpeakOptions,
  SpeechProvider,
  SpeechStartOptions,
  VoiceInteractionContext,
} from "@/voice/types";

class SilentCheckoutSpeechMock implements SpeechProvider {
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

  emitFinal(id: string, text: string): void {
    this.current?.onEvent({
      sessionId: this.current.sessionId,
      utteranceId: id,
      text,
      final: true,
    });
  }
}

class SilentCheckoutFeedbackMock implements FeedbackProvider {
  supported = true;
  spoken: Array<{ text: string; locale: string }> = [];
  tones: Array<"ack" | "clarify"> = [];
  cancels = 0;
  activeOpts: FeedbackSpeakOptions | null = null;

  isSupported(): boolean {
    return this.supported;
  }

  speak(text: string, options: FeedbackSpeakOptions): void {
    this.spoken.push({ text, locale: options.locale });
    this.activeOpts = options;
    options.onStart?.();
  }

  playTone(kind: "ack" | "clarify"): void {
    this.tones.push(kind);
  }

  cancel(): void {
    this.cancels += 1;
    this.activeOpts = null;
  }

  finish(): void {
    const opts = this.activeOpts;
    this.activeOpts = null;
    opts?.onEnd?.();
  }
}

describe("M7.2.12 silent voice checkout & context-aware feedback suppression", () => {
  it("classifies checkout & post-checkout contexts as silent and leaves CART_BILLING active", () => {
    expect(isSilentInteractionContext("CART_BILLING")).toBe(false);
    expect(isSilentInteractionContext("CHECKOUT_REVIEW")).toBe(true);
    expect(isSilentInteractionContext("CHECKOUT_CONFIRMATION")).toBe(true);
    expect(isSilentInteractionContext("SALE_COMPLETED")).toBe(true);
  });

  it("speaks normally in CART_BILLING (Essential & Voice), cancels ongoing TTS on checkout entry, runs checkout silently without restarts, and restores preference afterward", async () => {
    const speech = new SilentCheckoutSpeechMock();
    const feedback = new SilentCheckoutFeedbackMock();
    const dispatched: Array<{ ctx: VoiceInteractionContext; text: string }> = [];

    const ctrl = new VoiceSessionController({
      speechProvider: speech,
      feedbackProvider: feedback,
      incompleteCoalesceMs: 0,
      onChange: () => undefined,
      onDispatch: async (input) => {
        dispatched.push({ ctx: input.interactionContext, text: input.text });
        return {
          accepted: true,
          hasPendingClarifications: false,
          requiresAttention: input.text.includes("attention"),
          feedbackText: `Feedback for: ${input.text}`,
        };
      },
    });

    ctrl.setContext("sweets", "sweets-draft", false);
    ctrl.setLanguageMode("en");
    await ctrl.start();

    // 1. Essential mode in CART_BILLING plays ack tones on normal adds and speaks attention feedback
    ctrl.setFeedbackMode("essential");
    speech.emitFinal("u-1", "Add two samosas");
    await vi.waitFor(() => expect(dispatched).toHaveLength(1));
    expect(feedback.tones).toEqual(["ack"]);
    expect(feedback.spoken).toHaveLength(0);

    speech.emitFinal("u-2", "attention needed");
    await vi.waitFor(() => expect(feedback.spoken).toHaveLength(1));
    feedback.finish();
    await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("listening"));

    // 2. Voice (conversational) mode in CART_BILLING speaks ongoing feedback, which gets cancelled on checkout entry
    ctrl.setFeedbackMode("conversational");
    speech.emitFinal("u-3", "Add 1 L of lassi");
    await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("speaking"));
    expect(feedback.spoken).toHaveLength(2);
    const cancelsBeforeCheckout = feedback.cancels;

    ctrl.setInteractionContext("CHECKOUT_REVIEW", { ready: true });
    expect(feedback.cancels).toBeGreaterThan(cancelsBeforeCheckout);
    expect(ctrl.getSnapshot().feedbackMode).toBe("conversational");
    expect(ctrl.getSnapshot().feedbackMutedForContext).toBe(true);
    expect(ctrl.getSnapshot().intendedListening).toBe(true);
    await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("listening"));

    const startsInsideCheckout = speech.starts;
    const spokenBeforeCheckout = feedback.spoken.length;
    const tonesBeforeCheckout = feedback.tones.length;

    // 3. Consecutive commands in CHECKOUT_REVIEW -> CHECKOUT_CONFIRMATION -> SALE_COMPLETED never trigger TTS/tones or extra restarts
    speech.emitFinal("chk-1", "Cash payment");
    speech.emitFinal("chk-2", "Customer name Ramesh");
    await vi.waitFor(() => expect(dispatched).toHaveLength(5));

    ctrl.setInteractionContext("CHECKOUT_CONFIRMATION");
    speech.emitFinal("chk-3", "Cash received");
    speech.emitFinal("chk-4", "Confirm sale");
    await vi.waitFor(() => expect(dispatched).toHaveLength(7));
    expect(speech.starts).toBe(startsInsideCheckout);

    ctrl.setInteractionContext("SALE_COMPLETED", { ready: true });
    speech.emitFinal("post-1", "Print receipt");
    await vi.waitFor(() => expect(dispatched).toHaveLength(8));

    expect(feedback.spoken.length).toBe(spokenBeforeCheckout);
    expect(feedback.tones.length).toBe(tonesBeforeCheckout);
    expect(ctrl.getSnapshot().feedbackMode).toBe("conversational");

    // 4. Returning to CART_BILLING or starting a new bill restores original Voice feedback automatically without replaying checkout speech
    ctrl.setInteractionContext("CART_BILLING", { ready: true });
    expect(ctrl.getSnapshot().feedbackMutedForContext).toBe(false);
    expect(ctrl.getSnapshot().feedbackMode).toBe("conversational");
    expect(feedback.spoken.length).toBe(spokenBeforeCheckout);

    speech.emitFinal("cart-back-1", "Add two samosas");
    await vi.waitFor(() => expect(feedback.spoken).toHaveLength(spokenBeforeCheckout + 1));
    expect(feedback.spoken[feedback.spoken.length - 1]?.text).toBe("Feedback for: Add two samosas");
    feedback.finish();

    // 5. Manually stopped mic stays stopped across context switches; F8 toggles cleanly throughout
    const listeners = new Set<(ev: KeyboardEvent) => void>();
    const detach = attachMicToggleShortcut(
      {
        addEventListener: (_t, l) => listeners.add(l),
        removeEventListener: (_t, l) => listeners.delete(l),
      },
      () => {
        if (ctrl.getSnapshot().intendedListening) ctrl.stop();
        else void ctrl.start();
      },
    );
    const pressF8 = () => {
      const ev = { key: "F8", preventDefault: () => undefined } as unknown as KeyboardEvent;
      for (const l of listeners) l(ev);
    };

    pressF8();
    expect(ctrl.getSnapshot().intendedListening).toBe(false);
    const startsWhenStopped = speech.starts;
    ctrl.setInteractionContext("CHECKOUT_REVIEW", { ready: true });
    expect(ctrl.getSnapshot().intendedListening).toBe(false);
    expect(speech.starts).toBe(startsWhenStopped);

    pressF8();
    await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("listening"));
    expect(speech.starts).toBe(startsWhenStopped + 1);

    detach();
    ctrl.dispose();
  });
});
