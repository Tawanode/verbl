"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BookOpen, CheckCircle2, Plus, RefreshCw, Search, Wallet } from "lucide-react";
import type { CustomerOverviewRow, CustomersOverview, TransactionRow } from "@/application/management";
import { formatMinorCurrency } from "@/features/counter/format";
import { parseDecimalToMinorUnits } from "@/features/shared/preferences";
import { managementApi, type CustomerLedgerResponse } from "./management-api";
import { ManagementPageFrame, useStoreShellContext } from "./page-frame";
import { DrawerShell, ErrorBanner, ModalShell, SettlementBadge, StatCard } from "./ui-bits";

export function CustomersView() {
  const shell = useStoreShellContext();
  const [data, setData] = useState<CustomersOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [balanceFilter, setBalanceFilter] = useState<"ALL" | "DUE" | "SETTLED">("ALL");

  const [addOpen, setAddOpen] = useState(false);
  const [repayTarget, setRepayTarget] = useState<CustomerOverviewRow | null>(null);
  const [ledgerData, setLedgerData] = useState<CustomerLedgerResponse | null>(null);
  const [customerInvoices, setCustomerInvoices] = useState<TransactionRow[]>([]);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!shell.activeStoreId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await managementApi.customersOverview(shell.activeStoreId);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load customer accounts.");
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

  const locale = shell.activeStore?.locale ?? "en-IN";
  const currency = shell.activeStore?.currency_code ?? "INR";
  const scale = shell.activeStore?.currency_scale ?? 2;

  const filtered = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.customers.filter((c) => {
      if (balanceFilter === "DUE" && c.outstandingMinor <= 0) return false;
      if (balanceFilter === "SETTLED" && c.outstandingMinor > 0) return false;
      if (q) {
        const hitName = c.name.toLowerCase().includes(q);
        const hitPhone = c.phone?.toLowerCase().includes(q) ?? false;
        if (!hitName && !hitPhone) return false;
      }
      return true;
    });
  }, [data, search, balanceFilter]);

  async function openLedgerDrawer(customerId: string) {
    setDrawerLoading(true);
    setDrawerError(null);
    setLedgerData(null);
    setCustomerInvoices([]);
    try {
      const [l, tx] = await Promise.all([
        managementApi.customerLedger(shell.activeStoreId, customerId),
        managementApi.transactions(shell.activeStoreId, { customerId, limit: 20 }),
      ]);
      setLedgerData(l);
      setCustomerInvoices(tx.invoices);
    } catch (err) {
      setDrawerError(err instanceof Error ? err.message : "Unable to load ledger.");
    } finally {
      setDrawerLoading(false);
    }
  }

  async function handleSuccess(msg: string, refreshLedgerId?: string) {
    setBanner(msg);
    await load();
    if (refreshLedgerId && ledgerData?.customer.id === refreshLedgerId) {
      await openLedgerDrawer(refreshLedgerId);
    }
  }

  const headerActions = (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => void load()}
        disabled={loading}
        className="inline-flex min-h-9 items-center gap-1.5 rounded-control border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-muted disabled:opacity-50"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
        <span className="hidden sm:inline">Refresh</span>
      </button>
      <button
        type="button"
        onClick={() => setAddOpen(true)}
        className="inline-flex min-h-9 items-center gap-1.5 rounded-control bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        <span>Add customer</span>
      </button>
    </div>
  );

  return (
    <ManagementPageFrame
      title="Customers & Books"
      subtitle="Credit balances, chronological customer ledgers, and confirmed repayments"
      headerActions={headerActions}
      shell={shell}
    >
      {error && <ErrorBanner title="Unable to load customers" message={error} onRetry={load} />}

      {banner && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-card border border-success/30 bg-success-bg px-4 py-2.5 text-xs font-medium text-success"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{banner}</span>
        </div>
      )}

      {data && (
        <>
          <section className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <StatCard label="Total customers" value={String(data.summary.totalCustomers)} />
            <StatCard
              label="Customers with balance"
              value={String(data.summary.customersWithBalance)}
            />
            <StatCard
              label="Total outstanding credit"
              value={formatMinorCurrency(data.summary.totalOutstandingMinor, currency, scale, locale)}
              tone={data.summary.totalOutstandingMinor > 0 ? "warning" : "default"}
            />
            <StatCard
              label="Recent repayments"
              value={formatMinorCurrency(
                data.summary.recentRepaymentsTotalMinor,
                currency,
                scale,
                locale,
              )}
              hint={`${data.summary.recentRepaymentCount} confirmed entries`}
            />
          </section>

          <section className="rounded-card border border-border bg-surface p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="relative sm:col-span-2">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Search customers by name or phone"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by customer name or phone…"
                  className="min-h-10 w-full rounded-control border border-control-border bg-surface pl-9 pr-3 text-sm"
                />
              </div>
              <select
                aria-label="Filter by balance status"
                value={balanceFilter}
                onChange={(e) => setBalanceFilter(e.target.value as "ALL" | "DUE" | "SETTLED")}
                className="min-h-10 rounded-control border border-control-border bg-surface px-3 text-sm"
              >
                <option value="ALL">All accounts</option>
                <option value="DUE">Outstanding balance (&gt; 0)</option>
                <option value="SETTLED">Settled (0 balance)</option>
              </select>
            </div>
          </section>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <section className="min-w-0 overflow-hidden rounded-card border border-border bg-surface lg:col-span-2">
              {filtered.length === 0 ? (
                <div className="p-8 text-center">
                  <p className="text-sm font-medium text-foreground">No matching customer accounts</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Add a customer or adjust your filter above.
                  </p>
                </div>
              ) : (
                <>
                  <div className="hidden overflow-x-auto md:block">
                    <table className="w-full border-collapse text-left text-sm">
                      <thead>
                        <tr className="border-b border-border bg-surface-muted/70 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          <th scope="col" className="px-4 py-3">Customer</th>
                          <th scope="col" className="px-3 py-3 text-right">Transactions</th>
                          <th scope="col" className="px-3 py-3 text-right">Outstanding</th>
                          <th scope="col" className="px-3 py-3">Status</th>
                          <th scope="col" className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {filtered.map((cust) => (
                          <tr key={cust.id} className="hover:bg-surface-muted/40">
                            <td className="px-4 py-3">
                              <p className="font-medium text-foreground">{cust.name}</p>
                              <p className="text-xs text-muted-foreground">
                                {cust.phone ?? "No phone"}
                                {cust.lastTransactionAt
                                  ? ` · Last sale ${new Intl.DateTimeFormat(locale, {
                                      dateStyle: "short",
                                    }).format(new Date(cust.lastTransactionAt))}`
                                  : ""}
                              </p>
                            </td>
                            <td className="tabular-nums px-3 py-3 text-right text-foreground">
                              {cust.transactionCount}
                            </td>
                            <td className="tabular-nums px-3 py-3 text-right font-semibold text-foreground">
                              {formatMinorCurrency(cust.outstandingMinor, currency, scale, locale)}
                            </td>
                            <td className="px-3 py-3">
                              {cust.outstandingMinor > 0 ? (
                                <span className="rounded bg-warning-bg px-2 py-0.5 text-[11px] font-semibold text-warning">
                                  Balance due
                                </span>
                              ) : (
                                <span className="rounded bg-success-bg px-2 py-0.5 text-[11px] font-semibold text-success">
                                  Settled
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void openLedgerDrawer(cust.id)}
                                  className="inline-flex min-h-8 items-center gap-1 rounded-control border border-border bg-surface px-2.5 text-xs font-medium hover:bg-surface-muted"
                                >
                                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Ledger</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={cust.outstandingMinor <= 0}
                                  onClick={() => setRepayTarget(cust)}
                                  className="inline-flex min-h-8 items-center gap-1 rounded-control bg-primary px-2.5 text-xs font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
                                >
                                  <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Repay</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <ul className="divide-y divide-border md:hidden">
                    {filtered.map((cust) => (
                      <li key={cust.id} className="space-y-2 p-4">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-semibold text-foreground">{cust.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {cust.phone ?? "No phone"} · {cust.transactionCount} bills
                            </p>
                          </div>
                          <span className="tabular-nums text-sm font-semibold text-foreground">
                            {formatMinorCurrency(cust.outstandingMinor, currency, scale, locale)}
                          </span>
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => void openLedgerDrawer(cust.id)}
                            className="min-h-9 rounded-control border border-border px-3 text-xs font-medium"
                          >
                            View ledger
                          </button>
                          <button
                            type="button"
                            disabled={cust.outstandingMinor <= 0}
                            onClick={() => setRepayTarget(cust)}
                            className="min-h-9 rounded-control bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-40"
                          >
                            Record repayment
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>

            <section className="rounded-card border border-border bg-surface p-5">
              <h3 className="text-sm font-semibold text-foreground">Recent repayments</h3>
              <p className="text-xs text-muted-foreground">
                Confirmed customer payments (distinct from sales revenue)
              </p>

              {data.recentRepayments.length === 0 ? (
                <p className="mt-5 text-xs text-muted-foreground">
                  No repayments recorded for this store yet.
                </p>
              ) : (
                <ul className="mt-4 divide-y divide-border">
                  {data.recentRepayments.map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">
                          {r.customerName ?? "Customer"}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {r.method} ·{" "}
                          {r.confirmedAt
                            ? new Intl.DateTimeFormat(locale, {
                                dateStyle: "short",
                                timeStyle: "short",
                              }).format(new Date(r.confirmedAt))
                            : "—"}
                        </p>
                      </div>
                      <span className="tabular-nums shrink-0 text-sm font-semibold text-success">
                        {formatMinorCurrency(r.amountMinor, currency, scale, locale)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}

      {addOpen && (
        <AddCustomerModal
          open={addOpen}
          storeId={shell.activeStoreId}
          onClose={() => setAddOpen(false)}
          onSuccess={(msg) => handleSuccess(msg)}
        />
      )}

      {repayTarget && (
        <RepaymentModal
          key={repayTarget.id}
          customer={repayTarget}
          storeId={shell.activeStoreId}
          currencyCode={currency}
          currencyScale={scale}
          locale={locale}
          onClose={() => setRepayTarget(null)}
          onSuccess={(msg) => handleSuccess(msg, repayTarget.id)}
        />
      )}

      <DrawerShell
        open={Boolean(ledgerData) || drawerLoading || Boolean(drawerError)}
        title={ledgerData ? `${ledgerData.customer.name} · Ledger` : "Customer ledger"}
        subtitle={
          ledgerData
            ? `Outstanding: ${formatMinorCurrency(ledgerData.outstandingMinor, currency, scale, locale)}`
            : undefined
        }
        onClose={() => {
          setLedgerData(null);
          setDrawerError(null);
        }}
      >
        {drawerError && <ErrorBanner title="Unable to load customer ledger" message={drawerError} />}
        {drawerLoading && !ledgerData ? (
          <div className="h-44 animate-pulse rounded-card bg-surface-muted" />
        ) : (
          ledgerData && (
            <div className="space-y-5 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-surface-muted p-4">
                <div>
                  <p className="text-xs text-muted-foreground">Outstanding balance</p>
                  <p className="tabular-nums text-2xl font-bold text-foreground">
                    {formatMinorCurrency(ledgerData.outstandingMinor, currency, scale, locale)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {ledgerData.customer.phone ?? "No phone on file"}
                  </p>
                </div>
                {ledgerData.outstandingMinor > 0 && data && (
                  <button
                    type="button"
                    onClick={() => {
                      const row = data.customers.find((c) => c.id === ledgerData.customer.id);
                      if (row) setRepayTarget(row);
                    }}
                    className="min-h-10 rounded-control bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
                  >
                    Record repayment
                  </button>
                )}
              </div>

              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Chronological ledger ({ledgerData.entries.length})
                </h4>
                {ledgerData.entries.length === 0 ? (
                  <p className="mt-2 text-xs text-muted-foreground">No credit or repayment entries yet.</p>
                ) : (
                  <ul className="mt-2 divide-y divide-border rounded-card border border-border">
                    {ledgerData.entries.map((entry) => {
                      const isDebit = entry.kind === "CREDIT_SALE";
                      return (
                        <li key={entry.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
                          <div>
                            <p className="font-semibold text-foreground">
                              {isDebit ? "Credit sale (Debit)" : "Customer repayment (Credit)"}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {new Intl.DateTimeFormat(locale, {
                                dateStyle: "medium",
                                timeStyle: "short",
                              }).format(new Date(entry.created_at))}
                            </p>
                          </div>
                          <span
                            className={`tabular-nums font-semibold ${
                              isDebit ? "text-warning" : "text-success"
                            }`}
                          >
                            {isDebit ? "+" : "-"}
                            {formatMinorCurrency(entry.amount_minor, currency, scale, locale)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Purchase history ({customerInvoices.length})
                </h4>
                {customerInvoices.length === 0 ? (
                  <p className="mt-2 text-xs text-muted-foreground">No linked invoices found.</p>
                ) : (
                  <ul className="mt-2 divide-y divide-border rounded-card border border-border">
                    {customerInvoices.map((inv) => (
                      <li key={inv.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-foreground">
                              {inv.invoiceNumber}
                            </span>
                            <SettlementBadge kind={inv.settlementKind} />
                          </div>
                          <p className="text-[11px] text-muted-foreground">
                            {new Intl.DateTimeFormat(locale, {
                              dateStyle: "short",
                              timeStyle: "short",
                            }).format(new Date(inv.issuedAt))}
                          </p>
                        </div>
                        <span className="tabular-nums font-semibold text-foreground">
                          {formatMinorCurrency(inv.totalMinor, inv.currencyCode, inv.currencyScale, locale)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )
        )}
      </DrawerShell>
    </ManagementPageFrame>
  );
}

function AddCustomerModal({
  open,
  storeId,
  onClose,
  onSuccess,
}: {
  open: boolean;
  storeId: string;
  onClose: () => void;
  onSuccess: (msg: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!name.trim()) {
      setErr("Enter customer name.");
      return;
    }
    setSubmitting(true);
    try {
      await managementApi.createCustomer(storeId, {
        name: name.trim(),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
      });
      await onSuccess(`Created customer ${name.trim()}.`);
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Unable to add customer.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ModalShell
      open={open}
      title="Add customer"
      subtitle="Creates a store-scoped customer profile for billing and credit books."
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {err && <ErrorBanner title="Validation error" message={err} />}
        <div>
          <label htmlFor="new-cust-name" className="block text-xs font-medium text-foreground">
            Customer name *
          </label>
          <input
            id="new-cust-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Anita Sharma"
            className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
          />
        </div>
        <div>
          <label htmlFor="new-cust-phone" className="block text-xs font-medium text-foreground">
            Phone (optional)
          </label>
          <input
            id="new-cust-phone"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="e.g. 9876543210"
            className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
          />
        </div>
        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <button
            type="button"
            onClick={onClose}
            className="min-h-10 rounded-control border border-control-border bg-surface px-4 text-sm font-medium hover:bg-surface-muted"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="min-h-10 rounded-control bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
          >
            {submitting ? "Creating…" : "Create customer"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

function RepaymentModal({
  customer,
  storeId,
  currencyCode,
  currencyScale,
  locale,
  onClose,
  onSuccess,
}: {
  customer: CustomerOverviewRow;
  storeId: string;
  currencyCode: string;
  currencyScale: number;
  locale: string;
  onClose: () => void;
  onSuccess: (msg: string) => Promise<void>;
}) {
  const [amountInput, setAmountInput] = useState("");
  const [method, setMethod] = useState<"CASH" | "DIGITAL">("CASH");
  const [referenceNote, setReferenceNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [attemptKey, setAttemptKey] = useState(() => crypto.randomUUID());

  const amountMinor = parseDecimalToMinorUnits(amountInput, currencyScale);
  const exceedsBalance = amountMinor !== null && amountMinor > customer.outstandingMinor;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);

    if (amountMinor === null || amountMinor <= 0) {
      setErr(`Enter a positive repayment amount (${currencyCode}).`);
      return;
    }
    if (exceedsBalance) {
      setErr("Repayment cannot exceed the customer's outstanding balance.");
      return;
    }
    if (!confirmed) {
      setErr("Confirm receipt of funds before recording repayment.");
      return;
    }

    setSubmitting(true);
    try {
      await managementApi.recordRepayment(storeId, customer.id, {
        requestKey: attemptKey,
        amountMinor,
        method,
        confirmed: true,
      });
      await onSuccess(
        `Recorded ${formatMinorCurrency(amountMinor, currencyCode, currencyScale, locale)} repayment from ${customer.name}.`,
      );
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Unable to record repayment.");
      setAttemptKey(crypto.randomUUID());
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ModalShell
      open={Boolean(customer)}
      title={`Record repayment · ${customer.name}`}
      subtitle={`Current outstanding: ${formatMinorCurrency(customer.outstandingMinor, currencyCode, currencyScale, locale)}`}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {err && <ErrorBanner title="Repayment rejected" message={err} />}

        <div>
          <label htmlFor="repay-amount" className="block text-xs font-medium text-foreground">
            Repayment amount ({currencyCode}) *
          </label>
          <input
            id="repay-amount"
            value={amountInput}
            onChange={(e) => {
              setAmountInput(e.target.value);
              setConfirmed(false);
              setAttemptKey(crypto.randomUUID());
            }}
            placeholder={`Max ${customer.outstandingMinor / 10 ** currencyScale}`}
            className="tabular-nums mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
          />
          {exceedsBalance && (
            <p className="mt-1 text-xs font-medium text-danger">
              Exceeds outstanding balance of{" "}
              {formatMinorCurrency(customer.outstandingMinor, currencyCode, currencyScale, locale)}.
            </p>
          )}
        </div>

        <div>
          <span className="block text-xs font-medium text-foreground">Settlement method *</span>
          <div className="mt-1.5 grid grid-cols-2 gap-2">
            {(["CASH", "DIGITAL"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setMethod(m);
                  setConfirmed(false);
                  setAttemptKey(crypto.randomUUID());
                }}
                aria-pressed={method === m}
                className={`min-h-10 rounded-control border text-sm font-medium ${
                  method === m
                    ? "border-foreground bg-primary font-semibold text-primary-foreground"
                    : "border-border bg-surface text-foreground hover:bg-surface-muted"
                }`}
              >
                {m === "CASH" ? "Cash" : "Digital / UPI"}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="repay-ref" className="block text-xs font-medium text-foreground">
            Operator reference note (session display only)
          </label>
          <input
            id="repay-ref"
            value={referenceNote}
            onChange={(e) => setReferenceNote(e.target.value)}
            placeholder="Optional receipt / UPI reference"
            className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
          />
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
            className="h-4 w-4 accent-foreground"
          />
          <span>I confirm payment has been received in full for this amount</span>
        </label>

        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <button
            type="button"
            onClick={onClose}
            className="min-h-10 rounded-control border border-control-border bg-surface px-4 text-sm font-medium hover:bg-surface-muted"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !confirmed || exceedsBalance}
            className="min-h-10 rounded-control bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
          >
            {submitting ? "Recording…" : "Confirm repayment"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
