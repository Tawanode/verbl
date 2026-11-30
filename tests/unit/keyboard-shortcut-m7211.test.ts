import { describe, expect, it, vi } from "vitest";
import {
  attachMicToggleShortcut,
  isMicToggleShortcutEvent,
  MIC_TOGGLE_SHORTCUT_KEY,
  type ShortcutTarget,
} from "@/voice/keyboard-shortcut";
import { VoiceSessionController } from "@/voice/session-controller";
import type {
  FeedbackProvider,
  FeedbackSpeakOptions,
  SpeechErrorCode,
  SpeechProvider,
  SpeechStartOptions,
} from "@/voice/types";

class FakeShortcutTarget implements ShortcutTarget {
  listeners = new Set<(event: KeyboardEvent) => void>();

  addEventListener(type: "keydown", listener: (event: KeyboardEvent) => void): void {
    if (type === "keydown") this.listeners.add(listener);
  }

  removeEventListener(type: "keydown", listener: (event: KeyboardEvent) => void): void {
    if (type === "keydown") this.listeners.delete(listener);
  }

  dispatch(init: Partial<KeyboardEvent> & { key: string }): { defaultPrevented: boolean } {
    let prevented = Boolean(init.defaultPrevented);
    const ev = {
      key: init.key,
      repeat: init.repeat ?? false,
      ctrlKey: init.ctrlKey ?? false,
      altKey: init.altKey ?? false,
      metaKey: init.metaKey ?? false,
      shiftKey: init.shiftKey ?? false,
      isComposing: init.isComposing ?? false,
      keyCode: init.keyCode ?? 0,
      get defaultPrevented() {
        return prevented;
      },
      preventDefault() {
        prevented = true;
      },
    } as unknown as KeyboardEvent;
    for (const listener of [...this.listeners]) {
      listener(ev);
    }
    return { defaultPrevented: prevented };
  }
}

class ShortcutSpeechMock implements SpeechProvider {
  supported = true;
  starts = 0;
  stops = 0;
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

class ShortcutFeedbackMock implements FeedbackProvider {
  supported = true;
  spoken: string[] = [];
  cancelled = 0;
  activeOpts: FeedbackSpeakOptions | null = null;

  isSupported(): boolean {
    return this.supported;
  }

  speak(text: string, options: FeedbackSpeakOptions): void {
    this.spoken.push(text);
    this.activeOpts = options;
    options.onStart?.();
  }

