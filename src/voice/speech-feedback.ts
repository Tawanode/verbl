import type { FeedbackProvider, FeedbackSpeakOptions } from "./types";

declare global {
  interface Window {
    __VERBL_TEST_FEEDBACK_PROVIDER__?: FeedbackProvider;
  }
}

function getTestFeedbackProvider(): FeedbackProvider | undefined {
  if (process.env.NODE_ENV !== "development" || process.env.NEXT_PUBLIC_VERBL_E2E !== "1") {
    return undefined;
  }
  return typeof window === "undefined" ? undefined : window.__VERBL_TEST_FEEDBACK_PROVIDER__;
}

export class BrowserFeedbackProvider implements FeedbackProvider {
  private fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private toneCtx: AudioContext | null = null;
  private speakSeq = 0;

  isSupported(): boolean {
    const testProvider = getTestFeedbackProvider();
    if (testProvider) {
      return testProvider.isSupported();
    }
    return (
      typeof window !== "undefined" &&
      "speechSynthesis" in window &&
      typeof SpeechSynthesisUtterance !== "undefined"
    );
  }

  playTone(kind: "ack" | "clarify"): void {
    if (typeof window === "undefined") return;
    const testProvider = getTestFeedbackProvider();
    if (testProvider?.playTone) {
      testProvider.playTone(kind);
      return;
    }
    const Ctx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;

    try {
      const ctx = this.toneCtx ?? new Ctx();
      this.toneCtx = ctx;
      if (ctx.state === "suspended") {
        void ctx.resume();
      }
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = kind === "ack" ? 740 : 520;
      gain.gain.setValueAtTime(0.03, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.11);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.12);
    } catch {
      // Ignore audio tone failure on restricted autoplay contexts.
    }
  }

  speak(text: string, options: FeedbackSpeakOptions): void {
    const testProvider = getTestFeedbackProvider();
    if (testProvider) {
      testProvider.speak(text, options);
      return;
    }
    if (!this.isSupported() || !text.trim()) {
      options.onEnd?.();
      return;
    }

    this.cancel();
    const seq = ++this.speakSeq;
    const synth = window.speechSynthesis;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = options.locale;
    utterance.rate = 1.05;

    const voices = synth.getVoices();
    const langPrefix = options.locale.split("-")[0].toLowerCase();
    const matchedVoice =
      voices.find((v) => v.lang.toLowerCase() === options.locale.toLowerCase()) ??
      voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix));
    if (matchedVoice) {
      utterance.voice = matchedVoice;
    }

    let finished = false;
    const finish = (errored = false) => {
      if (finished || seq !== this.speakSeq) return;
      finished = true;
      if (this.fallbackTimer) {
        clearTimeout(this.fallbackTimer);
        this.fallbackTimer = null;
      }
      if (errored) options.onError?.();
      else options.onEnd?.();
    };

    utterance.onstart = () => {
      if (seq !== this.speakSeq) return;
      options.onStart?.();
    };
    utterance.onend = () => finish(false);
    utterance.onerror = () => finish(true);

    // Bounded proportional timeout prevents multi-second stalls on short replies.
    const timeoutMs = Math.min(5000, Math.max(1800, text.length * 85));
    this.fallbackTimer = setTimeout(() => finish(false), timeoutMs);
    try {
      options.onStart?.();
      synth.speak(utterance);
    } catch {
      finish(true);
    }
  }

  cancel(): void {
    this.speakSeq += 1;
    const testProvider = getTestFeedbackProvider();
    if (testProvider) {
      testProvider.cancel();
      return;
    }
    if (this.fallbackTimer) {
      clearTimeout(this.fallbackTimer);
      this.fallbackTimer = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore browser speechSynthesis cancel errors.
      }
    }
  }
}
