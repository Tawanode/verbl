"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Info, Lock, RefreshCw, ShieldCheck } from "lucide-react";
import type { StoreSettingsSnapshot } from "@/application/management";
import {
  getStoredVoicePreferences,
  setStoredVoicePreferences,
} from "@/features/shared/preferences";
import type { AsrProviderKind } from "@/voice/switchable-provider";
import type { FeedbackMode, VoiceLanguageMode } from "@/voice/types";
import { managementApi, type SpeechHealthStatus } from "./management-api";
import { ManagementPageFrame, useStoreShellContext } from "./page-frame";
import { ErrorBanner } from "./ui-bits";

const TIMEZONE_OPTIONS = [
  "Asia/Kolkata",
  "UTC",
  "Asia/Dubai",
  "Asia/Singapore",
  "Europe/London",
  "America/New_York",
];

const LOCALE_OPTIONS = [
  { value: "en-IN", label: "en-IN (Indian English formatting)" },
  { value: "hi-IN", label: "hi-IN (Hindi Devanagari formatting)" },
  { value: "en-US", label: "en-US (US English formatting)" },
  { value: "en-GB", label: "en-GB (UK English formatting)" },
];

export function SettingsView() {
  const shell = useStoreShellContext();
  const [settings, setSettings] = useState<StoreSettingsSnapshot | null>(null);
  const [speechStatus, setSpeechStatus] = useState<SpeechHealthStatus | null>(null);
  const [browserSpeechSupported, setBrowserSpeechSupported] = useState<boolean | null>(null);
  const [ttsSupported, setTtsSupported] = useState<boolean | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  const [storeName, setStoreName] = useState("");
  const [locale, setLocale] = useState("en-IN");
  const [timezone, setTimezone] = useState("Asia/Kolkata");

  const [voiceLanguage, setVoiceLanguage] = useState<VoiceLanguageMode>("hinglish");
  const [voiceFeedback, setVoiceFeedback] = useState<FeedbackMode>("essential");
  const [voiceAsr, setVoiceAsr] = useState<AsrProviderKind>("browser");

  const load = useCallback(async () => {
    if (!shell.activeStoreId) return;
    setLoading(true);
    setError(null);
    try {
      const [st, sp] = await Promise.all([
        managementApi.storeSettings(shell.activeStoreId),
        managementApi.speechStatus().catch(() => null),
      ]);
      setSettings(st);
      setStoreName(st.name);
      setLocale(st.locale);
      setTimezone(st.timezone);
      setSpeechStatus(sp);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load store settings.");
    } finally {
      setLoading(false);
    }
  }, [shell.activeStoreId]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      const saved = getStoredVoicePreferences();
      setVoiceLanguage(saved.languageMode);
      setVoiceFeedback(saved.feedbackMode);
      setVoiceAsr(saved.asrMode);

      if (typeof window !== "undefined") {
        const win = window as unknown as {
          SpeechRecognition?: unknown;
          webkitSpeechRecognition?: unknown;
        };
        setBrowserSpeechSupported(Boolean(win.SpeechRecognition || win.webkitSpeechRecognition));
        setTtsSupported("speechSynthesis" in window);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  async function handleSaveBusiness(e: React.FormEvent) {
    e.preventDefault();
    if (!shell.activeStoreId) return;
    setBanner(null);
    setError(null);
    if (!storeName.trim()) {
      setError("Business name cannot be empty.");
      return;
    }
    setSaving(true);
    try {
      const updated = await managementApi.updateStoreSettings(shell.activeStoreId, {
        name: storeName.trim(),
        locale,
        timezone,
      });
      setSettings(updated);
      await shell.refreshStoresOnly();
      setBanner("Saved business profile & locale settings cleanly.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save store settings.");
    } finally {
      setSaving(false);
    }
  }

  function updateVoicePref(patch: {
    languageMode?: VoiceLanguageMode;
    feedbackMode?: FeedbackMode;
    asrMode?: AsrProviderKind;
  }) {
    if (patch.languageMode) setVoiceLanguage(patch.languageMode);
    if (patch.feedbackMode) setVoiceFeedback(patch.feedbackMode);
    if (patch.asrMode) setVoiceAsr(patch.asrMode);
    setStoredVoicePreferences(patch);
    setBanner("Saved voice preference for Live Counter (microphone remains off on Settings).");
  }

  const headerActions = (
    <button
      type="button"
      onClick={() => void load()}
      disabled={loading}
      className="inline-flex min-h-9 items-center gap-1.5 rounded-control border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-muted disabled:opacity-50"
    >
      <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
      <span className="hidden sm:inline">Refresh</span>
    </button>
  );

  return (
    <ManagementPageFrame
      title="Settings"
      subtitle="Business profile, currency lock guards, voice defaults, and live diagnostics"
      headerActions={headerActions}
      shell={shell}
    >
      {error && <ErrorBanner title="Settings error" message={error} onRetry={load} />}

      {banner && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-card border border-success/30 bg-success-bg px-4 py-2.5 text-xs font-medium text-success"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{banner}</span>
        </div>
      )}

      {settings && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Business info & Locale/Currency */}
          <form
            onSubmit={handleSaveBusiness}
            className="space-y-5 rounded-card border border-border bg-surface p-5"
          >
            <div>
              <h3 className="text-sm font-semibold text-foreground">Business information</h3>
              <p className="text-xs text-muted-foreground">
                Persisted in SQLite `stores`. Historical invoices keep their original store snapshot.
              </p>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="set-store-name" className="block text-xs font-medium text-foreground">
                  Business name *
                </label>
                <input
                  id="set-store-name"
                  value={storeName}
                  onChange={(e) => setStoreName(e.target.value)}
                  className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-control border border-border bg-surface-muted p-3">
                  <p className="text-muted-foreground">Profile ID</p>
                  <p className="mt-0.5 font-mono font-semibold text-foreground">{settings.id}</p>
                </div>
                <div className="rounded-control border border-border bg-surface-muted p-3">
                  <p className="text-muted-foreground">Industry profile</p>
                  <p className="mt-0.5 font-semibold capitalize text-foreground">
                    {settings.industry}
                  </p>
                </div>
              </div>
            </div>

            <div className="border-t border-border pt-4">
              <h3 className="text-sm font-semibold text-foreground">Locale, currency &amp; timezone</h3>

              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="set-locale" className="block text-xs font-medium text-foreground">
                    Display &amp; number locale
                  </label>
                  <select
                    id="set-locale"
                    value={locale}
                    onChange={(e) => setLocale(e.target.value)}
                    className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
                  >
                    {LOCALE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="set-timezone" className="block text-xs font-medium text-foreground">
                    Business day timezone
                  </label>
                  <select
                    id="set-timezone"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
                  >
                    {TIMEZONE_OPTIONS.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="mt-3 rounded-control border border-border bg-surface-muted p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                    <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                    Currency: {settings.currencyCode} · Precision: {settings.currencyScale} decimal places
                  </span>
                  <span className="rounded bg-surface px-2 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">
                    Read-only
                  </span>
                </div>
                <p className="mt-1 text-muted-foreground">{settings.currencyLockReason}</p>
              </div>
            </div>

            <div className="flex justify-end border-t border-border pt-4">
              <button
                type="submit"
                disabled={saving}
                className="min-h-10 rounded-control bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
              >
                {saving ? "Saving…" : "Save business settings"}
              </button>
            </div>
          </form>

          {/* Voice preferences & Diagnostics */}
          <div className="space-y-5">
            <section className="space-y-4 rounded-card border border-border bg-surface p-5">
              <div>
                <h3 className="text-sm font-semibold text-foreground">Voice &amp; speech preferences</h3>
                <p className="text-xs text-muted-foreground">
                  Applies when opening Live Counter. Microphone stays inactive on Settings.
                </p>
              </div>

              <div>
                <span className="block text-xs font-medium text-foreground">
                  Default recognition language
                </span>
                <div className="mt-1.5 grid grid-cols-3 gap-2">
                  {[
                    { id: "hi" as const, label: "हिन्दी" },
                    { id: "hinglish" as const, label: "Hinglish" },
                    { id: "en" as const, label: "English" },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateVoicePref({ languageMode: opt.id })}
                      aria-pressed={voiceLanguage === opt.id}
                      className={`min-h-10 rounded-control border text-xs font-medium ${
                        voiceLanguage === opt.id
                          ? "border-foreground bg-primary font-semibold text-primary-foreground"
                          : "border-border bg-surface text-foreground hover:bg-surface-muted"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="block text-xs font-medium text-foreground">
                  Audio / spoken feedback mode
                </span>
                <div className="mt-1.5 grid grid-cols-3 gap-2">
                  {[
                    { id: "silent" as const, label: "Silent" },
                    { id: "essential" as const, label: "Essential tones" },
                    { id: "conversational" as const, label: "Voice" },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateVoicePref({ feedbackMode: opt.id })}
                      aria-pressed={voiceFeedback === opt.id}
                      className={`min-h-10 rounded-control border text-xs font-medium ${
                        voiceFeedback === opt.id
                          ? "border-foreground bg-primary font-semibold text-primary-foreground"
                          : "border-border bg-surface text-foreground hover:bg-surface-muted"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="block text-xs font-medium text-foreground">Speech engine</span>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => updateVoicePref({ asrMode: "browser" })}
                    aria-pressed={voiceAsr === "browser"}
                    className={`min-h-10 rounded-control border text-xs font-medium ${
                      voiceAsr === "browser"
                        ? "border-foreground bg-primary font-semibold text-primary-foreground"
                        : "border-border bg-surface text-foreground hover:bg-surface-muted"
                    }`}
                  >
                    Browser Speech
                  </button>
                  <button
                    type="button"
                    disabled={!speechStatus?.available}
                    onClick={() => updateVoicePref({ asrMode: "whisper" })}
                    aria-pressed={voiceAsr === "whisper"}
                    className={`min-h-10 rounded-control border text-xs font-medium disabled:opacity-45 ${
                      voiceAsr === "whisper"
                        ? "border-foreground bg-primary font-semibold text-primary-foreground"
                        : "border-border bg-surface text-foreground hover:bg-surface-muted"
                    }`}
                  >
                    Local Whisper {speechStatus?.available ? "(Ready)" : "(Not configured)"}
                  </button>
                </div>
              </div>
            </section>

            <section className="space-y-3 rounded-card border border-border bg-surface p-5">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-success" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-foreground">System status &amp; diagnostics</h3>
              </div>

              <dl className="divide-y divide-border text-xs">
                <div className="flex items-center justify-between py-2">
                  <dt className="text-muted-foreground">Application &amp; SQLite health</dt>
                  <dd className="font-semibold text-foreground">
                    {shell.health?.ready
                      ? `Ready · Migrated & seeded (${shell.health.services.application.uptimeSeconds}s up)`
                      : "Checking…"}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2">
                  <dt className="text-muted-foreground">Browser Web Speech API</dt>
                  <dd className="font-semibold text-foreground">
                    {browserSpeechSupported === null
                      ? "Checking…"
                      : browserSpeechSupported
                        ? "Supported in this browser"
                        : "Unavailable (use text & manual entry)"}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2">
                  <dt className="text-muted-foreground">Speech synthesis (TTS)</dt>
                  <dd className="font-semibold text-foreground">
                    {ttsSupported === null ? "Checking…" : ttsSupported ? "Available" : "Unavailable"}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2">
                  <dt className="text-muted-foreground">Optional Local Faster Whisper</dt>
                  <dd className="font-semibold text-foreground">
                    {!speechStatus?.configured
                      ? "Not configured (Zero-key default)"
                      : speechStatus.available
                        ? `${speechStatus.model ?? "medium"} · ${speechStatus.device ?? "cpu"} (${speechStatus.computeType ?? "int8"})`
                        : "Configured, unreachable"}
                  </dd>
                </div>
              </dl>
            </section>

            <section className="rounded-card border border-border bg-surface-muted/70 p-4 text-xs text-muted-foreground">
              <div className="flex items-start gap-2.5">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-foreground" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="font-semibold text-foreground">
                    Hackathon demonstration environment ({settings.isDemo ? "Demo profile" : "Local store"})
                  </p>
                  <p>
                    Runs locally on SQLite with zero API keys. Demo profile reset and operator
                    training tools remain guarded in CLI scripts (`db:reset-demo`).
                  </p>
                </div>
              </div>
            </section>
          </div>
        </div>
      )}
    </ManagementPageFrame>
  );
}