  cancel(): void {
    this.cancelled += 1;
    this.activeOpts = null;
  }
}

describe("M7.2.11 F8 keyboard microphone shortcut", () => {
  it("filters key repeats, modifiers, IME composition, and unrelated keys and detaches cleanly", () => {
    expect(isMicToggleShortcutEvent({ key: MIC_TOGGLE_SHORTCUT_KEY })).toBe(true);
    expect(isMicToggleShortcutEvent({ key: "F8", repeat: true })).toBe(false);
    expect(isMicToggleShortcutEvent({ key: "F8", ctrlKey: true })).toBe(false);
    expect(isMicToggleShortcutEvent({ key: "F8", altKey: true })).toBe(false);
    expect(isMicToggleShortcutEvent({ key: "F8", metaKey: true })).toBe(false);
    expect(isMicToggleShortcutEvent({ key: "F8", shiftKey: true })).toBe(false);
    expect(isMicToggleShortcutEvent({ key: "F8", isComposing: true })).toBe(false);
    expect(isMicToggleShortcutEvent({ key: "F8", keyCode: 229 })).toBe(false);
    expect(isMicToggleShortcutEvent({ key: "F8", defaultPrevented: true })).toBe(false);
    expect(isMicToggleShortcutEvent({ key: "Enter" })).toBe(false);
    expect(isMicToggleShortcutEvent({ key: "F7" })).toBe(false);

    const target = new FakeShortcutTarget();
    const onToggle = vi.fn();
    const detach = attachMicToggleShortcut(target, onToggle);

    expect(target.listeners.size).toBe(1);

    // Unmodified F8 toggles and prevents default
    const res1 = target.dispatch({ key: "F8" });
    expect(res1.defaultPrevented).toBe(true);
    expect(onToggle).toHaveBeenCalledTimes(1);

    // Held repeat / modified / unrelated keys do not toggle or prevent default
    expect(target.dispatch({ key: "F8", repeat: true }).defaultPrevented).toBe(false);
    expect(target.dispatch({ key: "F8", ctrlKey: true }).defaultPrevented).toBe(false);
    expect(target.dispatch({ key: "F9" }).defaultPrevented).toBe(false);
    expect(onToggle).toHaveBeenCalledTimes(1);

    // Unmount cleanup removes listener cleanly
    detach();
    expect(target.listeners.size).toBe(0);
    target.dispatch({ key: "F8" });
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("toggles VoiceSessionController cleanly across TTS speaking, recoverable error retry, and checkout readiness", async () => {
    const speech = new ShortcutSpeechMock();
    const feedback = new ShortcutFeedbackMock();

    const ctrl = new VoiceSessionController({
      speechProvider: speech,
      feedbackProvider: feedback,
      incompleteCoalesceMs: 0,
      onChange: () => undefined,
      onDispatch: async () => ({
        accepted: true,
        hasPendingClarifications: false,
        feedbackText: "Added two samosas. Total ₹30.00.",
      }),
    });

    ctrl.setContext("sweets", "sweets-draft", false);
    ctrl.setLanguageMode("en");
    ctrl.setFeedbackMode("conversational");

    let ready = true;
    const toggle = () => {
      if (ctrl.getSnapshot().intendedListening) {
        ctrl.stop();
      } else if (ready) {
        void ctrl.start();
      }
    };

    const target = new FakeShortcutTarget();
    const detach = attachMicToggleShortcut(target, toggle);

    // Never auto-starts on mount
    expect(ctrl.getSnapshot().intendedListening).toBe(false);
    expect(speech.starts).toBe(0);

    // First F8 starts listening
    target.dispatch({ key: "F8" });
    await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("listening"));
    expect(speech.starts).toBe(1);

    // Hold F8 (repeat=true) does not stop listening
    target.dispatch({ key: "F8", repeat: true });
    expect(ctrl.getSnapshot().intendedListening).toBe(true);

    // Speak outcome -> press F8 while Verbl is speaking -> stops feedback and does NOT restart recognition
    speech.emitTranscript("k-1", "Add two samosas", true);
    await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("speaking"));
    const staleSpeakOpts = feedback.activeOpts!;

    target.dispatch({ key: "F8" });
    expect(ctrl.getSnapshot().intendedListening).toBe(false);
    expect(ctrl.getSnapshot().state).toBe("stopped");
    expect(feedback.cancelled).toBeGreaterThanOrEqual(1);
    const startsAfterStop = speech.starts;
    staleSpeakOpts.onEnd?.();
    await Promise.resolve();
    expect(ctrl.getSnapshot().intendedListening).toBe(false);
    expect(speech.starts).toBe(startsAfterStop);

    // Recoverable error -> F8 invokes retry cleanly
    target.dispatch({ key: "F8" });
    await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("listening"));
    speech.emitError("audio-capture", "Mic unavailable");
    expect(ctrl.getSnapshot().state).toBe("error");
    expect(ctrl.getSnapshot().intendedListening).toBe(false);

    target.dispatch({ key: "F8" });
    await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("listening"));

    // Stop via F8, transition to loading checkout quote (ready=false) -> F8 while quote not ready waits safely
    target.dispatch({ key: "F8" });
    ctrl.setInteractionContext("CHECKOUT_REVIEW", { ready: false });
    target.dispatch({ key: "F8" });
    expect(ctrl.getSnapshot().state).toBe("reconnecting");
    const startsBeforeQuoteReady = speech.starts;
    ctrl.markInteractionContextReady();
    await vi.waitFor(() => expect(ctrl.getSnapshot().state).toBe("listening"));
    expect(speech.starts).toBe(startsBeforeQuoteReady + 1);

    // Guard blocks start when external cart readiness is false
    ctrl.stop();
    ready = false;
    const startsBeforeBlocked = speech.starts;
    target.dispatch({ key: "F8" });
    expect(ctrl.getSnapshot().intendedListening).toBe(false);
    expect(speech.starts).toBe(startsBeforeBlocked);

    detach();
    ctrl.dispose();
  });
});
