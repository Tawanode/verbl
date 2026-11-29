"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowRight, RefreshCw } from "lucide-react";
import type { OverviewPeriod, OverviewSnapshot } from "@/application/management";
import { formatBasisQuantity, formatMinorCurrency } from "@/features/counter/format";
import { managementApi } from "./management-api";
import { ManagementPageFrame, useStoreShellContext } from "./page-frame";
import { ErrorBanner, SettlementBadge, StatCard } from "./ui-bits";

const PERIODS: { id: OverviewPeriod; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
];

export function OverviewView() {
  const shell = useStoreShellContext();
  const [period, setPeriod] = useState<OverviewPeriod>("today");
  const [data, setData] = useState<OverviewSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!shell.activeStoreId) return;
    setLoading(true);
    setError(null);
    try {
      const snapshot = await managementApi.overview(shell.activeStoreId, period);
      setData(snapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load business overview.");
    } finally {
      setLoading(false);
    }
  }, [shell.activeStoreId, period]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  const locale = data?.store.locale ?? shell.activeStore?.locale ?? "en-IN";
  const currency = data?.store.currencyCode ?? shell.activeStore?.currency_code ?? "INR";
  const scale = data?.store.currencyScale ?? shell.activeStore?.currency_scale ?? 2;

  const maxBar = Math.max(
    1,
    ...(data?.dailySeries.map((d) => Math.max(d.grossSalesMinor, d.repaymentsMinor)) ?? [1]),
  );

  const headerActions = (
    <div className="flex flex-wrap items-center gap-2">
      <div
        role="group"
        aria-label="Overview period"
        className="inline-flex rounded-control border border-border bg-surface-muted p-0.5"
      >
        {PERIODS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setPeriod(p.id)}
            aria-pressed={period === p.id}
            className={`min-h-9 rounded-[6px] px-3 text-xs font-medium transition-colors ${
              period === p.id
                ? "bg-primary font-semibold text-primary-foreground shadow-2xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => void load()}
        disabled={loading}
        aria-label="Refresh overview"
        className="inline-flex min-h-9 items-center gap-1.5 rounded-control border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-muted disabled:opacity-50"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
        <span className="hidden sm:inline">Refresh</span>
      </button>
    </div>
  );

  return (
    <ManagementPageFrame
      title="Overview"
      subtitle={
        data
          ? `${data.dateRange.startDate} to ${data.dateRange.endDate} · ${data.store.timezone}`
          : "Real-time summary from committed invoices and ledgers"
      }
      headerActions={headerActions}
      shell={shell}
    >
      {error && <ErrorBanner title="Unable to load overview" message={error} onRetry={load} />}

      {loading && !data ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-card border border-border bg-surface" />
          ))}
        </div>
      ) : (
        data && (
          <>
            <section aria-label="Key business metrics" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard
                label={`Sales revenue (${PERIODS.find((p) => p.id === period)?.label})`}
                value={formatMinorCurrency(data.metrics.grossSalesMinor, currency, scale, locale)}
                hint={`Excludes ${formatMinorCurrency(data.metrics.repaymentsMinor, currency, scale, locale)} customer repayments`}
                tone="lime"
              />
              <StatCard
                label="Completed transactions"
                value={String(data.metrics.invoiceCount)}
                hint={`Credit sales: ${formatMinorCurrency(data.metrics.creditSalesMinor, currency, scale, locale)}`}
              />
              <StatCard
                label="Average transaction"
                value={formatMinorCurrency(data.metrics.averageOrderMinor, currency, scale, locale)}
                hint={
                  data.metrics.invoiceCount > 0
                    ? `Across ${data.metrics.invoiceCount} committed invoice${data.metrics.invoiceCount === 1 ? "" : "s"}`
                    : "No committed sales in period"
                }
              />
              <StatCard
                label="Outstanding customer credit"
                value={formatMinorCurrency(data.metrics.outstandingCreditMinor, currency, scale, locale)}
                hint={`Cash collected: ${formatMinorCurrency(data.metrics.cashReceivedMinor, currency, scale, locale)} · Digital: ${formatMinorCurrency(data.metrics.digitalReceivedMinor, currency, scale, locale)}`}
                tone={data.metrics.outstandingCreditMinor > 0 ? "warning" : "default"}
              />
            </section>

            {/* Collections breakdown clarifying revenue vs customer repayments */}
            <section className="rounded-card border border-border bg-surface px-4 py-3 text-xs text-muted-foreground">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong className="font-semibold text-foreground">Collections breakdown:</strong>{" "}
                  Sale receipts ({formatMinorCurrency(data.metrics.salePaymentsCashMinor, currency, scale, locale)} cash +{" "}
                  {formatMinorCurrency(data.metrics.salePaymentsDigitalMinor, currency, scale, locale)} digital) · Credit repayments collected:{" "}
                  <strong className="tabular-nums text-foreground">
                    {formatMinorCurrency(data.metrics.repaymentsMinor, currency, scale, locale)}
                  </strong>
                </span>
                <Link
                  href="/customers"
                  className="inline-flex items-center gap-1 font-semibold text-foreground hover:underline"
                >
                  <span>View customer ledger</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </section>

            {/* Sales performance chart + Best sellers */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
              <section className="rounded-card border border-border bg-surface p-5 lg:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">Sales performance</h3>
                    <p className="text-xs text-muted-foreground">
                      Daily committed invoice totals ({data.store.timezone})
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-xs bg-foreground" />
                      Sales revenue
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-xs bg-primary" />
                      Repayments
                    </span>
                  </div>
                </div>

                {data.metrics.invoiceCount === 0 && data.metrics.repaymentsMinor === 0 ? (
                  <div className="mt-6 flex h-44 items-center justify-center rounded-control border border-dashed border-border bg-surface-muted/50 px-4 text-center">
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-foreground">
                        No completed sales in this period
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Complete a sale from{" "}
                        <Link href="/" className="font-semibold text-foreground underline">
                          Live Counter
                        </Link>{" "}
                        to populate revenue trends.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="mt-5">
                    <div
                      className="flex h-44 items-end gap-1.5 border-b border-border pb-2"
                      aria-label="Sales performance bar chart"
                    >
                      {data.dailySeries.map((day) => {
                        const salesPct = Math.round((day.grossSalesMinor / maxBar) * 100);
                        const repayPct = Math.round((day.repaymentsMinor / maxBar) * 100);
                        return (
                          <div
                            key={day.date}
                            className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
                            title={`${day.date}: Sales ${formatMinorCurrency(day.grossSalesMinor, currency, scale, locale)} (${day.invoiceCount} inv), Repayments ${formatMinorCurrency(day.repaymentsMinor, currency, scale, locale)}`}
                          >
                            <div className="flex h-full w-full items-end justify-center gap-0.5">
                              <div
                                className="w-full max-w-6 rounded-t-xs bg-foreground transition-all"
                                style={{ height: `${day.grossSalesMinor > 0 ? Math.max(6, salesPct) : 0}%` }}
                              />
                              {day.repaymentsMinor > 0 && (
                                <div
                                  className="w-full max-w-3 rounded-t-xs bg-primary transition-all"
                                  style={{ height: `${Math.max(6, repayPct)}%` }}
                                />
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>{data.dailySeries[0]?.label}</span>
                      {data.dailySeries.length > 2 && (
                        <span>{data.dailySeries[Math.floor(data.dailySeries.length / 2)]?.label}</span>
                      )}
                      {data.dailySeries.length > 1 && (
                        <span>{data.dailySeries[data.dailySeries.length - 1]?.label}</span>
                      )}
                    </div>
                  </div>
                )}
              </section>

              <section className="rounded-card border border-border bg-surface p-5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">Best-selling items</h3>
                    <p className="text-xs text-muted-foreground">Ranked by sales revenue</p>
                  </div>
                </div>

                {data.bestSellers.length === 0 ? (
                  <p className="mt-6 text-xs text-muted-foreground">
                    No item sales recorded in the selected window yet.
                  </p>
                ) : (
                  <ul className="mt-4 divide-y divide-border">
                    {data.bestSellers.map((item) => (
                      <li key={`${item.variantId}-${item.sku}`} className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-foreground">{item.label}</p>
                          <p className="tabular-nums text-xs text-muted-foreground">
                            {formatBasisQuantity(item.totalQtyBase, item.dimension, item.displayUnit)} sold · {item.sku}
                          </p>
                        </div>
                        <span className="tabular-nums shrink-0 text-sm font-semibold text-foreground">
                          {formatMinorCurrency(item.totalRevenueMinor, currency, scale, locale)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            {/* Low-stock alerts + Recent transactions */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <section className="rounded-card border border-border bg-surface p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">Low-stock &amp; out-of-stock</h3>
                    <p className="text-xs text-muted-foreground">{data.lowStockRuleNote}</p>
                  </div>
                  <Link
                    href="/inventory"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-foreground hover:underline"
                  >
                    <span>Manage inventory</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>

                {data.lowStockItems.length === 0 ? (
                  <p className="mt-5 text-xs text-muted-foreground">
                    All active variants are above low-stock thresholds.
                  </p>
                ) : (
                  <ul className="mt-4 divide-y divide-border">
                    {data.lowStockItems.map((item) => (
                      <li key={item.variantId} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="truncate text-sm font-medium text-foreground">{item.label}</p>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                item.stockStatus === "OUT"
                                  ? "bg-danger-bg text-danger"
                                  : "bg-warning-bg text-warning"
                              }`}
                            >
                              {item.stockStatus === "OUT" ? "Out" : "Low"}
                            </span>
                          </div>
                          <p className="text-[11px] text-muted-foreground">
                            {item.thresholdSource === "configured"
                              ? `Threshold: ${formatBasisQuantity(item.thresholdUsed, item.dimension, item.displayUnit)} (merchant)`
                              : `Demo threshold: ${formatBasisQuantity(item.thresholdUsed, item.dimension, item.displayUnit)}`}
                          </p>
                        </div>
                        <span className="tabular-nums shrink-0 text-sm font-semibold text-foreground">
                          {formatBasisQuantity(item.stockQty, item.dimension, item.displayUnit)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="rounded-card border border-border bg-surface p-5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">Recent transactions</h3>
                    <p className="text-xs text-muted-foreground">Latest committed invoices</p>
                  </div>
                  <Link
                    href="/transactions"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-foreground hover:underline"
                  >
                    <span>View all</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>

                {data.recentInvoices.length === 0 ? (
                  <p className="mt-5 text-xs text-muted-foreground">
                    No committed invoices for this store yet.
                  </p>
                ) : (
                  <ul className="mt-4 divide-y divide-border">
                    {data.recentInvoices.map((inv) => (
                      <li key={inv.id} className="py-2.5 first:pt-0 last:pb-0">
                        <Link
                          href={`/transactions?invoiceId=${encodeURIComponent(inv.id)}`}
                          className="flex items-center justify-between gap-3 rounded-control px-1 py-0.5 hover:bg-surface-muted"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-sm font-semibold text-foreground">
                                {inv.invoiceNumber}
                              </span>
                              <SettlementBadge kind={inv.settlementKind} />
                            </div>
                            <p className="truncate text-xs text-muted-foreground">
                              {inv.customerName ?? "Walk-in customer"} ·{" "}
                              {new Intl.DateTimeFormat(locale, {
                                dateStyle: "short",
                                timeStyle: "short",
                              }).format(new Date(inv.issuedAt))}
                            </p>
                          </div>
                          <span className="tabular-nums shrink-0 text-sm font-semibold text-foreground">
                            {formatMinorCurrency(inv.totalMinor, inv.currencyCode, inv.currencyScale, locale)}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </>
        )
      )}
    </ManagementPageFrame>
  );
}
