"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CartAction, Outcome } from "@/application/cart-contracts";
import type { CartSnapshot } from "@/application/cart";
import type { Invoice } from "@/application/checkout";
import type { CatalogueEntry, Store } from "@/application/repositories";
import {
  MicrophoneDiagnosticsMonitor,
  type AudioSignalSnapshot,
} from "@/voice/audio-diagnostics";
import { BrowserFeedbackProvider } from "@/voice/speech-feedback";
import { VoiceSessionController, type VoiceControllerSnapshot, type DispatchCommandInput } from "@/voice/session-controller";
import type { WhisperDiagnostics } from "@/voice/faster-whisper-provider";
import { SwitchableSpeechProvider, type AsrProviderKind } from "@/voice/switchable-provider";
import { buildWhisperCataloguePrompt } from "@/voice/whisper-context";
import type { FeedbackMode, SpeechLocale, VoiceLanguageMode } from "@/voice/types";
import { getDefaultSemanticProvider } from "@/intelligence/semantic-provider";
import {
  getStoredActiveStoreId,
  getStoredVoicePreferences,
  setStoredActiveStoreId,
  setStoredVoicePreferences,
} from "@/features/shared/preferences";
import {
  ApiClientError,
  counterApi,
  type CommandApiResponse,
  type CustomerRecord,
  type HealthResponse,
} from "./api-client";

export interface TranscriptEntry {
  id: string;
  source: "voice" | "text";
  text: string;
  feedback: string;
  outcomes: Outcome[];
  timestamp: number;
}

export interface SpeechServiceInfo {
  available: boolean;
  modelLoaded?: boolean;
  model?: string;
  device?: string;
  computeType?: string;
  contextualPrompting?: boolean;
}

export interface CommandDisplay {
  id: string;
  source: "text" | "voice" | "touch";
  text: string;
  feedback: string;
  status: "sending" | "completed" | "failed";
  utteranceId?: string;
  generation?: number;
  normalized?: string;
  version?: number;
  elapsedMs?: number;
}

