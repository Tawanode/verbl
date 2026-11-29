import type { AsrProviderKind } from "@/voice/switchable-provider";
import type { FeedbackMode, VoiceLanguageMode } from "@/voice/types";

const STORE_KEY = "verbl.activeStoreId";
const LANG_KEY = "verbl.voiceLanguageMode";
const FEEDBACK_KEY = "verbl.voiceFeedbackMode";
const ASR_KEY = "verbl.voiceAsrMode";

export interface StoredVoicePreferences {
  languageMode: VoiceLanguageMode;
  feedbackMode: FeedbackMode;
  asrMode: AsrProviderKind;
}

export function getStoredActiveStoreId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(STORE_KEY);
  } catch {
    return null;
  }
}

export function setStoredActiveStoreId(storeId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORE_KEY, storeId);
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

export function getStoredVoicePreferences(): StoredVoicePreferences {
  const defaults: StoredVoicePreferences = {
    languageMode: "hinglish",
    feedbackMode: "essential",
    asrMode: "browser",
  };
  if (typeof window === "undefined") return defaults;
  try {
    const lang = window.localStorage.getItem(LANG_KEY);
    const fb = window.localStorage.getItem(FEEDBACK_KEY);
    const asr = window.localStorage.getItem(ASR_KEY);
    return {
      languageMode:
        lang === "hi" || lang === "hinglish" || lang === "en" ? lang : defaults.languageMode,
      feedbackMode:
        fb === "silent" || fb === "essential" || fb === "conversational" ? fb : defaults.feedbackMode,
      asrMode: asr === "browser" || asr === "whisper" ? asr : defaults.asrMode,
    };
  } catch {
    return defaults;
  }
}

export function setStoredVoicePreferences(patch: Partial<StoredVoicePreferences>): void {
  if (typeof window === "undefined") return;
  try {
    if (patch.languageMode) window.localStorage.setItem(LANG_KEY, patch.languageMode);
    if (patch.feedbackMode) window.localStorage.setItem(FEEDBACK_KEY, patch.feedbackMode);
    if (patch.asrMode) window.localStorage.setItem(ASR_KEY, patch.asrMode);
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

export function parseDecimalToMinorUnits(raw: string, scale: number): number | null {
  const trimmed = raw.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return null;
  const [whole, decimals = ""] = trimmed.split(".");
  if (decimals.length > scale) return null;
  const padded = decimals.padEnd(scale, "0");
  const big = BigInt(whole + padded);
  if (big < 0n || big > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(big);
}
