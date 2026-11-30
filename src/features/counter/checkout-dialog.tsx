"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Banknote,
  CheckCircle2,
  CreditCard,
  Loader2,
  Mic,
  MicOff,
  QrCode,
  RefreshCw,
  Send,
  UserPlus,
  VolumeX,
  X,
} from "lucide-react";
import type { Invoice, Review } from "@/application/checkout";
import {
  describeCheckoutCommandIntent,
  doCustomerNamesMatch,
  matchCustomerForCheckout,
  parseCheckoutVoiceCommand,
} from "@/intelligence/checkout-commands";
import type {
  DispatchCommandInput,
  DispatchCommandOutcome,
  VoiceControllerSnapshot,
} from "@/voice/session-controller";
import { isExecutableProvenance } from "@/voice/types";
import { ApiClientError, counterApi, type CustomerRecord } from "./api-client";
import { formatBasisQuantity, formatMinorCurrency, formatRateBasis } from "./format";
import { MicShortcutHint } from "./mic-shortcut-hint";
import { RecoveredInterimBanner } from "./recovered-interim-banner";

interface CheckoutDialogProps {
  open: boolean;
  storeId: string;
  cartId: string;
  cartVersion: number;
  locale: string;
  customers: CustomerRecord[];
  voice?: VoiceControllerSnapshot;
  onToggleListening?: () => void;
  onInterruptFeedback?: () => void;
  onConfirmRecoveredInterim?: () => void;
  onDismissRecoveredInterim?: () => void;
  onRegisterVoiceHandler?: (
    handler: ((input: DispatchCommandInput) => Promise<DispatchCommandOutcome>) | null,
  ) => void;
  onCheckoutReadyChange?: (ready: boolean) => void;
  onCheckoutStageChange?: (stage: "CHECKOUT_REVIEW" | "CHECKOUT_CONFIRMATION") => void;
  onSubmittingChange?: (submitting: boolean) => void;
  onClose: () => void;
  onRefreshCart: () => Promise<void>;
  onRefreshCustomers: () => Promise<void>;
  onInvoiceCommitted: (invoice: Invoice) => Promise<void>;
}

type Settlement = "CASH" | "DIGITAL" | "CREDIT";

interface ConfirmationTarget {
  storeId: string;
  cartId: string;
  cartVersion: number;
  totalMinor: number;
  customerId: string | null;
  settlementKind: Settlement;
  quoteFingerprint: string;
}

