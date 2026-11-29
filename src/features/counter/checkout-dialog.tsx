"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, Banknote, CheckCircle2, CreditCard, Loader2, QrCode, RefreshCw, UserPlus, X } from "lucide-react";
import type { Invoice, Review } from "@/application/checkout";
import { ApiClientError, counterApi, type CustomerRecord } from "./api-client";
import { formatBasisQuantity, formatMinorCurrency, formatRateBasis } from "./format";

interface CheckoutDialogProps {
  open: boolean;
  storeId: string;
  cartId: string;
  cartVersion: number;
  locale: string;
  customers: CustomerRecord[];
  onClose: () => void;
  onRefreshCart: () => Promise<void>;
  onRefreshCustomers: () => Promise<void>;
  onInvoiceCommitted: (invoice: Invoice) => Promise<void>;
}

type Settlement = "CASH" | "DIGITAL" | "CREDIT";

export function CheckoutDialog({
  open,
  storeId,
  cartId,
  cartVersion,
  locale,
  customers,
  onClose,
  onRefreshCart,
  onRefreshCustomers,
  onInvoiceCommitted,
}: CheckoutDialogProps) {
  const [settlement, setSettlement] = useState<Settlement>("CASH");
  const [customerId, setCustomerId] = useState<string>("");
  const [fundsReceived, setFundsReceived] = useState(false);
  const [quote, setQuote] = useState<Review | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestKey, setRequestKey] = useState<string>("");

  const [addingCustomer, setAddingCustomer] = useState(false);
  const [newCustomerName, setNewCustomerName] = useState("");
  const [newCustomerPhone, setNewCustomerPhone] = useState("");
  const [customerError, setCustomerError] = useState<string | null>(null);

  const fetchQuote = useCallback(
    async (
      method: Settlement,
      selectedCustomerId: string,
      versionOverride?: number,
    ) => {
      if (!storeId || !cartId) return;
      setError(null);
      setFundsReceived(false);
      try {
        const result = await counterApi.quote(storeId, cartId, {
          expectedVersion: versionOverride ?? cartVersion,
          settlementKind: method,
          customerId: selectedCustomerId ? selectedCustomerId : null,
        });
        setQuote(result);
        setRequestKey(crypto.randomUUID());
      } catch (err) {
        setQuote(null);
        if (err instanceof ApiClientError && err.status === 409) {
          await onRefreshCart();
        }
        setError(err instanceof Error ? err.message : "Unable to load checkout quote.");
      } finally {
        setQuoteLoading(false);
      }
    },
    [cartId, cartVersion, onRefreshCart, storeId],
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
    counterApi
      .quote(storeId, cartId, {
        expectedVersion: cartVersion,
        settlementKind: "CASH",
        customerId: null,
      })
      .then((result) => {
        if (cancelled) return;
        setQuote(result);
        setRequestKey(crypto.randomUUID());
      })
      .catch(async (err: unknown) => {
        if (cancelled) return;
        setQuote(null);
        if (err instanceof ApiClientError && err.status === 409) {
          await onRefreshCart();
        }
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Unable to load checkout quote.");
        }
      })
      .finally(() => {
        if (!cancelled) setQuoteLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, storeId, cartId, cartVersion, onRefreshCart]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, open, submitting]);

  if (!open) return null;

  const handleMethodChange = (next: Settlement) => {
    setSettlement(next);
    const nextCustomer = next === "CREDIT" ? customerId || customers[0]?.id || "" : customerId;
    if (next === "CREDIT" && !customerId && customers[0]) {
      setCustomerId(customers[0].id);
    }
    void loadQuote(next, nextCustomer);
  };

  const handleCustomerChange = (nextId: string) => {
    setCustomerId(nextId);
    void loadQuote(settlement, nextId);
  };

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
        phone: newCustomerPhone.trim() || null,
      });
      await onRefreshCustomers();
      setCustomerId(created.id);
      setNewCustomerName("");
      setNewCustomerPhone("");
      setAddingCustomer(false);
      void loadQuote(settlement, created.id);
    } catch (err) {
      setCustomerError(err instanceof Error ? err.message : "Could not create customer.");
    }
  };

  const handleConfirm = async () => {
    if (!quote || submitting) return;
    const activeKey = requestKey || crypto.randomUUID();
    if (!requestKey) setRequestKey(activeKey);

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
      await onInvoiceCommitted(invoice);
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.status === 409) {
          await onRefreshCart();
          setError(`${err.message} Refreshing quote for review.`);
          const latest = await counterApi.cart(storeId, cartId).catch(() => null);
          if (latest && latest.status === "OPEN") {
            await loadQuote(settlement, customerId, latest.version);
          }
        } else {
          setError(err.message);
        }
      } else {
        // Network error: preserve the same requestKey so retrying recovers the original sale.
        setError(
          "Network error during confirmation. Retry with the button below to recover the original sale without double-billing.",
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const needsAcknowledgement = settlement !== "CREDIT";
  const canConfirm =
    Boolean(quote) &&
    !quoteLoading &&
    !submitting &&
    (settlement !== "CREDIT" || Boolean(quote?.customerId)) &&
    (!needsAcknowledgement || fundsReceived);

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-foreground/55 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkout-review-title"
    >
      <div className="flex max-h-[92svh] w-full max-w-2xl flex-col overflow-hidden rounded-panel border border-border bg-surface shadow-2xl">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div>
            <h3 id="checkout-review-title" className="text-lg font-semibold text-foreground">
              Review bill & confirm sale
            </h3>
            <p className="text-xs text-muted-foreground">
              Demo / Non-Tax Invoice · Microphone stopped during confirmation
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

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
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
                    onClick={() => handleMethodChange(opt.kind)}
                    className={`flex min-h-12 items-center justify-center gap-2 rounded-control border px-3 text-sm font-semibold transition-colors ${
                      active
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
                onChange={(e) => handleCustomerChange(e.target.value)}
                className="min-h-11 w-full rounded-control border border-control-border bg-surface px-3 text-sm text-foreground"
              >
                {settlement !== "CREDIT" && <option value="">Walk-in customer</option>}
                {settlement === "CREDIT" && customers.length === 0 && (
                  <option value="">No customer available — add one</option>
                )}
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.phone ? ` (${c.phone})` : ""}
                  </option>
                ))}
              </select>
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

          {/* Quote items */}
          <div className="rounded-card border border-border bg-surface">
            <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Authoritative quote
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
              <div className="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Calculating authoritative quote…</span>
              </div>
            ) : quote ? (
              <div className="divide-y divide-border">
                {quote.items.map((item) => (
                  <div key={item.lineId} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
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

                <div className="flex items-center justify-between bg-surface-muted px-4 py-3">
                  <span className="text-sm font-semibold text-foreground">Sale total</span>
                  <span className="tabular-nums text-xl font-bold text-foreground">
                    {formatMinorCurrency(quote.totalMinor, quote.currencyCode, quote.currencyScale, locale)}
                  </span>
                </div>
              </div>
            ) : (
              <p className="p-4 text-sm text-muted-foreground">Quote unavailable.</p>
            )}
          </div>

          {/* Explicit operator payment acknowledgement */}
          {settlement !== "CREDIT" ? (
            <div className="space-y-2 rounded-card border border-border bg-background p-3.5">
              {settlement === "DIGITAL" && (
                <p className="text-xs text-muted-foreground">
                  Digital / UPI records operator-confirmed receipt only. Verbl does not verify bank settlement or gateway webhooks.
                </p>
              )}
              <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={fundsReceived}
                  disabled={submitting || !quote}
                  onChange={(e) => setFundsReceived(e.target.checked)}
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
            <div className="flex items-start gap-2 rounded-card border border-info/30 bg-info-bg p-3.5 text-xs text-info">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Credit checkout records an unpaid ledger balance for the selected customer and does not record a cash receipt.
              </span>
            </div>
          )}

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

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface px-5 py-4">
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
  );
}
