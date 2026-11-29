"use client";

import { CheckCircle2, FilePlus2, Printer } from "lucide-react";
import type { Invoice } from "@/application/checkout";
import { formatBasisQuantity, formatMinorCurrency, formatRateBasis } from "./format";

interface InvoiceDialogProps {
  invoice: Invoice | null;
  locale: string;
  busy: boolean;
  onStartNewBill: () => Promise<void>;
}

export function InvoiceDialog({
  invoice,
  locale,
  busy,
  onStartNewBill,
}: InvoiceDialogProps) {
  if (!invoice) return null;

  const issuedDate = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(invoice.issuedAt));

  const settlementText =
    invoice.settlementKind === "CREDIT"
      ? "Customer credit · Ledger recorded"
      : invoice.settlementKind === "DIGITAL"
        ? "Digital / UPI · Operator confirmed"
        : "Cash · Confirmed";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/55 p-3 sm:p-5 print:static print:block print:bg-white print:p-0"
      role="dialog"
      aria-modal="true"
      aria-labelledby="invoice-receipt-title"
    >
      <div className="print-only-sheet flex max-h-[92svh] w-full max-w-xl flex-col overflow-hidden rounded-panel border border-border bg-surface shadow-2xl print:max-h-none">
        <div className="no-print flex items-center justify-between border-b border-border bg-success-bg px-5 py-3.5 text-success">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
            <span>Sale committed · {invoice.invoiceNumber}</span>
          </div>
          <span className="text-xs font-medium">Immutable snapshot</span>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-sm">
          <div className="border-b border-border pb-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="invoice-receipt-title" className="text-lg font-bold text-foreground">
                  {invoice.storeName}
                </h3>
                <p className="text-xs text-muted-foreground">
                  verbl. · Demo / Non-Tax Invoice
                </p>
              </div>
              <div className="text-right">
                <p className="font-mono text-sm font-semibold text-foreground">
                  {invoice.invoiceNumber}
                </p>
                <p className="text-xs text-muted-foreground">{issuedDate}</p>
              </div>
            </div>
            {invoice.customerName && (
              <p className="mt-2 text-xs font-medium text-foreground">
                Customer: {invoice.customerName}
              </p>
            )}
          </div>

          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <th scope="col" className="pb-2">
                  Item
                </th>
                <th scope="col" className="pb-2 text-right">
                  Qty
                </th>
                <th scope="col" className="pb-2 text-right">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {invoice.items.map((item) => (
                <tr key={item.id}>
                  <td className="py-2.5 pr-2">
                    <p className="font-medium text-foreground">{item.label}</p>
                    <p className="tabular-nums text-xs text-muted-foreground">
                      {formatRateBasis(
                        item.rateMinor,
                        item.priceBasisQty,
                        item.dimension,
                        item.displayUnit,
                        invoice.currencyCode,
                        invoice.currencyScale,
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
                      invoice.currencyCode,
                      invoice.currencyScale,
                      locale,
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="space-y-1.5 border-t border-border pt-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-foreground">Grand total</span>
              <span className="tabular-nums text-2xl font-bold text-foreground">
                {formatMinorCurrency(
                  invoice.totalMinor,
                  invoice.currencyCode,
                  invoice.currencyScale,
                  locale,
                )}
              </span>
            </div>
            <p className="text-xs font-medium text-muted-foreground">
              Settlement: {settlementText}
            </p>
          </div>
        </div>

        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface px-5 py-4">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex min-h-11 items-center gap-2 rounded-control border border-control-border bg-surface px-4 text-sm font-medium text-foreground hover:bg-surface-muted"
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            <span>Print receipt</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => void onStartNewBill()}
            className="inline-flex min-h-11 items-center gap-2 rounded-control bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
          >
            <FilePlus2 className="h-4 w-4" aria-hidden="true" />
            <span>Start new bill</span>
          </button>
        </div>
      </div>
    </div>
  );
}
