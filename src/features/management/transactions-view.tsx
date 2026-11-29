"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Eye, Printer, RefreshCw, Search, X } from "lucide-react";
import type { Invoice } from "@/application/checkout";
import type { TransactionsPage } from "@/application/management";
import {
  formatBasisQuantity,
  formatMinorCurrency,
  formatRateBasis,
} from "@/features/counter/format";
import { managementApi } from "./management-api";
import { ManagementPageFrame, useStoreShellContext } from "./page-frame";
import { ErrorBanner, SettlementBadge } from "./ui-bits";

const PAGE_SIZE = 25;

function TransactionsInner() {
  const shell = useStoreShellContext();
  const searchParams = useSearchParams();
  const initialInvoiceId = searchParams.get("invoiceId");

  const [data, setData] = useState<TransactionsPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [settlementKind, setSettlementKind] = useState<"ALL" | "CASH" | "DIGITAL" | "CREDIT">("ALL");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [offset, setOffset] = useState(0);

  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!shell.activeStoreId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await managementApi.transactions(shell.activeStoreId, {
        search: search.trim() || undefined,
        settlementKind,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        limit: PAGE_SIZE,
        offset,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load transactions.");
    } finally {
      setLoading(false);
    }
  }, [shell.activeStoreId, search, settlementKind, fromDate, toDate, offset]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  const openInvoice = useCallback(
    async (invoiceId: string) => {
      if (!shell.activeStoreId) return;
      setDetailLoading(true);
      setDetailError(null);
      setSelectedInvoice(null);
      try {
        const inv = await managementApi.invoice(shell.activeStoreId, invoiceId);
        setSelectedInvoice(inv);
      } catch (err) {
        setDetailError(err instanceof Error ? err.message : "Unable to load invoice details.");
      } finally {
        setDetailLoading(false);
      }
    },
    [shell.activeStoreId],
  );

  useEffect(() => {
    if (!initialInvoiceId || !shell.activeStoreId) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void openInvoice(initialInvoiceId);
    });
    return () => {
      active = false;
    };
  }, [initialInvoiceId, shell.activeStoreId, openInvoice]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      setOffset(0);
      setSelectedInvoice(null);
      setDetailError(null);
    });
    return () => {
      active = false;
    };
  }, [shell.activeStoreId]);

  const locale = shell.activeStore?.locale ?? "en-IN";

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

  const hasDetailDrawer = Boolean(selectedInvoice) || detailLoading || Boolean(detailError);

  return (
    <ManagementPageFrame
      title="Transactions"
      subtitle={
        data
          ? `${data.totalCount} committed invoice${data.totalCount === 1 ? "" : "s"}`
          : "Immutable committed invoices and historical snapshots"
      }
      headerActions={headerActions}
      shell={shell}
    >
      <div className={hasDetailDrawer ? "no-print space-y-5" : "space-y-5"}>
        {error && <ErrorBanner title="Unable to load transactions" message={error} onRetry={load} />}

        <section className="rounded-card border border-border bg-surface p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search invoice number or customer"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setOffset(0);
                }}
                placeholder="Invoice # or customer…"
                className="min-h-10 w-full rounded-control border border-control-border bg-surface pl-9 pr-3 text-sm"
              />
            </div>

            <select
              aria-label="Filter by settlement method"
              value={settlementKind}
              onChange={(e) => {
                setSettlementKind(e.target.value as "ALL" | "CASH" | "DIGITAL" | "CREDIT");
                setOffset(0);
              }}
              className="min-h-10 rounded-control border border-control-border bg-surface px-3 text-sm"
            >
              <option value="ALL">All settlement methods</option>
              <option value="CASH">Cash</option>
              <option value="DIGITAL">Digital / UPI</option>
              <option value="CREDIT">Credit</option>
            </select>

            <div>
              <label htmlFor="tx-from" className="sr-only">
                From date
              </label>
              <input
                id="tx-from"
                type="date"
                aria-label="From date"
                value={fromDate}
                onChange={(e) => {
                  setFromDate(e.target.value);
                  setOffset(0);
                }}
                className="min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
              />
            </div>

            <div>
              <label htmlFor="tx-to" className="sr-only">
                To date
              </label>
              <input
                id="tx-to"
                type="date"
                aria-label="To date"
                value={toDate}
                onChange={(e) => {
                  setToDate(e.target.value);
                  setOffset(0);
                }}
                className="min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
              />
            </div>
          </div>
        </section>

        {loading && !data ? (
          <div className="h-56 animate-pulse rounded-card border border-border bg-surface" />
        ) : data && data.invoices.length === 0 ? (
          <div className="rounded-card border border-dashed border-border bg-surface p-8 text-center">
            <p className="text-sm font-medium text-foreground">No matching invoices</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Committed sales from Live Counter appear here immediately.
            </p>
          </div>
        ) : (
          data && (
            <section className="min-w-0 overflow-hidden rounded-card border border-border bg-surface">
              <div className="hidden overflow-x-auto xl:block">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-border bg-surface-muted/70 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      <th scope="col" className="px-4 py-3">Invoice #</th>
                      <th scope="col" className="px-3 py-3">Customer</th>
                      <th scope="col" className="px-3 py-3">Date &amp; time</th>
                      <th scope="col" className="px-3 py-3 text-right">Lines</th>
                      <th scope="col" className="px-3 py-3">Settlement</th>
                      <th scope="col" className="px-3 py-3">Status</th>
                      <th scope="col" className="px-3 py-3 text-right">Total</th>
                      <th scope="col" className="px-4 py-3 text-right">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {data.invoices.map((inv) => (
                      <tr key={inv.id} className="hover:bg-surface-muted/40">
                        <td className="px-4 py-3 font-mono text-sm font-semibold text-foreground">
                          {inv.invoiceNumber}
                        </td>
                        <td className="px-3 py-3 text-foreground">
                          {inv.customerName ?? "Walk-in customer"}
                        </td>
                        <td className="px-3 py-3 text-xs text-muted-foreground">
                          {new Intl.DateTimeFormat(locale, {
                            dateStyle: "medium",
                            timeStyle: "short",
                          }).format(new Date(inv.issuedAt))}
                        </td>
                        <td className="tabular-nums px-3 py-3 text-right text-foreground">
                          {inv.lineCount}
                        </td>
                        <td className="px-3 py-3">
                          <SettlementBadge kind={inv.settlementKind} />
                        </td>
                        <td className="px-3 py-3">
                          <span className="rounded bg-success-bg px-2 py-0.5 text-[11px] font-semibold text-success">
                            Committed
                          </span>
                        </td>
                        <td className="tabular-nums px-3 py-3 text-right font-semibold text-foreground">
                          {formatMinorCurrency(
                            inv.totalMinor,
                            inv.currencyCode,
                            inv.currencyScale,
                            locale,
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => void openInvoice(inv.id)}
                            className="inline-flex min-h-8 items-center gap-1 rounded-control border border-border bg-surface px-2.5 text-xs font-medium text-foreground hover:bg-surface-muted"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Inspect</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <ul className="divide-y divide-border xl:hidden">
                {data.invoices.map((inv) => (
                  <li key={inv.id} className="space-y-2 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-sm font-semibold text-foreground">
                            {inv.invoiceNumber}
                          </span>
                          <SettlementBadge kind={inv.settlementKind} />
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {inv.customerName ?? "Walk-in customer"} · {inv.lineCount} items
                        </p>
                      </div>
                      <span className="tabular-nums text-sm font-semibold text-foreground">
                        {formatMinorCurrency(
                          inv.totalMinor,
                          inv.currencyCode,
                          inv.currencyScale,
                          locale,
                        )}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>
                        {new Intl.DateTimeFormat(locale, {
                          dateStyle: "short",
                          timeStyle: "short",
                        }).format(new Date(inv.issuedAt))}
                      </span>
                      <button
                        type="button"
                        onClick={() => void openInvoice(inv.id)}
                        className="min-h-8 rounded-control border border-border px-3 text-xs font-medium text-foreground"
                      >
                        View invoice
                      </button>
                    </div>
                  </li>
                ))}
              </ul>

              {data.totalCount > PAGE_SIZE && (
                <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs">
                  <span className="text-muted-foreground">
                    Showing {offset + 1}–{Math.min(data.totalCount, offset + data.invoices.length)} of{" "}
                    {data.totalCount}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={offset === 0}
                      onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
                      className="min-h-8 rounded-control border border-border px-3 disabled:opacity-45"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={offset + data.invoices.length >= data.totalCount}
                      onClick={() => setOffset((o) => o + PAGE_SIZE)}
                      className="min-h-8 rounded-control border border-border px-3 disabled:opacity-45"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </section>
          )
        )}
      </div>

      {/* Invoice details drawer + clean isolated print view */}
      {hasDetailDrawer && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-foreground/45 print:static print:block print:bg-white print:p-0"
          role="dialog"
          aria-modal="true"
          aria-label="Invoice details"
        >
          <div className="print-only-sheet flex h-full w-full max-w-xl flex-col border-l border-border bg-surface shadow-2xl print:h-auto print:max-w-none">
            <div className="no-print flex items-start justify-between gap-3 border-b border-border px-5 py-4">
              <div>
                <h3 className="text-base font-semibold text-foreground">
                  {selectedInvoice ? `Invoice ${selectedInvoice.invoiceNumber}` : "Invoice details"}
                </h3>
                <p className="text-xs text-muted-foreground">
                  Immutable historical snapshot · Printed without navigation chrome
                </p>
              </div>
              <div className="flex items-center gap-2">
                {selectedInvoice && (
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-control border border-control-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-muted"
                  >
                    <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Print receipt</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedInvoice(null);
                    setDetailError(null);
                  }}
                  aria-label="Close details drawer"
                  className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-control text-muted-foreground hover:bg-surface-muted hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5 text-sm print:overflow-visible">
              {detailError && <ErrorBanner title="Could not load invoice" message={detailError} />}
              {detailLoading && !selectedInvoice ? (
                <div className="h-48 animate-pulse rounded-card bg-surface-muted" />
              ) : (
                selectedInvoice && (
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
                      <div>
                        <p className="text-lg font-bold text-foreground">
                          {selectedInvoice.storeName}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          verbl. · Demo / Non-Tax Invoice
                        </p>
                        {selectedInvoice.customerName && (
                          <p className="mt-2 text-xs font-medium text-foreground">
                            Customer: {selectedInvoice.customerName}
                          </p>
                        )}
                      </div>
                      <div className="text-right">
                        <p className="font-mono text-sm font-semibold text-foreground">
                          {selectedInvoice.invoiceNumber}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {new Intl.DateTimeFormat(locale, {
                            dateStyle: "medium",
                            timeStyle: "short",
                          }).format(new Date(selectedInvoice.issuedAt))}
                        </p>
                      </div>
                    </div>

                    <table className="w-full border-collapse text-left text-sm">
                      <thead>
                        <tr className="border-b border-border text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          <th scope="col" className="pb-2">Item (Snapshot)</th>
                          <th scope="col" className="pb-2 text-right">Qty</th>
                          <th scope="col" className="pb-2 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {selectedInvoice.items.map((item) => (
                          <tr key={item.id}>
                            <td className="py-2.5 pr-2">
                              <p className="font-medium text-foreground">{item.label}</p>
                              <p className="text-xs text-muted-foreground">
                                {item.productName} · <span className="font-mono">{item.sku}</span>
                              </p>
                              <p className="tabular-nums text-xs text-muted-foreground">
                                {formatRateBasis(
                                  item.rateMinor,
                                  item.priceBasisQty,
                                  item.dimension,
                                  item.displayUnit,
                                  selectedInvoice.currencyCode,
                                  selectedInvoice.currencyScale,
                                  locale,
                                )}
                              </p>
                            </td>
                            <td className="tabular-nums py-2.5 text-right text-xs text-foreground">
                              {formatBasisQuantity(item.qtyBase, item.dimension, item.displayUnit)}
                            </td>
                            <td className="tabular-nums py-2.5 pl-2 text-right font-semibold text-foreground">
                              {formatMinorCurrency(
                                item.lineTotalMinor,
                                selectedInvoice.currencyCode,
                                selectedInvoice.currencyScale,
                                locale,
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    <div className="space-y-1.5 border-t border-border pt-3">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-foreground">Grand total</span>
                        <span className="tabular-nums text-2xl font-bold text-foreground">
                          {formatMinorCurrency(
                            selectedInvoice.totalMinor,
                            selectedInvoice.currencyCode,
                            selectedInvoice.currencyScale,
                            locale,
                          )}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Settlement:{" "}
                        {selectedInvoice.settlementKind === "CREDIT"
                          ? "Customer credit · Ledger entry recorded"
                          : selectedInvoice.settlementKind === "DIGITAL"
                            ? "Digital / UPI · Operator confirmed"
                            : "Cash · Confirmed"}
                      </p>
                    </div>
                  </div>
                )
              )}
            </div>
          </div>
        </div>
      )}
    </ManagementPageFrame>
  );
}

export function TransactionsView() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-muted-foreground">Loading transactions…</div>}>
      <TransactionsInner />
    </Suspense>
  );
}