export function CheckoutDialog({
  open,
  storeId,
  cartId,
  cartVersion,
  locale,
  customers,
  voice,
  onToggleListening,
  onInterruptFeedback,
  onConfirmRecoveredInterim,
  onDismissRecoveredInterim,
  onRegisterVoiceHandler,
  onCheckoutReadyChange,
  onCheckoutStageChange,
  onSubmittingChange,
  onClose,
  onRefreshCart,
  onRefreshCustomers,
  onInvoiceCommitted,
}: CheckoutDialogProps) {
  const [settlement, setSettlement] = useState<Settlement>("CASH");
  const [customerId, setCustomerId] = useState<string>("");
  const [fundsReceived, setFundsReceived] = useState(false);
  const [confirmedForQuoteKey, setConfirmedForQuoteKey] = useState<string | null>(null);
  const [quote, setQuote] = useState<Review | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestKey, setRequestKey] = useState<string>("");

  const [addingCustomer, setAddingCustomer] = useState(false);
  const [newCustomerName, setNewCustomerName] = useState("");
  const [newCustomerPhone, setNewCustomerPhone] = useState("");
  const [customerError, setCustomerError] = useState<string | null>(null);

  const [customerCandidates, setCustomerCandidates] = useState<CustomerRecord[]>([]);
  const [pendingNewCustomerName, setPendingNewCustomerName] = useState<string | null>(null);
  const [checkoutFeedback, setCheckoutFeedback] = useState<string | null>(null);
  const [lastHeardText, setLastHeardText] = useState<string>("");
  const [lastInterpretedText, setLastInterpretedText] = useState<string | null>(null);
  const [checkoutTextDraft, setCheckoutTextDraft] = useState<string>("");

  const quoteSeqRef = useRef(0);
  const submittingRef = useRef(false);
  const creatingCustomerRef = useRef(false);
  const committedRef = useRef(false);
  const confirmTargetRef = useRef<ConfirmationTarget | null>(null);
  const settlementRef = useRef<Settlement>(settlement);
  const customerIdRef = useRef<string>(customerId);

  useEffect(() => {
    settlementRef.current = settlement;
    customerIdRef.current = customerId;
  }, [customerId, settlement]);

  useEffect(() => {
    onSubmittingChange?.(submitting);
    return () => {
      onSubmittingChange?.(false);
    };
  }, [onSubmittingChange, submitting]);

  const buildTarget = useCallback(
    (q: Review): ConfirmationTarget => ({
      storeId,
      cartId,
      cartVersion: q.cartVersion,
      totalMinor: q.totalMinor,
      customerId: q.customerId ?? null,
      settlementKind: q.settlementKind,
      quoteFingerprint: q.quoteFingerprint,
    }),
    [cartId, storeId],
  );

  const clearVoiceConfirmation = useCallback(() => {
    confirmTargetRef.current = null;
    onCheckoutStageChange?.("CHECKOUT_REVIEW");
  }, [onCheckoutStageChange]);

  const fetchQuote = useCallback(
    async (
      method: Settlement,
      selectedCustomerId: string,
      versionOverride?: number,
    ): Promise<Review | null> => {
      if (!storeId || !cartId) return null;
      const seq = ++quoteSeqRef.current;
      setError(null);
      setFundsReceived(false);
      setConfirmedForQuoteKey(null);
      clearVoiceConfirmation();
      if (method === "CREDIT" && !selectedCustomerId) {
        setQuote(null);
        setQuoteLoading(false);
        return null;
      }
      try {
        const result = await counterApi.quote(storeId, cartId, {
          expectedVersion: versionOverride ?? cartVersion,
          settlementKind: method,
          customerId: selectedCustomerId ? selectedCustomerId : null,
        });
        if (seq !== quoteSeqRef.current) return null;
        setQuote(result);
        setRequestKey(crypto.randomUUID());
        return result;
      } catch (err) {
        if (seq !== quoteSeqRef.current) return null;
        setQuote(null);
        if (err instanceof ApiClientError && err.status === 409) {
          await onRefreshCart();
        }
        setError(err instanceof Error ? err.message : "Unable to load checkout quote.");
        return null;
      } finally {
        if (seq === quoteSeqRef.current) {
          setQuoteLoading(false);
        }
      }
    },
    [cartId, cartVersion, clearVoiceConfirmation, onRefreshCart, storeId],
  );

  const loadQuote = useCallback(
    (method: Settlement, selectedCustomerId: string, versionOverride?: number) => {
      setQuoteLoading(true);
      return fetchQuote(method, selectedCustomerId, versionOverride);
    },
    [fetchQuote],
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const seq = ++quoteSeqRef.current;

    counterApi
      .quote(storeId, cartId, {
        expectedVersion: cartVersion,
        settlementKind: "CASH",
        customerId: null,
      })
      .then((result) => {
        if (cancelled || seq !== quoteSeqRef.current) return;
        setError(null);
        setQuote(result);
        setRequestKey(crypto.randomUUID());
      })
      .catch(async (err: unknown) => {
        if (cancelled || seq !== quoteSeqRef.current) return;
        setQuote(null);
        if (err instanceof ApiClientError && err.status === 409) {
          await onRefreshCart();
        }
        if (!cancelled && seq === quoteSeqRef.current) {
          setError(err instanceof Error ? err.message : "Unable to load checkout quote.");
        }
      })
      .finally(() => {
        if (!cancelled && seq === quoteSeqRef.current) setQuoteLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, storeId, cartId, cartVersion, onRefreshCart]);

  // Interaction readiness: checkout dialog is mounted and bound to active store/cart.
  // Never gate continuous listening on quote availability so Credit customer commands keep working.
  useEffect(() => {
    onCheckoutReadyChange?.(Boolean(open && storeId && cartId));
  }, [cartId, onCheckoutReadyChange, open, storeId]);

  const activeQuoteKey = quote
    ? `${storeId}:${cartId}:${quote.cartVersion}:${quote.totalMinor}:${quote.customerId ?? ""}:${quote.settlementKind}:${quote.quoteFingerprint}`
    : null;
  const effectiveFundsReceived = Boolean(activeQuoteKey) && fundsReceived && confirmedForQuoteKey === activeQuoteKey;

  // Invalidate voice confirmation target if store, cart, or cart revision changes
  useEffect(() => {
    const target = confirmTargetRef.current;
    if (!target) return;
    if (
      target.storeId !== storeId ||
      target.cartId !== cartId ||
      target.cartVersion !== cartVersion
    ) {
      clearVoiceConfirmation();
    }
  }, [cartId, cartVersion, clearVoiceConfirmation, storeId]);

  // Reset in-flight ref if dialog closes or active store/cart changes (state resets on key remount)
  useEffect(() => {
    return () => {
      creatingCustomerRef.current = false;
    };
  }, [open, storeId, cartId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, open, submitting]);

  const handleMethodChange = useCallback(
    async (next: Settlement): Promise<Review | null> => {
      settlementRef.current = next;
      setSettlement(next);
      setCustomerCandidates([]);
      setPendingNewCustomerName(null);
      const nextCustomer = customerIdRef.current;
      return loadQuote(next, nextCustomer);
    },
    [loadQuote],
  );

  const handleCustomerChange = useCallback(
    async (nextId: string): Promise<Review | null> => {
      customerIdRef.current = nextId;
      setCustomerId(nextId);
      setCustomerCandidates([]);
      setPendingNewCustomerName(null);
      return loadQuote(settlementRef.current, nextId);
    },
    [loadQuote],
  );

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newCustomerName.trim();
    if (!name) {
      setCustomerError("Enter a customer name.");
      return;
    }
    setCustomerError(null);
    try {
      const created = await counterApi.createCustomer(storeId, {
        name,
        ...(newCustomerPhone.trim() ? { phone: newCustomerPhone.trim() } : {}),
      });
      await onRefreshCustomers();
      setCustomerId(created.id);
      setNewCustomerName("");
      setNewCustomerPhone("");
      setAddingCustomer(false);
      await loadQuote(settlement, created.id);
    } catch (err) {
      setCustomerError(err instanceof Error ? err.message : "Could not create customer.");
    }
  };

  const handleConfirm = useCallback(
    async (overrideFundsReceived = false): Promise<{ ok: boolean; errorMsg?: string }> => {
      if (!quote || submittingRef.current || committedRef.current) {
        return { ok: false, errorMsg: "Quote is not ready for sale confirmation." };
      }
      if (quote.settlementKind !== "CREDIT" && !effectiveFundsReceived && !overrideFundsReceived) {
        return { ok: false, errorMsg: "Please acknowledge payment receipt first." };
      }
      if (quote.settlementKind === "CREDIT" && !quote.customerId) {
        return { ok: false, errorMsg: "Credit requires selecting a customer." };
      }

      const activeKey = requestKey || crypto.randomUUID();
      if (!requestKey) setRequestKey(activeKey);

      submittingRef.current = true;
      setSubmitting(true);
      setError(null);

      try {
        const invoice = await counterApi.checkout(storeId, cartId, {
          expectedVersion: quote.cartVersion,
          settlementKind: quote.settlementKind,
          customerId: quote.customerId,
          requestKey: activeKey,
          quoteFingerprint: quote.quoteFingerprint,
          confirmed: true,
          ...(quote.settlementKind !== "CREDIT" ? { fundsReceived: true } : {}),
        });
        committedRef.current = true;
        confirmTargetRef.current = null;
        await onInvoiceCommitted(invoice);
        return { ok: true };
      } catch (err) {
        let msg: string;
        if (err instanceof ApiClientError) {
          if (err.status === 409) {
            await onRefreshCart();
            msg = `${err.message} Refreshing quote for review.`;
            setError(msg);
            const latest = await counterApi.cart(storeId, cartId).catch(() => null);
            if (latest && latest.status === "OPEN") {
              await loadQuote(settlement, customerId, latest.version);
            }
          } else {
            msg = err.message;
            setError(msg);
          }
        } else {
          msg =
            "Network error during confirmation. Retry with the button below to recover the original sale without double-billing.";
          setError(msg);
        }
        return { ok: false, errorMsg: msg };
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    },
    [
      cartId,
      customerId,
      effectiveFundsReceived,
      loadQuote,
      onInvoiceCommitted,
      onRefreshCart,
      quote,
      requestKey,
      settlement,
      storeId,
    ],
  );

  const isHindiMode = voice?.languageMode === "hi";
  const isEnglishMode = voice?.languageMode === "en";

  const selectCandidateAndQuote = useCallback(
    async (customer: CustomerRecord): Promise<DispatchCommandOutcome> => {
      const updatedQuote = await handleCustomerChange(customer.id);
      if (!updatedQuote) {
        const msg = isHindiMode
          ? `${customer.name} चुना गया, लेकिन कोट रिफ्रेश नहीं हुआ।`
          : `Selected ${customer.name}, but could not refresh quote. Say 'Refresh quote' or retry.`;
        setCheckoutFeedback(msg);
        return {
          accepted: false,
          hasPendingClarifications: false,
          requiresAttention: true,
          feedbackText: msg,
        };
      }
      const totalStr = formatMinorCurrency(
        updatedQuote.totalMinor,
        updatedQuote.currencyCode,
        updatedQuote.currencyScale,
        locale,
      );
      if (settlementRef.current === "CREDIT") {
        confirmTargetRef.current = buildTarget(updatedQuote);
        onCheckoutStageChange?.("CHECKOUT_CONFIRMATION");
        const msg = isHindiMode
          ? `ग्राहक को चुन लिया गया है — ${customer.name}। उधार के खाते में ${totalStr} दर्ज होगा। 'बिल कन्फर्म कर दो' बोलें।`
          : `${customer.name} selected. Your bill of ${totalStr} will be recorded as outstanding credit. Say 'Confirm sale' to complete.`;
        setCheckoutFeedback(msg);
        return {
          accepted: true,
          hasPendingClarifications: false,
          requiresAttention: true,
          feedbackText: msg,
        };
      }
      const msg = isHindiMode
        ? `ग्राहक को चुन लिया गया है — ${customer.name}।`
        : `${customer.name} selected.`;
      setCheckoutFeedback(msg);
      return {
        accepted: true,
        hasPendingClarifications: false,
        requiresAttention: false,
        feedbackText: msg,
      };
    },
    [buildTarget, handleCustomerChange, isHindiMode, locale, onCheckoutStageChange],
  );

  const createPendingCustomerNow = useCallback(
    async (name: string): Promise<DispatchCommandOutcome> => {
      if (creatingCustomerRef.current) {
        return {
          accepted: false,
          hasPendingClarifications: false,
          requiresAttention: false,
        };
      }
      creatingCustomerRef.current = true;
      try {
        const created = await counterApi.createCustomer(storeId, { name });
        await onRefreshCustomers();
        setPendingNewCustomerName(null);
        setCustomerCandidates([]);
        const updatedQuote = await handleCustomerChange(created.id);
        if (updatedQuote && settlementRef.current === "CREDIT") {
          confirmTargetRef.current = buildTarget(updatedQuote);
          onCheckoutStageChange?.("CHECKOUT_CONFIRMATION");
          const totalStr = formatMinorCurrency(
            updatedQuote.totalMinor,
            updatedQuote.currencyCode,
            updatedQuote.currencyScale,
            locale,
          );
          const msg = isHindiMode
            ? `ग्राहक ${created.name} बन गया और चुन लिया गया है। ${totalStr} उधार बिक्री के लिए 'बिल कन्फर्म कर दो' बोलें।`
            : `Created and selected ${created.name}. Confirm credit sale of ${totalStr}?`;
          setCheckoutFeedback(msg);
          return {
            accepted: true,
            hasPendingClarifications: false,
            requiresAttention: true,
            feedbackText: msg,
          };
        }
        const msg = isHindiMode
          ? `ग्राहक ${created.name} बन गया और चुन लिया गया है।`
          : `Created and selected customer ${created.name}.`;
        setCheckoutFeedback(msg);
        return {
          accepted: true,
          hasPendingClarifications: false,
          requiresAttention: false,
          feedbackText: msg,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Could not create customer.";
        setError(msg);
        setCheckoutFeedback(msg);
        return {
          accepted: false,
          hasPendingClarifications: false,
          requiresAttention: true,
          feedbackText: msg,
        };
      } finally {
        creatingCustomerRef.current = false;
      }
    },
    [
      buildTarget,
      handleCustomerChange,
      isHindiMode,
      locale,
      onCheckoutStageChange,
      onRefreshCustomers,
      storeId,
    ],
  );

  const handleCheckoutTextOrVoice = useCallback(
    async (rawText: string): Promise<DispatchCommandOutcome> => {
      setLastHeardText(rawText);
      const parsed = parseCheckoutVoiceCommand(rawText, {
        awaitingCustomerCreationConfirmation: Boolean(pendingNewCustomerName),
        customerCandidates,
        activeSettlement: settlementRef.current,
        hasValidQuote: Boolean(quote && !quoteLoading),
      });
      setLastInterpretedText(describeCheckoutCommandIntent(parsed));

      switch (parsed.kind) {
        case "RETURN_TO_CART":
        case "CANCEL_CHECKOUT": {
          clearVoiceConfirmation();
          onClose();
          const msg = isHindiMode
            ? parsed.kind === "CANCEL_CHECKOUT"
              ? "चेकआउट रद्द कर दिया गया है।"
              : "कार्ट पर वापस आ गए हैं।"
            : parsed.kind === "CANCEL_CHECKOUT"
              ? "Checkout cancelled."
              : "Returned to cart.";
          return {
            accepted: true,
            hasPendingClarifications: false,
            requiresAttention: false,
            feedbackText: msg,
          };
        }

        case "PRINT_RECEIPT": {
          const msg = isHindiMode
            ? "रसीद बिल पक्का होने के बाद प्रिंट होगी। पहले 'बिल कन्फर्म कर दो' बोलें, फिर 'बिल प्रिंट कर दो'।"
            : "The receipt can only print after the bill is committed. Say 'Confirm sale' first, then 'Print receipt'.";
          setCheckoutFeedback(msg);
          return {
            accepted: false,
            hasPendingClarifications: false,
            requiresAttention: true,
            feedbackText: msg,
          };
        }

        case "START_NEW_BILL": {
          const msg = isHindiMode
            ? "नया बिल शुरू करने से पहले यह बिल कन्फर्म या कैंसल करें।"
            : "Confirm or cancel this bill before starting a new one.";
          setCheckoutFeedback(msg);
          return {
            accepted: false,
            hasPendingClarifications: false,
            requiresAttention: true,
            feedbackText: msg,
          };
        }

        case "CONFIRM_CREATE_CUSTOMER": {
          if (!pendingNewCustomerName) {
            const msg = isHindiMode
              ? "कृपया पहले नए ग्राहक का नाम बताएं।"
              : "Please tell me the new customer's name first.";
            setCheckoutFeedback(msg);
            return { accepted: false, hasPendingClarifications: true, requiresAttention: true, feedbackText: msg };
          }
          if (parsed.targetName && !doCustomerNamesMatch(parsed.targetName, pendingNewCustomerName)) {
            const msg = isHindiMode
              ? `${pendingNewCustomerName} की पुष्टि बाकी है, ${parsed.targetName} की नहीं। जोड़ने के लिए '${pendingNewCustomerName} बना दो' या खोजने के लिए 'ग्राहक ${parsed.targetName}' बोलें।`
              : `${pendingNewCustomerName} is pending confirmation, not ${parsed.targetName}. Say 'Create ${pendingNewCustomerName}' to add ${pendingNewCustomerName}, or say 'Customer ${parsed.targetName}' to look up ${parsed.targetName}.`;
            setCheckoutFeedback(msg);
            return { accepted: false, hasPendingClarifications: true, requiresAttention: true, feedbackText: msg };
          }
          return createPendingCustomerNow(pendingNewCustomerName);
        }

        case "REQUEST_CREATE_CUSTOMER": {
          if (!parsed.targetName) {
            const msg = isHindiMode
              ? "कृपया नए ग्राहक का नाम बताएं।"
              : "Please tell me the new customer's name.";
            setCheckoutFeedback(msg);
            return { accepted: true, hasPendingClarifications: true, requiresAttention: true, feedbackText: msg };
          }
          const matched = matchCustomerForCheckout(parsed.targetName, customers);
          if (matched.kind === "EXACT") {
            return selectCandidateAndQuote(matched.customer);
          }
          if (matched.kind === "AMBIGUOUS") {
            setPendingNewCustomerName(null);
            setCustomerCandidates(matched.candidates);
            const names = matched.candidates.map((c, idx) => `${idx + 1}. ${c.name}`).join(", ");
            const msg = isHindiMode
              ? `एक से अधिक ग्राहक मिले: ${names}। विकल्प नंबर या पूरा नाम बोलें।`
              : `Multiple customers matched: ${names}. Say the option number or full name.`;
            setCheckoutFeedback(msg);
            return {
              accepted: true,
              hasPendingClarifications: true,
              requiresAttention: true,
              feedbackText: msg,
            };
          }
          setCustomerCandidates([]);
          setPendingNewCustomerName(matched.extractedName);
          const msg = isHindiMode
            ? `${matched.extractedName} नाम का ग्राहक नहीं मिला। जोड़ने के लिए 'नया ग्राहक बना दो' बोलें।`
            : `No existing customer named ${matched.extractedName} was found. Say 'Create the customer' to confirm adding ${matched.extractedName}.`;
          setCheckoutFeedback(msg);
          return {
            accepted: true,
            hasPendingClarifications: true,
            requiresAttention: true,
            feedbackText: msg,
          };
        }

        case "CANCEL_CREATE_CUSTOMER": {
          setPendingNewCustomerName(null);
          const msg = isHindiMode
            ? parsed.targetName
              ? `ग्राहक ${parsed.targetName} बनाना रद्द कर दिया गया है।`
              : "नया ग्राहक बनाना रद्द कर दिया गया है।"
            : parsed.targetName
              ? `Cancelled creating customer ${parsed.targetName}.`
              : "Cancelled creating new customer.";
          setCheckoutFeedback(msg);
          return { accepted: true, hasPendingClarifications: false, requiresAttention: false, feedbackText: msg };
        }

        case "CART_MUTATION_IN_CHECKOUT": {
          const msg = isHindiMode
            ? "सामान बदलने या जोड़ने के लिए पहले 'वापस कार्ट पर चलो' बोलें।"
            : "Return to the cart to add or modify items before confirming this bill.";
          setCheckoutFeedback(msg);
          return {
            accepted: false,
            hasPendingClarifications: false,
            requiresAttention: true,
            feedbackText: msg,
          };
        }

        case "SELECT_WALK_IN_CUSTOMER": {
          if (settlement === "CREDIT") {
            const msg = isHindiMode
              ? "उधार के लिए नाम वाला ग्राहक जरूरी है। ग्राहक चुनें या कैश/यूपीआई चुनें।"
              : "Credit requires a named customer account. Select a customer or switch to Cash/UPI.";
            setCheckoutFeedback(msg);
            return { accepted: false, hasPendingClarifications: false, requiresAttention: true, feedbackText: msg };
          }
          await handleCustomerChange("");
          const msg = isHindiMode ? "वॉक-इन ग्राहक चुना गया।" : "Walk-in customer selected.";
          setCheckoutFeedback(msg);
          return { accepted: true, hasPendingClarifications: false, requiresAttention: false, feedbackText: msg };
        }

        case "PICK_CUSTOMER_OPTION": {
          if (customerCandidates.length === 0) {
            const msg = isHindiMode
              ? "अभी कोई ग्राहक विकल्प सूची में नहीं है।"
              : "No customer candidates are awaiting selection.";
            setCheckoutFeedback(msg);
            return { accepted: false, hasPendingClarifications: false, requiresAttention: true, feedbackText: msg };
          }
          let chosen: CustomerRecord | undefined;
          if (parsed.optionNumber !== undefined) {
            chosen = customerCandidates[parsed.optionNumber - 1];
          } else if (parsed.detailQuery) {
            const matches = customerCandidates.filter((c) =>
              (c.phone ?? "").replace(/\D/g, "").endsWith(parsed.detailQuery!),
            );
            if (matches.length === 1) chosen = matches[0];
          }
          if (!chosen) {
            const msg = isHindiMode
              ? `कृपया 1 से ${customerCandidates.length} के बीच विकल्प नंबर बोलें।`
              : `Say an option number between 1 and ${customerCandidates.length}.`;
            setCheckoutFeedback(msg);
            return { accepted: false, hasPendingClarifications: true, requiresAttention: true, feedbackText: msg };
          }
          return selectCandidateAndQuote(chosen);
        }

        case "SELECT_CUSTOMER": {
          if (parsed.setSettlement === "CREDIT" && settlementRef.current !== "CREDIT") {
            settlementRef.current = "CREDIT";
            setSettlement("CREDIT");
          }
          const matched = matchCustomerForCheckout(parsed.query, customers);
          if (matched.kind === "EXACT") {
            return selectCandidateAndQuote(matched.customer);
          }
          if (matched.kind === "AMBIGUOUS") {
            setPendingNewCustomerName(null);
            setCustomerCandidates(matched.candidates);
            const names = matched.candidates.map((c, idx) => `${idx + 1}. ${c.name}`).join(", ");
            const msg = isHindiMode
              ? `एक से अधिक ग्राहक मिले: ${names}। विकल्प नंबर या पूरा नाम बोलें।`
              : `Multiple customers matched: ${names}. Say the option number or full name.`;
            setCheckoutFeedback(msg);
            return {
              accepted: true,
              hasPendingClarifications: true,
              requiresAttention: true,
              feedbackText: msg,
            };
          }
          setCustomerCandidates([]);
          setPendingNewCustomerName(matched.extractedName);
          const msg = isHindiMode
            ? `${matched.extractedName} नाम का ग्राहक नहीं मिला। नया ग्राहक बनाने के लिए 'हाँ, नया ग्राहक बना दो' बोलें।`
            : `No existing customer named ${matched.extractedName} was found. Would you like to create a new customer?`;
          setCheckoutFeedback(msg);
          return {
            accepted: true,
            hasPendingClarifications: true,
            requiresAttention: true,
            feedbackText: msg,
          };
        }

        case "SELECT_SETTLEMENT": {
          settlementRef.current = parsed.method;
          setSettlement(parsed.method);
          setCustomerCandidates([]);
          setPendingNewCustomerName(null);
          const activeCustId = customerIdRef.current;
          if (parsed.method === "CREDIT") {
            // Do NOT silently pick an arbitrary customer on Credit if none is selected yet
            const updatedQuote = await loadQuote("CREDIT", activeCustId);
            if (!activeCustId) {
              const msg = isHindiMode
                ? "उधार के खाते में बिक्री दर्ज होगी। ग्राहक का नाम बताएं।"
                : "Credit selected. Please tell me the customer's name.";
              setCheckoutFeedback(msg);
              return {
                accepted: true,
                hasPendingClarifications: true,
                requiresAttention: true,
                feedbackText: msg,
              };
            }
            const selectedCustomer = customers.find((c) => c.id === activeCustId);
            if (updatedQuote) {
              confirmTargetRef.current = buildTarget(updatedQuote);
              onCheckoutStageChange?.("CHECKOUT_CONFIRMATION");
              const totalStr = formatMinorCurrency(
                updatedQuote.totalMinor,
                updatedQuote.currencyCode,
                updatedQuote.currencyScale,
                locale,
              );
              const msg = isHindiMode
                ? `उधार के खाते में बिक्री दर्ज होगी (${selectedCustomer?.name ?? "ग्राहक"}, ${totalStr})। 'बिल कन्फर्म कर दो' बोलें।`
                : `Credit selected for ${selectedCustomer?.name ?? "customer"}. Confirm credit sale of ${totalStr}?`;
              setCheckoutFeedback(msg);
              return {
                accepted: true,
                hasPendingClarifications: false,
                requiresAttention: true,
                feedbackText: msg,
              };
            }
            const msg = isHindiMode
              ? "उधार चुना गया है। ग्राहक चुनें या कोट रिफ्रेश करें।"
              : "Credit selected. Say 'Refresh quote' or select a customer.";
            setCheckoutFeedback(msg);
            return { accepted: true, hasPendingClarifications: true, requiresAttention: true, feedbackText: msg };
          }

          const updatedQuote = await loadQuote(parsed.method, activeCustId);
          const label = parsed.method === "DIGITAL" ? "Digital / UPI" : "Cash";
          const cuePhrase = parsed.method === "DIGITAL" ? "UPI payment received" : "Cash received";
          if (updatedQuote) {
            const totalStr = formatMinorCurrency(
              updatedQuote.totalMinor,
              updatedQuote.currencyCode,
              updatedQuote.currencyScale,
              locale,
            );
            const msg = isHindiMode
              ? parsed.method === "DIGITAL"
                ? `यूपीआई पेमेंट चुन लिया गया है। ${totalStr} मिलने पर 'यूपीआई हो गया' बोलें।`
                : `कैश पेमेंट चुन लिया गया है। ${totalStr} मिलने पर 'कैश मिल गया' बोलें।`
              : `${label} selected. Say ${cuePhrase} once you have received ${totalStr}.`;
            setCheckoutFeedback(msg);
            return {
              accepted: true,
              hasPendingClarifications: false,
              requiresAttention: true,
              feedbackText: msg,
            };
          }
          const msg = isHindiMode
            ? parsed.method === "DIGITAL"
              ? "यूपीआई पेमेंट चुन लिया गया है।"
              : "कैश पेमेंट चुन लिया गया है।"
            : `${label} selected.`;
          setCheckoutFeedback(msg);
          return { accepted: true, hasPendingClarifications: false, requiresAttention: false, feedbackText: msg };
        }

        case "AMBIGUOUS_SETTLEMENT_ACK": {
          // Safe handling for mixed cues like "कैश पेमेंट हाँ कर दो": NEVER mark fundsReceived or commit!
          setCustomerCandidates([]);
          setPendingNewCustomerName(null);
          let activeQuote = quote;
          if (parsed.method !== settlement) {
            setSettlement(parsed.method);
            activeQuote = await loadQuote(parsed.method, customerId);
          } else {
            setFundsReceived(false);
            setConfirmedForQuoteKey(null);
            clearVoiceConfirmation();
          }
          if (parsed.method === "CREDIT") {
            const msg = isHindiMode
              ? customerId
                ? "उधार में नकद प्राप्ति दर्ज नहीं होती। बिक्री पक्की करने के लिए 'बिल कन्फर्म कर दो' बोलें।"
                : "उधार चुना गया है। अभी ग्राहक का नाम चुनें।"
              : customerId
                ? "Credit does not record cash receipt. Say Confirm sale to record the credit bill."
                : "Credit selected. Payment is not marked received; select a customer first.";
            setCheckoutFeedback(msg);
            return {
              accepted: true,
              hasPendingClarifications: !customerId,
              requiresAttention: true,
              feedbackText: msg,
            };
          }
          const label = parsed.method === "DIGITAL" ? "Digital / UPI" : "Cash";
          const cuePhrase = parsed.method === "DIGITAL" ? "UPI payment received" : "Cash received";
          const totalStr = activeQuote
            ? formatMinorCurrency(activeQuote.totalMinor, activeQuote.currencyCode, activeQuote.currencyScale, locale)
            : isHindiMode
              ? "बिल राशि"
              : "the bill total";
          const msg = isHindiMode
            ? parsed.method === "DIGITAL"
              ? `यूपीआई चुना गया है, लेकिन पेमेंट अभी प्राप्त नहीं माना गया है। ${totalStr} मिलने पर 'यूपीआई हो गया' बोलें।`
              : `कैश चुना गया है, लेकिन पेमेंट अभी प्राप्त नहीं माना गया है। ${totalStr} मिलने पर 'कैश मिल गया' बोलें।`
            : `${label} selected, but payment has not been acknowledged. Please say ${cuePhrase} after receiving ${totalStr}.`;
          setCheckoutFeedback(msg);
          return {
            accepted: true,
            hasPendingClarifications: true,
            requiresAttention: true,
            feedbackText: msg,
          };
        }

        case "ACKNOWLEDGE_PAYMENT": {
          if (!quote || quoteLoading) {
            const msg = isHindiMode
              ? "कोट अभी गणना हो रही है — कृपया थोड़ा इंतज़ार करें।"
              : "Quote is still calculating — please wait.";
            setCheckoutFeedback(msg);
            return { accepted: false, hasPendingClarifications: false, requiresAttention: true, feedbackText: msg };
          }
          if (settlement === "CREDIT") {
            const selectedCustomer = customers.find((c) => c.id === customerId);
            if (!customerId) {
              const msg = isHindiMode
                ? "उधार में नकद प्राप्ति दर्ज नहीं होती। पहले ग्राहक चुनें।"
                : "Credit records an unpaid ledger balance. Select a customer first.";
              setCheckoutFeedback(msg);
              return { accepted: false, hasPendingClarifications: true, requiresAttention: true, feedbackText: msg };
            }
            confirmTargetRef.current = buildTarget(quote);
            onCheckoutStageChange?.("CHECKOUT_CONFIRMATION");
            const totalStr = formatMinorCurrency(quote.totalMinor, quote.currencyCode, quote.currencyScale, locale);
            const msg = isHindiMode
              ? `उधार में नकद प्राप्ति दर्ज नहीं होती। ${selectedCustomer?.name ?? "ग्राहक"} के लिए ${totalStr} उधार पक्का करने हेतु 'बिल कन्फर्म कर दो' बोलें।`
              : `Credit does not record received cash. Confirm credit sale of ${totalStr} for ${selectedCustomer?.name ?? "customer"}?`;
            setCheckoutFeedback(msg);
            return { accepted: true, hasPendingClarifications: false, requiresAttention: true, feedbackText: msg };
          }
          if (parsed.explicitMethod && parsed.explicitMethod !== settlement) {
            setFundsReceived(false);
            setConfirmedForQuoteKey(null);
            clearVoiceConfirmation();
            const activeLabel = settlement === "DIGITAL" ? "Digital / UPI" : "Cash";
            const spokenLabel = parsed.explicitMethod === "DIGITAL" ? "UPI" : "Cash";
            const switchCmd = parsed.explicitMethod === "DIGITAL" ? "UPI" : "Cash payment";
            const ackCmd = settlement === "DIGITAL" ? "UPI payment received" : "Cash received";
            const msg = isHindiMode
              ? settlement === "DIGITAL"
                ? `अभी यूपीआई चुना हुआ है, कैश नहीं। तरीका बदलने के लिए 'कैश' बोलें।`
                : `अभी कैश चुना हुआ है, यूपीआई नहीं। तरीका बदलने के लिए 'यूपीआई' बोलें।`
              : `Selected method is ${activeLabel}, not ${spokenLabel}. Say '${switchCmd}' to switch method, or '${ackCmd}' to confirm ${activeLabel} receipt.`;
            setCheckoutFeedback(msg);
            return { accepted: false, hasPendingClarifications: true, requiresAttention: true, feedbackText: msg };
          }

          setFundsReceived(true);
          setConfirmedForQuoteKey(
            `${storeId}:${cartId}:${quote.cartVersion}:${quote.totalMinor}:${quote.customerId ?? ""}:${quote.settlementKind}:${quote.quoteFingerprint}`,
          );
          confirmTargetRef.current = buildTarget(quote);
          onCheckoutStageChange?.("CHECKOUT_CONFIRMATION");
          const totalStr = formatMinorCurrency(quote.totalMinor, quote.currencyCode, quote.currencyScale, locale);
          const methodWord = settlement === "DIGITAL" ? "UPI" : "Cash";
          const msg = isHindiMode
            ? settlement === "DIGITAL"
              ? `यूपीआई भुगतान की पुष्टि हो गई है (${totalStr})। बिल पूरा करने के लिए बोलिए, बिल कन्फर्म कर दो।`
              : `कैश भुगतान की पुष्टि हो गई है (${totalStr})। बिल पूरा करने के लिए बोलिए, बिल कन्फर्म कर दो।`
            : `${methodWord} payment received (${totalStr}). Say Confirm sale to complete the transaction.`;
          setCheckoutFeedback(msg);
          return {
            accepted: true,
            hasPendingClarifications: false,
            requiresAttention: true,
            feedbackText: msg,
          };
        }

        case "REVOKE_PAYMENT_OR_CONFIRMATION": {
          // Clear any prior payment acknowledgement and confirmation target so unsafe auth cannot persist.
          setFundsReceived(false);
          setConfirmedForQuoteKey(null);
          clearVoiceConfirmation();
          setPendingNewCustomerName(null);
          const cuePhrase = settlement === "DIGITAL" ? "UPI payment received" : "Cash received";
          const msg = isHindiMode
            ? parsed.reason === "future_payment"
              ? "भविष्य में मिलने वाला भुगतान अभी प्राप्त नहीं माना जा सकता। भुगतान मिलने पर ही पुष्टि करें।"
              : parsed.reason === "conditional_or_question"
                ? "सवाल या शर्त से भुगतान या बिक्री की पुष्टि नहीं होती। भुगतान मिलने पर स्पष्ट पुष्टि बोलें।"
                : parsed.reason === "payment_not_received"
                  ? "भुगतान प्राप्त नहीं हुआ है — पेमेंट प्राप्ति हटा दी गई है।"
                  : "बिल कन्फर्मेशन रोक दिया गया है। तैयार होने पर 'बिल कन्फर्म कर दो' बोलें।"
            : parsed.reason === "future_payment"
              ? "Future or promised payment cannot be marked received yet. Confirm only after collecting payment."
              : parsed.reason === "conditional_or_question"
                ? "Questions or conditional statements do not confirm payment or commit the sale. Confirm explicitly once payment is received."
                : parsed.reason === "payment_not_received"
                  ? settlement === "CREDIT"
                    ? "Confirmation cleared. Review customer details and say 'Confirm sale' only when ready."
                    : `Payment acknowledgement cleared. Payment is marked not received — say '${cuePhrase}' only after collecting payment.`
                  : settlement === "CREDIT"
                    ? "Sale confirmation cleared. Say 'Confirm sale' when ready to finalize credit."
                    : `Sale confirmation cancelled and payment acknowledgement cleared. Confirm receipt ('${cuePhrase}') before saying 'Confirm sale'.`;
          setCheckoutFeedback(msg);
          return {
            accepted: true,
            hasPendingClarifications: true,
            requiresAttention: true,
            feedbackText: msg,
          };
        }

        case "GENERIC_AFFIRMATIVE": {
          const msg = isHindiMode
            ? settlement === "CREDIT"
              ? "उधार बिक्री पूरी करने के लिए 'बिल कन्फर्म कर दो' बोलें।"
              : effectiveFundsReceived
                ? "बिल फाइनल करने के लिए 'बिल कन्फर्म कर दो' बोलें।"
                : settlement === "DIGITAL"
                  ? "पहले 'यूपीआई हो गया' बोलकर पेमेंट प्राप्त होने की पुष्टि करें।"
                  : "पहले 'कैश मिल गया' बोलकर पेमेंट प्राप्त होने की पुष्टि करें।"
            : settlement === "CREDIT"
              ? "Say 'Confirm sale' to complete credit billing, or 'Cancel checkout'."
              : effectiveFundsReceived
                ? "Please say 'Confirm sale' to finalize the bill, or 'Cancel checkout'."
                : settlement === "DIGITAL"
                  ? "Digital / UPI payment has not been acknowledged. Please say UPI payment received first."
                  : "Cash payment has not been acknowledged. Please say Cash received first.";
          setCheckoutFeedback(msg);
          return {
            accepted: false,
            hasPendingClarifications: false,
            requiresAttention: true,
            feedbackText: msg,
          };
        }

        case "CONFIRM_SALE": {
          if (submittingRef.current || committedRef.current) {
            return { accepted: false, hasPendingClarifications: false, requiresAttention: false };
          }
          if (settlementRef.current === "CREDIT" && !customerIdRef.current) {
            const msg = isHindiMode
              ? "उधार बिक्री से पहले ग्राहक का नाम चुनना जरूरी है। ग्राहक का नाम बताएं।"
              : "Credit requires selecting a customer account before confirming. Please tell me the customer's name.";
            setCheckoutFeedback(msg);
            return { accepted: false, hasPendingClarifications: true, requiresAttention: true, feedbackText: msg };
          }
          if (!quote || quoteLoading) {
            const msg = isHindiMode
              ? "कोट अभी तैयार नहीं है — कृपया थोड़ा इंतज़ार करें।"
              : "Quote is not ready yet — wait for quote calculation.";
            setCheckoutFeedback(msg);
            return { accepted: false, hasPendingClarifications: false, requiresAttention: true, feedbackText: msg };
          }
          if (settlementRef.current === "CREDIT" && !quote.customerId) {
            const msg = isHindiMode
              ? "उधार बिक्री से पहले ग्राहक का नाम चुनना जरूरी है। ग्राहक का नाम बताएं।"
              : "Credit requires selecting a customer account before confirming. Please tell me the customer's name.";
            setCheckoutFeedback(msg);
            return { accepted: false, hasPendingClarifications: true, requiresAttention: true, feedbackText: msg };
          }
          if (settlement !== "CREDIT" && !effectiveFundsReceived) {
            const msg = isHindiMode
              ? settlement === "DIGITAL"
                ? "यूपीआई पेमेंट अभी प्राप्त नहीं माना गया है। पेमेंट मिलने पर 'यूपीआई हो गया' बोलें।"
                : "कैश अभी प्राप्त नहीं माना गया है। पैसे मिलने पर 'कैश मिल गया' बोलें।"
              : settlement === "DIGITAL"
                ? "Digital / UPI payment has not been acknowledged. Please say UPI payment received after receiving the payment."
                : "Cash payment has not been acknowledged. Please say Cash received after receiving the payment.";
            setCheckoutFeedback(msg);
            return { accepted: false, hasPendingClarifications: false, requiresAttention: true, feedbackText: msg };
          }

          const target = confirmTargetRef.current;
          const targetMatches =
            Boolean(target) &&
            target!.storeId === storeId &&
            target!.cartId === cartId &&
            target!.cartVersion === quote.cartVersion &&
            target!.totalMinor === quote.totalMinor &&
            target!.customerId === (quote.customerId ?? null) &&
            target!.settlementKind === quote.settlementKind &&
            target!.quoteFingerprint === quote.quoteFingerprint;

          if (!targetMatches) {
            confirmTargetRef.current = buildTarget(quote);
            onCheckoutStageChange?.("CHECKOUT_CONFIRMATION");
            const totalStr = formatMinorCurrency(quote.totalMinor, quote.currencyCode, quote.currencyScale, locale);
            const msg = isHindiMode
              ? `कोट अपडेट हो गया है (${totalStr})। पुष्टि के लिए एक बार फिर 'बिल कन्फर्म कर दो' बोलें।`
              : settlement === "CREDIT"
                ? `Quote updated. Say 'Confirm sale' once more to confirm credit sale of ${totalStr}.`
                : `Quote updated. Say 'Confirm sale' once more to confirm ${settlement === "DIGITAL" ? "UPI" : "cash"} sale for ${totalStr}.`;
            setCheckoutFeedback(msg);
            return { accepted: true, hasPendingClarifications: false, requiresAttention: true, feedbackText: msg };
          }

          const outcome = await handleConfirm(effectiveFundsReceived);
          if (!outcome.ok) {
            const errMsg = outcome.errorMsg ?? "Checkout failed.";
            setCheckoutFeedback(errMsg);
            return {
              accepted: false,
              hasPendingClarifications: false,
              requiresAttention: true,
              feedbackText: errMsg,
            };
          }
          return {
            accepted: true,
            hasPendingClarifications: false,
            requiresAttention: false,
          };
        }

        case "QUERY_TOTAL": {
          if (!quote) {
            const msg = isHindiMode ? "टोटल अभी गणना हो रही है।" : "Total is still calculating.";
            setCheckoutFeedback(msg);
            return { accepted: false, hasPendingClarifications: false, requiresAttention: false, feedbackText: msg };
          }
          const totalStr = formatMinorCurrency(quote.totalMinor, quote.currencyCode, quote.currencyScale, locale);
          const msg = isHindiMode ? `कुल बिल ${totalStr} है।` : `Final total is ${totalStr}.`;
          setCheckoutFeedback(msg);
          return { accepted: true, hasPendingClarifications: false, requiresAttention: false, feedbackText: msg };
        }

        case "REFRESH_QUOTE": {
          const activeMethod = settlementRef.current;
          const activeCust = customerIdRef.current;
          if (activeMethod === "CREDIT" && !activeCust) {
            const msg = isHindiMode
              ? "उधार के लिए पहले ग्राहक चुनना जरूरी है। ग्राहक का नाम बताएं।"
              : "Credit requires selecting a customer first. Tell me the customer's name.";
            setCheckoutFeedback(msg);
            return { accepted: true, hasPendingClarifications: true, requiresAttention: true, feedbackText: msg };
          }
          const refreshed = await loadQuote(activeMethod, activeCust);
          if (!refreshed) {
            const msg = isHindiMode
              ? "कोट रिफ्रेश नहीं हो सका। कृपया फिर कोशिश करें।"
              : "Could not refresh quote. Please try again.";
            setCheckoutFeedback(msg);
            return { accepted: false, hasPendingClarifications: false, requiresAttention: true, feedbackText: msg };
          }
          const totalStr = formatMinorCurrency(refreshed.totalMinor, refreshed.currencyCode, refreshed.currencyScale, locale);
          if (activeMethod === "CREDIT" && activeCust) {
            confirmTargetRef.current = buildTarget(refreshed);
            onCheckoutStageChange?.("CHECKOUT_CONFIRMATION");
            const msg = isHindiMode
              ? `कोट रिफ्रेश हो गया। कुल राशि ${totalStr} है। 'बिल कन्फर्म कर दो' बोलें।`
              : `Quote refreshed. Total is ${totalStr}. Say 'Confirm sale' to confirm credit sale.`;
            setCheckoutFeedback(msg);
            return { accepted: true, hasPendingClarifications: false, requiresAttention: true, feedbackText: msg };
          }
          const msg = isHindiMode
            ? `कोट रिफ्रेश हो गया। कुल राशि ${totalStr} है।`
            : `Quote refreshed. Total is ${totalStr}.`;
          setCheckoutFeedback(msg);
          return { accepted: true, hasPendingClarifications: false, requiresAttention: true, feedbackText: msg };
        }

        case "READ_STATUS": {
          const activeMethod = settlementRef.current;
          const activeCustName = customers.find((c) => c.id === customerIdRef.current)?.name;
          const statusMsg = isHindiMode
            ? activeMethod === "CREDIT" && !customerIdRef.current
              ? "उधार चुना गया है। ग्राहक के नाम की प्रतीक्षा है।"
              : quote
                ? `${activeMethod === "CREDIT" ? `${activeCustName ?? "ग्राहक"} के नाम उधार` : activeMethod === "DIGITAL" ? "यूपीआई" : "कैश"}, कुल ${formatMinorCurrency(quote.totalMinor, quote.currencyCode, quote.currencyScale, locale)}। ${
                    activeMethod === "CREDIT"
                      ? "पूरा करने के लिए 'बिल कन्फर्म कर दो' बोलें।"
                      : effectiveFundsReceived
                        ? "भुगतान की पुष्टि हो चुकी है। 'बिल कन्फर्म कर दो' बोलें।"
                        : `पहले '${activeMethod === "DIGITAL" ? "यूपीआई हो गया" : "कैश मिल गया"}' बोलें।`
                  }`
                : "कोट उपलब्ध नहीं है। कोट रिफ्रेश करें या ग्राहक चुनें।"
            : activeMethod === "CREDIT" && !customerIdRef.current
              ? "Credit selected. Waiting for customer name."
              : quote
                ? `${activeMethod === "CREDIT" ? `Credit for ${activeCustName ?? "customer"}` : activeMethod === "DIGITAL" ? "Digital / UPI" : "Cash"}, total ${formatMinorCurrency(quote.totalMinor, quote.currencyCode, quote.currencyScale, locale)}. ${
                    activeMethod === "CREDIT"
                      ? "Say Confirm sale to complete."
                      : effectiveFundsReceived
                        ? "Payment acknowledged. Say Confirm sale to complete."
                        : `Say ${activeMethod === "DIGITAL" ? "UPI payment received" : "Cash received"} first.`
                  }`
                : "Quote unavailable. Say Refresh quote or select a customer.";
          setCheckoutFeedback(statusMsg);
          return { accepted: true, hasPendingClarifications: false, requiresAttention: true, feedbackText: statusMsg };
        }

        case "NO_ACTION":
        default: {
          const msg = isHindiMode
            ? "'कैश', 'यूपीआई', 'ग्राहक का नाम', 'कैश मिल गया' या 'बिल कन्फर्म कर दो' बोलें।"
            : "Say 'Cash payment', 'UPI', 'Customer name', 'Cash received', or 'Confirm sale'.";
          setCheckoutFeedback(msg);
          return {
            accepted: false,
            hasPendingClarifications: false,
            requiresAttention: true,
            feedbackText: msg,
          };
        }
      }
    },
    [
      buildTarget,
      cartId,
      clearVoiceConfirmation,
      createPendingCustomerNow,
      customerCandidates,
      customerId,
      customers,
      effectiveFundsReceived,
      handleConfirm,
      handleCustomerChange,
      isHindiMode,
      loadQuote,
      locale,
      onCheckoutStageChange,
      onClose,
      pendingNewCustomerName,
      quote,
      quoteLoading,
      selectCandidateAndQuote,
      settlement,
      storeId,
    ],
  );

  // Bind handler into single shared VoiceSessionController only while checkout is open
  useEffect(() => {
    if (!open || !onRegisterVoiceHandler) return;
    onRegisterVoiceHandler(async (input) => {
      if (!isExecutableProvenance(input.provenance)) {
        return {
          accepted: false,
          hasPendingClarifications: false,
          requiresAttention: false,
          rejectedReason: "unfinalized_interim_blocked",
        };
      }
      if (input.storeId !== storeId || input.cartId !== cartId) {
        return { accepted: false, hasPendingClarifications: false, requiresAttention: false };
      }
      return handleCheckoutTextOrVoice(input.text);
    });
    return () => {
      onRegisterVoiceHandler(null);
    };
  }, [cartId, handleCheckoutTextOrVoice, onRegisterVoiceHandler, open, storeId]);

  if (!open) return null;

  const needsAcknowledgement = settlement !== "CREDIT";
  const canConfirm =
    Boolean(quote) &&
    !quoteLoading &&
    !submitting &&
    (settlement !== "CREDIT" || Boolean(quote?.customerId)) &&
    (!needsAcknowledgement || effectiveFundsReceived);

  const selectedCustomerName =
    customers.find((c) => c.id === customerId)?.name ??
    (settlement === "CREDIT" ? "No customer selected" : "Walk-in customer");
  const paymentAckLabel =
    settlement === "CREDIT"
      ? "On credit ledger"
      : effectiveFundsReceived
        ? "Acknowledged"
        : "Not acknowledged";
  const quoteTotalFormatted = quote
    ? formatMinorCurrency(quote.totalMinor, quote.currencyCode, quote.currencyScale, locale)
    : null;
  const requiredNextAction = quoteLoading
    ? isHindiMode
      ? "कोट की गणना हो रही है…"
      : "Calculating authoritative quote…"
    : pendingNewCustomerName
      ? isHindiMode
        ? `${pendingNewCustomerName} जोड़ने के लिए 'हाँ, नया ग्राहक बना दो' या 'कैंसल' बोलें।`
        : `Say 'Yes create' to add ${pendingNewCustomerName}, or 'Cancel'.`
      : customerCandidates.length > 0
        ? isHindiMode
          ? `ग्राहक चुनने के लिए विकल्प 1–${customerCandidates.length} बोलें।`
          : `Say option 1–${customerCandidates.length} to select customer.`
        : settlement === "CREDIT" && !quote?.customerId
          ? isHindiMode
            ? "ग्राहक का नाम बोलें (उदा. 'ग्राहक का नाम रमेश है')।"
            : "Say 'Customer name' followed by the customer's name."
          : needsAcknowledgement && !effectiveFundsReceived
            ? isHindiMode
              ? settlement === "DIGITAL"
                ? `भुगतान मिलने पर 'यूपीआई हो गया' बोलें (${quoteTotalFormatted ?? "भुगतान"})।`
                : `पैसे मिलने पर 'कैश मिल गया' बोलें (${quoteTotalFormatted ?? "भुगतान"})।`
              : isEnglishMode
                ? `Say '${settlement === "DIGITAL" ? "UPI payment received" : "Cash received"}' once you have received ${quoteTotalFormatted ?? "payment"}.`
                : `Say '${settlement === "DIGITAL" ? "UPI payment received' or 'यूपीआई हो गया" : "Cash received' or 'कैश मिल गया"}' once you have received ${quoteTotalFormatted ?? "payment"}.`
            : isHindiMode
              ? "बिल पूरा करने के लिए 'बिल कन्फर्म कर दो' बोलें।"
              : isEnglishMode
                ? "Say 'Confirm sale' or tap Confirm sale to complete."
                : "Say 'Confirm sale' or 'बिल कन्फर्म कर दो' to complete.";

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-foreground/55 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkout-review-title"
    >
      <div className="flex max-h-[92svh] w-full max-w-2xl flex-col overflow-hidden rounded-panel border border-border bg-surface shadow-2xl">
        <div className="flex shrink-0 items-center justify-between border-b border-border px-5 py-3.5">
          <div>
            <h3 id="checkout-review-title" className="text-lg font-semibold text-foreground">
              Review bill & confirm sale
            </h3>
            <p className="text-xs text-muted-foreground">
              Demo / Non-Tax Invoice ·{" "}
              {voice?.state === "reconnecting"
                ? "Voice checkout reconnecting…"
                : voice?.state === "error"
                  ? "Microphone unavailable"
                  : voice?.intendedListening
                    ? "Voice checkout active"
                    : "Voice-ready confirmation"}
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-control text-muted-foreground hover:bg-surface-muted hover:text-foreground disabled:opacity-40"
            aria-label="Back to cart"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Compact checkout voice control + accessible command bar */}
          <div className="space-y-2.5 rounded-card border border-border bg-background p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1 space-y-0.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-foreground">Checkout voice</span>
                  <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                    {voice?.state === "speaking"
                      ? "Speaking…"
                      : voice?.state === "processing" || voice?.state === "updating"
                        ? "Understanding…"
                        : voice?.state === "reconnecting"
                          ? "Reconnecting…"
                          : voice?.state === "requesting_permission"
                            ? "Connecting…"
                            : voice?.state === "error"
                              ? "Microphone unavailable"
                              : voice?.state === "awaiting_clarification"
                                ? "Awaiting your reply"
                                : voice?.state === "hearing"
                                  ? "Hearing…"
                                  : voice?.state === "listening" || voice?.intendedListening
                                    ? "Listening"
                                    : voice?.supported
                                      ? "Mic off"
                                      : "Voice unavailable — use controls or text"}
                  </span>
                  {voice?.interactionContext === "CHECKOUT_CONFIRMATION" && (
                    <span className="rounded bg-primary/20 px-1.5 py-0.5 text-[11px] font-semibold text-foreground">
                      Awaiting confirmation
                    </span>
                  )}
                  <span className="text-[11px] text-muted-foreground">
                    Listening only · Voice feedback muted
                  </span>
                </div>
                {lastHeardText && (
                  <p className="truncate text-muted-foreground">
                    Heard: <span className="font-medium text-foreground">{lastHeardText}</span>
                  </p>
                )}
                {lastHeardText && lastInterpretedText && (
                  <p className="truncate text-muted-foreground">
                    Interpreted: <span className="font-medium text-foreground">{lastInterpretedText}</span>
                  </p>
                )}
                {voice?.interimTranscript && (
                  <p className="truncate italic text-muted-foreground">
                    Hearing… {voice.interimTranscript}
                  </p>
                )}
                <RecoveredInterimBanner
                  compact
                  transcript={voice?.recoveredInterimTranscript}
                  disabled={submitting}
                  onConfirm={onConfirmRecoveredInterim}
                  onDismiss={onDismissRecoveredInterim}
                />
                <p className="font-medium text-foreground" aria-live="polite">
                  Verbl:{" "}
                  <span className="font-semibold">
                    {checkoutFeedback ?? requiredNextAction}
                  </span>
                </p>
                <div className="flex flex-wrap gap-1.5 pt-1 text-[11px] text-muted-foreground">
                  <span className="rounded bg-surface-muted px-1.5 py-0.5">
                    Method: <strong className="text-foreground">{settlement === "DIGITAL" ? "Digital / UPI" : settlement === "CREDIT" ? "Credit" : "Cash"}</strong>
                  </span>
                  <span className="rounded bg-surface-muted px-1.5 py-0.5">
                    Customer: <strong className="text-foreground">{selectedCustomerName}</strong>
                  </span>
                  <span className="rounded bg-surface-muted px-1.5 py-0.5">
                    Payment: <strong className="text-foreground">{paymentAckLabel}</strong>
                  </span>
                  <span className="rounded bg-surface-muted px-1.5 py-0.5">
                    Next: <strong className="text-foreground">{requiredNextAction}</strong>
                  </span>
                </div>
              </div>

              <div className="flex shrink-0 flex-col items-end gap-1">
                <div className="flex items-center gap-1.5">
                  {voice?.state === "speaking" && onInterruptFeedback && (
                    <button
                      type="button"
                      onClick={onInterruptFeedback}
                      className="inline-flex min-h-9 items-center gap-1 rounded-control border border-control-border bg-surface px-2.5 text-xs font-medium text-foreground"
                    >
                      <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Stop speaking</span>
                    </button>
                  )}
                  {onToggleListening && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={onToggleListening}
                      aria-label={voice?.intendedListening ? "Stop checkout listening" : "Start voice checkout"}
                      className={`inline-flex min-h-9 items-center gap-1.5 rounded-control px-3 text-xs font-semibold transition-colors disabled:opacity-45 ${voice?.intendedListening
                        ? "border border-danger/40 bg-danger-bg text-danger"
                        : "border border-control-border bg-surface text-foreground hover:bg-surface-muted"
                        }`}
                    >
                      {voice?.intendedListening ? (
                        <>
                          <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Stop listening</span>
                        </>
                      ) : (
                        <>
                          <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Voice checkout</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
                {voice?.supported && onToggleListening && (
                  <MicShortcutHint active={voice.intendedListening} compact />
                )}
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const cmd = checkoutTextDraft.trim();
                if (!cmd || submitting) return;
                setCheckoutTextDraft("");
                void handleCheckoutTextOrVoice(cmd);
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                aria-label="Checkout voice command"
                value={checkoutTextDraft}
                disabled={submitting}
                onChange={(e) => setCheckoutTextDraft(e.target.value)}
                placeholder='Say or type "Cash payment", "Customer name…", "Payment received", "Confirm sale"…'
                className="min-h-9 min-w-0 flex-1 rounded-control border border-control-border bg-surface px-3 text-xs text-foreground"
              />
              <button
                type="submit"
                disabled={submitting || !checkoutTextDraft.trim()}
                aria-label="Run checkout command"
                className="inline-flex min-h-9 items-center gap-1 rounded-control border border-control-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-muted disabled:opacity-45"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Apply</span>
              </button>
            </form>
          </div>

          {/* Payment method */}
          <div className="space-y-2">
            <span className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Settlement method
            </span>
            <div className="grid grid-cols-3 gap-2">
              {[
                { kind: "CASH" as const, label: "Cash", icon: Banknote },
                { kind: "DIGITAL" as const, label: "Digital / UPI", icon: QrCode },
                { kind: "CREDIT" as const, label: "Credit", icon: CreditCard },
              ].map((opt) => {
                const Icon = opt.icon;
                const active = settlement === opt.kind;
                return (
                  <button
                    key={opt.kind}
                    type="button"
                    disabled={submitting}
                    aria-pressed={active}
                    onClick={() => void handleMethodChange(opt.kind)}
                    className={`flex min-h-11 items-center justify-center gap-2 rounded-control border px-3 text-sm font-semibold transition-colors ${active
                      ? "border-foreground bg-primary text-primary-foreground"
                      : "border-border bg-surface text-foreground hover:bg-surface-muted"
                      }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Customer selection (required for Credit, optional otherwise) */}
          <div className="space-y-2 rounded-card border border-border bg-background p-3.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="checkout-customer" className="text-xs font-semibold text-foreground">
                Customer {settlement === "CREDIT" ? "(required for credit)" : "(optional)"}
              </label>
              <button
                type="button"
                onClick={() => setAddingCustomer((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium text-foreground underline underline-offset-4"
              >
                <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{addingCustomer ? "Cancel" : "New customer"}</span>
              </button>
            </div>

            {addingCustomer ? (
              <form onSubmit={handleCreateCustomer} className="space-y-2 pt-1">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={newCustomerName}
                    onChange={(e) => setNewCustomerName(e.target.value)}
                    placeholder="Customer name"
                    className="min-h-10 rounded-control border border-control-border bg-surface px-3 text-sm text-foreground"
                  />
                  <input
                    type="text"
                    value={newCustomerPhone}
                    onChange={(e) => setNewCustomerPhone(e.target.value)}
                    placeholder="Phone (optional)"
                    className="min-h-10 rounded-control border border-control-border bg-surface px-3 text-sm text-foreground"
                  />
                </div>
                {customerError && <p className="text-xs text-danger">{customerError}</p>}
                <button
                  type="submit"
                  className="min-h-10 rounded-control bg-foreground px-3.5 text-xs font-semibold text-surface"
                >
                  Save customer
                </button>
              </form>
            ) : (
              <select
                id="checkout-customer"
                value={customerId}
                disabled={submitting}
                onChange={(e) => void handleCustomerChange(e.target.value)}
                className="min-h-11 w-full rounded-control border border-control-border bg-surface px-3 text-sm text-foreground"
              >
                {settlement === "CREDIT" ? (
                  <option value="">
                    {customers.length === 0 ? "No customer available — add one" : "Select a customer…"}
                  </option>
                ) : (
                  <option value="">Walk-in customer</option>
                )}
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.phone ? ` (${c.phone})` : ""}
                  </option>
                ))}
              </select>
            )}

            {/* Ambiguous spoken customer candidate picker */}
            {customerCandidates.length > 0 && (
              <div className="space-y-1.5 rounded-control border border-[#D97706]/45 bg-warning-bg p-2.5">
                <p className="text-xs font-semibold text-warning">
                  Choose matching customer (or say option number):
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {customerCandidates.map((cand, idx) => (
                    <button
                      key={cand.id}
                      type="button"
                      onClick={() => void selectCandidateAndQuote(cand)}
                      className="min-h-8 rounded-control border border-control-border bg-surface px-2.5 text-xs font-medium text-foreground hover:bg-primary/20"
                    >
                      {idx + 1}. {cand.name}
                      {cand.phone ? ` (${cand.phone})` : ""}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Unknown spoken customer creation confirmation */}
            {pendingNewCustomerName && (
              <div className="space-y-2 rounded-control border border-info/35 bg-info-bg p-2.5 text-xs">
                <p className="font-medium text-foreground">
                  No existing customer named <strong>{pendingNewCustomerName}</strong> was found. Create a new customer record?
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void createPendingCustomerNow(pendingNewCustomerName)}
                    className="min-h-8 rounded-control bg-foreground px-3 font-semibold text-surface"
                  >
                    Create customer &ldquo;{pendingNewCustomerName}&rdquo;
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingNewCustomerName(null);
                      setCheckoutFeedback("Cancelled creating new customer.");
                    }}
                    className="min-h-8 rounded-control border border-control-border bg-surface px-3 font-medium text-foreground"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {quote?.customerName && quote.outstandingMinor !== null && (
              <p className="tabular-nums text-xs text-muted-foreground">
                Existing account credit for {quote.customerName}:{" "}
                <span className="font-semibold text-foreground">
                  {formatMinorCurrency(
                    quote.outstandingMinor,
                    quote.currencyCode,
                    quote.currencyScale,
                    locale,
                  )}
                </span>
              </p>
            )}
          </div>

          {/* Scrollable Quote items with pinned Sale total */}
          <div className="rounded-card border border-border bg-surface">
            <div className="flex items-center justify-between border-b border-border px-4 py-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Authoritative quote {quote ? `(${quote.items.length})` : ""}
              </span>
              <button
                type="button"
                disabled={quoteLoading || submitting}
                onClick={() => void loadQuote(settlement, customerId)}
                className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${quoteLoading ? "animate-spin" : ""}`} aria-hidden="true" />
                <span>Refresh</span>
              </button>
            </div>

            {quoteLoading ? (
              <div className="flex items-center justify-center gap-2 p-5 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Calculating authoritative quote…</span>
              </div>
            ) : quote ? (
              <div>
                <div className="max-h-40 divide-y divide-border overflow-y-auto">
                  {quote.items.map((item) => (
                    <div key={item.lineId} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-foreground">{item.label}</p>
                        <p className="tabular-nums text-xs text-muted-foreground">
                          {formatBasisQuantity(item.qtyBase, item.dimension, item.displayUnit)} ×{" "}
                          {formatRateBasis(
                            item.rateMinor,
                            item.priceBasisQty,
                            item.dimension,
                            item.displayUnit,
                            quote.currencyCode,
                            quote.currencyScale,
                            locale,
                          )}
                        </p>
                      </div>
                      <span className="tabular-nums shrink-0 font-semibold text-foreground">
                        {formatMinorCurrency(
                          item.lineTotalMinor,
                          quote.currencyCode,
                          quote.currencyScale,
                          locale,
                        )}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between border-t border-border bg-surface-muted px-4 py-2.5">
                  <span className="text-sm font-semibold text-foreground">Sale total</span>
                  <span className="tabular-nums text-xl font-bold text-foreground">
                    {formatMinorCurrency(quote.totalMinor, quote.currencyCode, quote.currencyScale, locale)}
                  </span>
                </div>
              </div>
            ) : (
              <p className="p-4 text-sm text-muted-foreground">
                {settlement === "CREDIT" && !customerId
                  ? "Select a customer to calculate the credit quote."
                  : "Quote unavailable."}
              </p>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-control border border-danger/40 bg-danger-bg px-3.5 py-2.5 text-xs font-medium text-danger"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Always-visible confirmation bar (no scrolling needed for large carts) */}
        <div className="shrink-0 space-y-3 border-t border-border bg-surface px-5 py-3.5">
          {settlement !== "CREDIT" ? (
            <div className="space-y-1.5 rounded-card border border-border bg-background px-3.5 py-2.5">
              {settlement === "DIGITAL" && (
                <p className="text-[11px] text-muted-foreground">
                  Digital / UPI records operator-confirmed receipt only. Verbl does not verify bank settlement or gateway webhooks.
                </p>
              )}
              <label className="flex min-h-9 cursor-pointer items-center gap-3 text-sm font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={effectiveFundsReceived}
                  disabled={submitting || !quote}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setFundsReceived(checked);
                    if (checked && quote && activeQuoteKey) {
                      setConfirmedForQuoteKey(activeQuoteKey);
                      confirmTargetRef.current = buildTarget(quote);
                      onCheckoutStageChange?.("CHECKOUT_CONFIRMATION");
                    } else {
                      setConfirmedForQuoteKey(null);
                      clearVoiceConfirmation();
                    }
                  }}
                  className="h-5 w-5 rounded border-control-border accent-foreground"
                />
                <span>
                  I confirm {settlement === "CASH" ? "cash" : "digital"} payment of{" "}
                  {quote
                    ? formatMinorCurrency(quote.totalMinor, quote.currencyCode, quote.currencyScale, locale)
                    : "this amount"}{" "}
                  was received.
                </span>
              </label>
            </div>
          ) : (
            <div className="flex items-start gap-2 rounded-card border border-info/30 bg-info-bg px-3.5 py-2.5 text-xs text-info">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Credit checkout records an unpaid ledger balance for the selected customer and does not record a cash receipt.
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="min-h-11 rounded-control border border-control-border bg-surface px-4 text-sm font-medium text-foreground hover:bg-surface-muted disabled:opacity-50"
            >
              Back to cart
            </button>

            <button
              type="button"
              disabled={!canConfirm}
              onClick={() => void handleConfirm()}
              className="inline-flex min-h-12 items-center gap-2 rounded-control bg-primary px-6 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              <span>
                Confirm sale
                {quote
                  ? ` · ${formatMinorCurrency(quote.totalMinor, quote.currencyCode, quote.currencyScale, locale)}`
                  : ""}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