export function useCounterWorkspace() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [stores, setStores] = useState<Store[]>([]);
  const [activeStoreId, setActiveStoreId] = useState<string>("");
  const [catalogue, setCatalogue] = useState<CatalogueEntry[]>([]);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [cart, setCart] = useState<CartSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [switchingStore, setSwitchingStore] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [commandError, setCommandError] = useState<string | null>(null);
  const [lastCommand, setLastCommand] = useState<CommandDisplay | null>(null);
  const [history, setHistory] = useState<TranscriptEntry[]>([]);
  const [highlightedVariantIds, setHighlightedVariantIds] = useState<string[]>([]);

  const [textDraft, setTextDraft] = useState("");
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [completedInvoice, setCompletedInvoice] = useState<Invoice | null>(null);
  const [newBillPromptOpen, setNewBillPromptOpen] = useState(false);
  const [printStatusMessage, setPrintStatusMessage] = useState<string | null>(null);

  const contextRef = useRef<{ storeId: string; cartId: string; epoch: number }>({
    storeId: "",
    cartId: "",
    epoch: 0,
  });
  const cartRef = useRef<CartSnapshot | null>(null);
  const catalogueRef = useRef<CatalogueEntry[]>([]);
  const completedInvoiceRef = useRef<Invoice | null>(null);
  const newBillLockRef = useRef(false);
  const postActionRef = useRef<{
    startNewBill: () => Promise<void>;
    requestPrintInvoice: (inv: Invoice | null) => void;
  }>({ startNewBill: async () => undefined, requestPrintInvoice: () => undefined });

  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);

  useEffect(() => {
    completedInvoiceRef.current = completedInvoice;
  }, [completedInvoice]);

  useEffect(() => {
    catalogueRef.current = catalogue;
  }, [catalogue]);

  const mutationChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const speechProviderRef = useRef<SwitchableSpeechProvider | null>(null);
  const feedbackProviderRef = useRef<BrowserFeedbackProvider | null>(null);
  const controllerRef = useRef<VoiceSessionController | null>(null);
  const audioMonitorRef = useRef<MicrophoneDiagnosticsMonitor | null>(null);
  const [asrMode, setAsrMode] = useState<AsrProviderKind>("browser");
  const [speechService, setSpeechService] = useState<SpeechServiceInfo | null>(null);
  const [whisperDiagnostics, setWhisperDiagnostics] = useState<Readonly<WhisperDiagnostics> | null>(null);

  const [voiceSnapshot, setVoiceSnapshot] = useState<VoiceControllerSnapshot>({
    state: "idle",
    supported: false,
    ttsSupported: false,
    capabilities: {
      providerName: "Unavailable",
      speechSupported: false,
      maxAlternativesSupported: false,
      audioTrackStartSupported: false,
      continuousSupported: false,
    },
    feedbackMode: "essential",
    muted: false,
    languageMode: "hinglish",
    locale: "hi-IN",
    audioDetected: false,
    speechDetected: false,
    interimTranscript: "",
    lastFinalTranscript: "",
    lastAlternatives: [],
    conflictAlternatives: [],
    errorMessage: null,
    errorCategory: null,
    queueDepth: 0,
    restartCount: 0,
    lastLatencyMs: null,
    intendedListening: false,
  });

  const [audioSignal, setAudioSignal] = useState<AudioSignalSnapshot>({
    active: false,
    permission: "unknown",
    audioCaptureSupported: false,
    devices: [],
    selectedDeviceId: "",
    rms: 0,
    peak: 0,
    dbFs: -96,
    lowSignal: false,
    clipping: false,
    supportedConstraints: {},
    appliedConstraints: {},
    error: null,
  });

  const enqueueMutation = useCallback(<T,>(work: () => Promise<T>): Promise<T> => {
    const next = mutationChainRef.current.then(work, work);
    mutationChainRef.current = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }, []);

  const flashHighlights = useCallback((variantIds: string[]) => {
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    if (!variantIds.length) return;
    setHighlightedVariantIds(variantIds);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedVariantIds([]);
    }, 1600);
  }, []);

  const applyAuthoritativeCart = useCallback(
    async (
      storeId: string,
      cartId: string,
      epoch: number,
      candidateCart: CartSnapshot,
    ): Promise<CartSnapshot | null> => {
      const current = contextRef.current;
      if (current.storeId !== storeId || current.cartId !== cartId || current.epoch !== epoch) {
        return null;
      }

      const displayed = cartRef.current;
      if (displayed && displayed.id === cartId && candidateCart.version < displayed.version) {
        const fresh = await counterApi.cart(storeId, cartId);
        const nowCtx = contextRef.current;
        if (nowCtx.storeId !== storeId || nowCtx.cartId !== cartId || nowCtx.epoch !== epoch) {
          return null;
        }
        cartRef.current = fresh;
        setCart(fresh);
        controllerRef.current?.setContext(
          storeId,
          cartId,
          fresh.pending.length > 0,
          catalogueRef.current,
          fresh,
        );
        return fresh;
      }

      cartRef.current = candidateCart;
      setCart(candidateCart);
      controllerRef.current?.setContext(
        storeId,
        cartId,
        candidateCart.pending.length > 0,
        catalogueRef.current,
        candidateCart,
      );
      return candidateCart;
    },
    [],
  );

  const refreshActiveCart = useCallback(async () => {
    const { storeId, cartId, epoch } = contextRef.current;
    if (!storeId || !cartId) return;
    try {
      const fresh = await counterApi.cart(storeId, cartId);
      await applyAuthoritativeCart(storeId, cartId, epoch, fresh);
    } catch {
      // Keep error surfaced by caller.
    }
  }, [applyAuthoritativeCart]);

  const executeTextOrVoiceCommand = useCallback(
    (
      text: string,
      source: "voice" | "text",
      options?: DispatchCommandInput,
    ): Promise<{ accepted: boolean; response?: CommandApiResponse }> => {
      const captured = { ...contextRef.current };
      const commandId = options?.commandId ?? crypto.randomUUID();
      const locale: SpeechLocale = options?.locale ?? controllerRef.current?.getSnapshot().locale ?? "hi-IN";
      const entry: CommandDisplay = {
        id: commandId, source, text: options?.originalText ?? text, feedback: "", status: "sending",
        utteranceId: options?.utteranceId, generation: options?.sessionGeneration,
      };
      const currentSession = () => !options || controllerRef.current?.isCurrentGeneration(options.sessionGeneration);

      return enqueueMutation(async () => {
        const current = contextRef.current;
        if (
          current.storeId !== captured.storeId ||
          current.cartId !== captured.cartId ||
          current.epoch !== captured.epoch || !currentSession()
        ) {
          return { accepted: false };
        }
        const liveCart = cartRef.current;
        if (!liveCart || liveCart.id !== captured.cartId) {
          return { accepted: false };
        }

        const activeInv = completedInvoiceRef.current;
        if (activeInv) {
          const interp = getDefaultSemanticProvider().interpret(text, {
            storeId: captured.storeId,
            locale,
            catalogue: catalogueRef.current,
          });
          const primaryClause = !("then" in interp) ? interp.clauses[0] : undefined;
          if (primaryClause?.kind === "PRINT_INVOICE") {
            const fb = `Invoice ${activeInv.invoiceNumber} ready to print.`;
            postActionRef.current.requestPrintInvoice(activeInv);
            setCommandError(null);
            setLastCommand({ ...entry, status: "completed", feedback: fb });
            if (!options) controllerRef.current?.speakOutcome(fb, false);
            return {
              accepted: true,
              response: {
                commandId,
                cartVersion: liveCart.version,
                outcomes: [{ clauseIndex: 0, intent: "PRINT_INVOICE", status: "applied", affectedVariantIds: [] }],
                pendingClarifications: [],
                cart: liveCart,
                feedback: fb,
              },
            };
          }
          if (primaryClause?.kind === "START_NEW_BILL") {
            const fb = "नया बिल शुरू कर दिया है। Started a new bill.";
            await postActionRef.current.startNewBill();
            setCommandError(null);
            setLastCommand({ ...entry, status: "completed", feedback: fb });
            if (!options) controllerRef.current?.speakOutcome(fb, false);
            return {
              accepted: true,
              response: {
                commandId,
                cartVersion: 0,
                outcomes: [{ clauseIndex: 0, intent: "START_NEW_BILL", status: "applied", affectedVariantIds: [] }],
                pendingClarifications: [],
                cart: liveCart,
                feedback: fb,
              },
            };
          }
          const lockedMsg = `Sale ${activeInv.invoiceNumber} is committed and locked. Say 'Print receipt' or 'Start a new bill'.`;
          setCommandError(lockedMsg);
          setLastCommand({ ...entry, status: "failed", feedback: lockedMsg });
          return { accepted: false };
        }

        setBusyAction(true);
        setCommandError(null);
        setLastCommand(entry);
        const startedAt = performance.now();

        try {
          const result = await counterApi.command(captured.storeId, captured.cartId, {
            commandId,
            source,
            expectedVersion: liveCart.version,
            text,
            locale,
          });

          const stillSame =
            contextRef.current.storeId === captured.storeId &&
            contextRef.current.cartId === captured.cartId &&
            contextRef.current.epoch === captured.epoch;
          if (!stillSame) {
            return { accepted: false };
          }

          const snapshot = await applyAuthoritativeCart(captured.storeId, captured.cartId, captured.epoch, result.cart);
          if (!snapshot || !currentSession()) {
            if (snapshot) setLastCommand((prev) => prev?.id === commandId ? null : prev);
            return { accepted: false };
          }
          setLastCommand({
            ...entry, feedback: result.feedback, status: "completed", version: result.cartVersion,
            normalized: result.diagnostics?.normalizedTranscript,
            elapsedMs: Math.round(performance.now() - startedAt),
          });
          setHistory((prev) => [
            {
              id: commandId,
              source,
              text: entry.text,
              feedback: result.feedback,
              outcomes: result.outcomes,
              timestamp: Date.now(),
            },
            ...prev.slice(0, 9),
          ]);

          const updatedIds = result.outcomes.flatMap((o) =>
            o.status === "applied" ? o.affectedVariantIds : [],
          );
          flashHighlights(updatedIds);

          const hasAttention =
            result.pendingClarifications.length > 0 ||
            result.outcomes.some((o) => o.status !== "applied");

          if (
            result.outcomes.some(
              (o) => o.intent === "PREPARE_CHECKOUT" && o.status === "applied",
            )
          ) {
            controllerRef.current?.stop();
            setCheckoutOpen(true);
          } else if (result.clientAction?.kind === "PRINT_INVOICE") {
            const committed = await counterApi.invoice(
              captured.storeId,
              result.clientAction.invoiceId,
            );
            if (contextRef.current.storeId === captured.storeId) {
              completedInvoiceRef.current = committed;
              setCompletedInvoice(committed);
              postActionRef.current.requestPrintInvoice(committed);
            }
            if (!options) controllerRef.current?.speakOutcome(result.feedback, false);
          } else if (result.clientAction?.kind === "PROMPT_NEW_BILL") {
            setNewBillPromptOpen(true);
            if (!options) controllerRef.current?.speakOutcome(result.feedback, true);
          } else if (!options) {
            controllerRef.current?.speakOutcome(result.feedback, hasAttention);
          }

          return { accepted: true, response: result };
        } catch (err) {
          const stillSame =
            contextRef.current.storeId === captured.storeId &&
            contextRef.current.cartId === captured.cartId &&
            contextRef.current.epoch === captured.epoch;
          if (!stillSame || !currentSession()) return { accepted: false };

          if (err instanceof ApiClientError) {
            if (err.status === 409) {
              await refreshActiveCart();
            }
            if (contextRef.current.epoch !== captured.epoch || !currentSession()) return { accepted: false };
            setCommandError(err.message);
            setLastCommand({ ...entry, status: "failed", feedback: err.message });
          } else {
            const msg = "Network error while sending command. Your text is preserved — retry safely.";
            setCommandError(msg);
            setLastCommand({ ...entry, status: "failed", feedback: msg });
          }
          return { accepted: false };
        } finally {
          setBusyAction(false);
        }
      });
    },
    [applyAuthoritativeCart, enqueueMutation, flashHighlights, refreshActiveCart],
  );

  // Initialize Speech, Feedback, and Audio Diagnostics providers once on client mount
  useEffect(() => {
    const speech = new SwitchableSpeechProvider();
    const feedback = new BrowserFeedbackProvider();
    const monitor = new MicrophoneDiagnosticsMonitor(setAudioSignal);
    speechProviderRef.current = speech;
    feedbackProviderRef.current = feedback;
    audioMonitorRef.current = monitor;

    const controller = new VoiceSessionController({
      speechProvider: speech,
      feedbackProvider: feedback,
      onChange: setVoiceSnapshot,
      onDispatch: async (input) => {
        const res = await executeTextOrVoiceCommand(input.text, "voice", input);
        const outcomes = res.response?.outcomes ?? [];
        const hasPending = (res.response?.pendingClarifications.length ?? 0) > 0;
        const requiresAttention =
          !res.accepted || hasPending || outcomes.some((o) => o.status !== "applied");
        return {
          accepted: res.accepted,
          hasPendingClarifications: hasPending,
          requiresAttention,
          feedbackText: res.response?.feedback,
        };
      },
    });

    controllerRef.current = controller;
    const savedPrefs = getStoredVoicePreferences();
    controller.setLanguageMode(savedPrefs.languageMode);
    controller.setFeedbackMode(savedPrefs.feedbackMode);
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      setVoiceSnapshot(controller.getSnapshot());
      void monitor.refreshCapabilities();
      void fetch("/api/v1/speech/transcribe", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: SpeechServiceInfo | null) => {
          if (!active) return;
          setSpeechService(data);
          if (data?.available && savedPrefs.asrMode === "whisper") {
            speech.setMode("whisper");
            setAsrMode("whisper");
          }
        })
        .catch(() => undefined);
    });

    return () => {
      active = false;
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      controller.dispose();
      monitor.dispose();
    };
  }, [executeTextOrVoiceCommand]);

  useEffect(() => {
    if (!speechService?.available || speechService.modelLoaded) return;
    let active = true;
    const timer = window.setInterval(() => {
      void fetch("/api/v1/speech/transcribe", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: SpeechServiceInfo | null) => {
          if (active && data) setSpeechService(data);
        })
        .catch(() => undefined);
    }, 1500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [speechService?.available, speechService?.modelLoaded]);

  useEffect(() => {
    if (asrMode !== "whisper") return;
    const readCapture = () => setWhisperDiagnostics(speechProviderRef.current?.getWhisperDiagnostics() ?? null);
    const timer = window.setInterval(readCapture, 200);
    return () => window.clearInterval(timer);
  }, [asrMode]);

  useEffect(() => {
    if (!speechService?.contextualPrompting) return;
    speechProviderRef.current?.setWhisperContextHints(buildWhisperCataloguePrompt(catalogue), "");
  }, [catalogue, speechService]);

  useEffect(() => {
    speechProviderRef.current?.setWhisperDeviceId(audioSignal.selectedDeviceId);
  }, [audioSignal.selectedDeviceId]);

  const loadStoreWorkspace = useCallback(async (storeId: string) => {
    const epoch = contextRef.current.epoch + 1;
    contextRef.current = { storeId, cartId: "", epoch };
    controllerRef.current?.stop();

    setSwitchingStore(true);
    setWorkspaceError(null);
    setCommandError(null);
    setLastCommand(null);
    setHistory([]);
    setHighlightedVariantIds([]);
    setCheckoutOpen(false);
    setManualOpen(false);
    setCompletedInvoice(null);
    cartRef.current = null;
    setCart(null);

    try {
      const [storeCatalogue, storeCustomers, storeCarts] = await Promise.all([
        counterApi.catalogue(storeId),
        counterApi.customers(storeId),
        counterApi.carts(storeId),
      ]);

      if (contextRef.current.epoch !== epoch) return;

      const openCart = storeCarts.find((c) => c.status === "OPEN" && !c.id.startsWith("playground-"));
      const activeCart = openCart
        ? await counterApi.cart(storeId, openCart.id)
        : await counterApi.createCart(storeId);

      if (contextRef.current.epoch !== epoch) return;

      contextRef.current = { storeId, cartId: activeCart.id, epoch };
      setStoredActiveStoreId(storeId);
      catalogueRef.current = storeCatalogue;
      cartRef.current = activeCart;
      setActiveStoreId(storeId);
      setCatalogue(storeCatalogue);
      setCustomers(storeCustomers);
      setCart(activeCart);
      controllerRef.current?.setContext(
        storeId,
        activeCart.id,
        activeCart.pending.length > 0,
        storeCatalogue,
        activeCart,
      );
    } catch (err) {
      if (contextRef.current.epoch !== epoch) return;
      setWorkspaceError(
        err instanceof Error ? err.message : "Unable to load store workspace.",
      );
    } finally {
      if (contextRef.current.epoch === epoch) {
        setSwitchingStore(false);
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [healthData, storeList] = await Promise.all([
          counterApi.health().catch(() => null),
          counterApi.stores(),
        ]);
        if (!active) return;
        setHealth(healthData);
        setStores(storeList);
        const savedStoreId = getStoredActiveStoreId();
        const preferred =
          (savedStoreId ? storeList.find((s) => s.id === savedStoreId) : undefined) ??
          storeList.find((s) => s.id === "sweets") ??
          storeList[0];
        if (preferred) {
          await loadStoreWorkspace(preferred.id);
        } else {
          setWorkspaceError("No seeded stores found.");
          setLoading(false);
        }
      } catch (err) {
        if (!active) return;
        setWorkspaceError(
          err instanceof Error ? err.message : "Unable to reach the Verbl server.",
        );
        setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadStoreWorkspace]);

  const runStructuredActions = useCallback(
    async (actions: CartAction[], customFeedback?: string): Promise<boolean> => {
      const captured = { ...contextRef.current };
      return enqueueMutation(async () => {
        const liveCart = cartRef.current;
        if (
          !liveCart ||
          contextRef.current.storeId !== captured.storeId ||
          contextRef.current.cartId !== captured.cartId ||
          contextRef.current.epoch !== captured.epoch
        ) {
          return false;
        }
        setBusyAction(true);
        setCommandError(null);
        try {
          const commandId = crypto.randomUUID();
          const result = await counterApi.actions(captured.storeId, captured.cartId, {
            commandId,
            expectedVersion: liveCart.version,
            source: "touch",
            actions,
          });
          if (
            contextRef.current.storeId !== captured.storeId ||
            contextRef.current.cartId !== captured.cartId ||
            contextRef.current.epoch !== captured.epoch
          ) {
            return false;
          }
          if (!await applyAuthoritativeCart(captured.storeId, captured.cartId, captured.epoch, result.cart)) return false;
          setLastCommand({ id: commandId, source: "touch", text: "", status: "completed",
            feedback: customFeedback ?? result.feedback, version: result.cart.version });
          const updatedIds = result.outcomes.flatMap((o) =>
            o.status === "applied" ? o.affectedVariantIds : [],
          );
          flashHighlights(updatedIds);
          return true;
        } catch (err) {
          if (err instanceof ApiClientError && err.status === 409) {
            await refreshActiveCart();
          }
          setCommandError(err instanceof Error ? err.message : "Could not update cart.");
          return false;
        } finally {
          setBusyAction(false);
        }
      });
    },
    [applyAuthoritativeCart, enqueueMutation, flashHighlights, refreshActiveCart],
  );

  const submitTextCommand = useCallback(
    async (overrideText?: string) => {
      const raw = (overrideText ?? textDraft).trim();
      if (!raw) {
        setCommandError("Enter a billing command before submitting.");
        return;
      }
      const res = await executeTextOrVoiceCommand(raw, "text");
      if (res.accepted && overrideText === undefined) {
        setTextDraft("");
      }
    },
    [executeTextOrVoiceCommand, textDraft],
  );

  const requestPrintInvoice = useCallback((inv: Invoice | null) => {
    if (!inv) return;
    setPrintStatusMessage(
      `Print dialog opened for ${inv.invoiceNumber}. Confirm printing in your browser dialog.`,
    );
    try {
      window.print();
    } catch {
      setPrintStatusMessage(
        `Browser print invocation was blocked — click Print receipt for ${inv.invoiceNumber}.`,
      );
    }
  }, []);

  const startNewBill = useCallback(async () => {
    const storeId = contextRef.current.storeId;
    if (!storeId || newBillLockRef.current) return;
    newBillLockRef.current = true;
    controllerRef.current?.stop();
    setBusyAction(true);
    setCommandError(null);
    setNewBillPromptOpen(false);
    setPrintStatusMessage(null);
    try {
      const freshCart = await counterApi.createCart(storeId);
      const epoch = contextRef.current.epoch + 1;
      contextRef.current = { storeId, cartId: freshCart.id, epoch };
      cartRef.current = freshCart;
      completedInvoiceRef.current = null;
      setCart(freshCart);
      setCompletedInvoice(null);
      setCheckoutOpen(false);
      setLastCommand(null);
      setHistory([]);
      controllerRef.current?.setContext(storeId, freshCart.id, false, catalogueRef.current, freshCart);
      const latestCustomers = await counterApi.customers(storeId);
      setCustomers(latestCustomers);
    } catch (err) {
      setCommandError(err instanceof Error ? err.message : "Unable to start a new bill.");
    } finally {
      newBillLockRef.current = false;
      setBusyAction(false);
    }
  }, []);

  const refreshCustomersAndCatalogue = useCallback(async () => {
    const storeId = contextRef.current.storeId;
    if (!storeId) return;
    const [latestCustomers, latestCatalogue] = await Promise.all([
      counterApi.customers(storeId),
      counterApi.catalogue(storeId),
    ]);
    if (contextRef.current.storeId === storeId) {
      catalogueRef.current = latestCatalogue;
      setCustomers(latestCustomers);
      setCatalogue(latestCatalogue);
    }
  }, []);

  const discardAndStartNewBill = useCallback(async () => {
    const storeId = contextRef.current.storeId;
    const liveCart = cartRef.current;
    if (!storeId || !liveCart || newBillLockRef.current) return;
    setNewBillPromptOpen(false);
    await runStructuredActions([{ kind: "CANCEL_CART" }], "Current draft cancelled.");
    await startNewBill();
  }, [runStructuredActions, startNewBill]);

  useEffect(() => {
    postActionRef.current = { startNewBill, requestPrintInvoice };
  }, [startNewBill, requestPrintInvoice]);

  const activeStore = useMemo(
    () => stores.find((s) => s.id === activeStoreId) ?? null,
    [activeStoreId, stores],
  );

  return {
    health,
    stores,
    activeStore,
    activeStoreId,
    catalogue,
    customers,
    cart,
    loading,
    switchingStore,
    busyAction,
    workspaceError,
    commandError,
    lastCommand,
    history,
    highlightedVariantIds,
    textDraft,
    setTextDraft,
    checkoutOpen,
    setCheckoutOpen: (open: boolean) => {
      if (open) controllerRef.current?.stop();
      setCheckoutOpen(open);
    },
    manualOpen,
    setManualOpen,
    completedInvoice,
    setCompletedInvoice: async (invoice: Invoice | null) => {
      completedInvoiceRef.current = invoice;
      setCompletedInvoice(invoice);
      setPrintStatusMessage(null);
      if (invoice) {
        setCheckoutOpen(false);
        await refreshCustomersAndCatalogue();
      }
    },
    newBillPromptOpen,
    printStatusMessage,
    requestPrintInvoice: () => requestPrintInvoice(completedInvoiceRef.current),
    discardAndStartNewBill,
    keepCurrentBill: () => setNewBillPromptOpen(false),
    closeInvoicePreview: () => {
      completedInvoiceRef.current = null;
      setCompletedInvoice(null);
      setPrintStatusMessage(null);
    },
    voiceSnapshot,
    asrMode,
    speechService,
    whisperDiagnostics,
    finishRecording: () => speechProviderRef.current?.finishWhisperRecording(),
    setAsrMode: (mode: AsrProviderKind) => {
      controllerRef.current?.stop();
      speechProviderRef.current?.setMode(mode);
      setAsrMode(mode);
      setStoredVoicePreferences({ asrMode: mode });
      if (controllerRef.current) setVoiceSnapshot(controllerRef.current.getSnapshot());
    },
    audioSignal,
    toggleListening: () => {
      if (!controllerRef.current) return;
      if (voiceSnapshot.intendedListening) {
        controllerRef.current.stop();
      } else {
        setCommandError(null);
        audioMonitorRef.current?.stopTest();
        void controllerRef.current.start();
      }
    },
    stopListening: () => controllerRef.current?.stop(),
    setLanguageMode: (mode: VoiceLanguageMode) => {
      controllerRef.current?.setLanguageMode(mode);
      setStoredVoicePreferences({ languageMode: mode });
    },
    setFeedbackMode: (mode: FeedbackMode) => {
      controllerRef.current?.setFeedbackMode(mode);
      setStoredVoicePreferences({ feedbackMode: mode });
    },
    interruptFeedback: () => controllerRef.current?.interruptFeedback(),
    pickConflictAlternative: (text: string) => controllerRef.current?.pickConflictAlternative(text),
    refreshAudioCapabilities: () => audioMonitorRef.current?.refreshCapabilities(),
    startMicTest: () => audioMonitorRef.current?.startTest(),
    stopMicTest: () => audioMonitorRef.current?.stopTest(),
    selectAudioDevice: (deviceId: string) => audioMonitorRef.current?.setSelectedDeviceId(deviceId),
    selectStore: (storeId: string) => {
      if (storeId === activeStoreId && !workspaceError) return;
      void loadStoreWorkspace(storeId);
    },
    submitTextCommand,
    runStructuredActions,
    refreshActiveCart,
    refreshCustomersAndCatalogue,
    startNewBill,
  };
}
