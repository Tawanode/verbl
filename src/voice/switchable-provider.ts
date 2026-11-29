import { FasterWhisperSpeechProvider } from "./faster-whisper-provider";
import type { SpeechCapabilities, SpeechProvider, SpeechStartOptions } from "./types";
import { BrowserSpeechProvider } from "./web-speech-provider";

export type AsrProviderKind = "browser" | "whisper";

export class SwitchableSpeechProvider implements SpeechProvider {
  private mode: AsrProviderKind = "browser";
  private readonly browser = new BrowserSpeechProvider();
  private readonly whisper = new FasterWhisperSpeechProvider();

  getMode(): AsrProviderKind {
    return this.mode;
  }

  setMode(mode: AsrProviderKind): void {
    if (this.mode === mode) return;
    this.active().dispose();
    this.mode = mode;
  }

  setWhisperPromptHint(hint: string): void {
    this.whisper.setPromptHint(hint);
  }

  setWhisperContextHints(initialPrompt: string, hotwords: string): void {
    this.whisper.setContextHints(initialPrompt, hotwords);
  }

  setWhisperDeviceId(deviceId: string): void {
    this.whisper.setDeviceId(deviceId);
  }

  getWhisperDiagnostics() {
    return this.whisper.getDiagnostics();
  }

  finishWhisperRecording(): void {
    if (this.mode === "whisper") this.whisper.finishRecording();
  }

  setWhisperLanguageMode(mode: "hi" | "en" | "hinglish"): void {
    this.whisper.setLanguageMode(mode);
  }

  setLanguageMode(mode: "hi" | "en" | "hinglish"): void {
    this.whisper.setLanguageMode(mode);
  }

  private active(): SpeechProvider {
    return this.mode === "whisper" ? this.whisper : this.browser;
  }

  isSupported(): boolean {
    return this.active().isSupported();
  }

  getCapabilities(): SpeechCapabilities {
    return this.active().getCapabilities?.() ?? {
      providerName: this.mode === "whisper" ? "Local Faster Whisper" : "Browser Web Speech",
      speechSupported: this.isSupported(),
      maxAlternativesSupported: this.mode === "browser",
      audioTrackStartSupported: true,
      continuousSupported: true,
    };
  }

  start(options: SpeechStartOptions): Promise<void> {
    return this.active().start(options);
  }

  stop(): void {
    this.active().stop();
  }

  dispose(): void {
    this.browser.dispose();
    this.whisper.dispose();
  }
}
