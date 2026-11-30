"use client";

import { useState } from "react";
import { CheckCircle2, FilePlus2, Mic, MicOff, Printer, Send, VolumeX, X } from "lucide-react";
import type { Invoice } from "@/application/checkout";
import type { VoiceControllerSnapshot } from "@/voice/session-controller";
import { formatBasisQuantity, formatMinorCurrency, formatRateBasis } from "./format";
import { MicShortcutHint } from "./mic-shortcut-hint";
import { RecoveredInterimBanner } from "./recovered-interim-banner";
import type { CommandDisplay } from "./use-counter-workspace";

interface InvoiceDialogProps {
  invoice: Invoice | null;
  locale: string;
  busy: boolean;
  onStartNewBill: () => Promise<void>;
  onPrint?: () => void;
  printStatusMessage?: string | null;
  voice?: VoiceControllerSnapshot;
  lastCommand?: CommandDisplay | null;
  commandError?: string | null;
  onToggleListening?: () => void;
  onInterruptFeedback?: () => void;
  onConfirmRecoveredInterim?: () => void;
  onDismissRecoveredInterim?: () => void;
  onPostCheckoutCommand?: (text: string) => Promise<void>;
  onClose?: () => void;
}

export function InvoiceDialog({
  invoice,
  locale,
  busy,
  onStartNewBill,
  onPrint,
  printStatusMessage,
  voice,
  lastCommand,
  commandError,
  onToggleListening,
  onInterruptFeedback,
  onConfirmRecoveredInterim,
  onDismissRecoveredInterim,
  onPostCheckoutCommand,
  onClose,
}: InvoiceDialogProps) {
  const [postText, setPostText] = useState("");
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
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium">Immutable snapshot</span>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close invoice preview"
                className="inline-flex h-7 w-7 items-center justify-center rounded-control text-success hover:bg-surface/60"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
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

        {(voice || onPostCheckoutCommand || printStatusMessage) && (
          <div className="no-print space-y-2 border-t border-border bg-background px-5 py-3 text-xs">
            {printStatusMessage && (
              <p role="status" className="rounded-control border border-info/30 bg-info-bg px-3 py-1.5 font-medium text-info">
                {printStatusMessage}
              </p>
            )}
            {commandError && (
              <p role="alert" className="rounded-control border border-danger/30 bg-danger-bg px-3 py-1.5 font-medium text-danger">
                {commandError}
              </p>
            )}
            {voice && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium text-foreground">
                    Post-checkout voice:{" "}
                    <span className="text-muted-foreground">
                      {voice.intendedListening
                        ? `Listening (${voice.state}) — say "Print receipt" or "Start a new bill"`
                        : "Paused during checkout (click Resume voice to speak)"}
                    </span>
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Listening only · Voice feedback muted
                  </p>
                  <RecoveredInterimBanner
                    compact
                    transcript={voice.recoveredInterimTranscript}
                    disabled={busy}
                    onConfirm={onConfirmRecoveredInterim}
                    onDismiss={onDismissRecoveredInterim}
                  />
                  {lastCommand?.feedback && (
                    <p className="truncate text-muted-foreground">Verbl: {lastCommand.feedback}</p>
                  )}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <div className="flex items-center gap-1.5">
                    {voice.state === "speaking" && onInterruptFeedback && (
                      <button
                        type="button"
                        onClick={onInterruptFeedback}
                        className="inline-flex min-h-9 items-center gap-1 rounded-control border border-control-border bg-surface px-2.5 font-medium text-foreground"
                      >
                        <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Stop speaking</span>
                      </button>
                    )}
                    {onToggleListening && (
                      <button
                        type="button"
                        onClick={onToggleListening}
                        className={`inline-flex min-h-9 items-center gap-1.5 rounded-control px-3 font-semibold ${
                          voice.intendedListening
                            ? "border border-danger/40 bg-danger-bg text-danger"
                            : "border border-control-border bg-surface text-foreground hover:bg-surface-muted"
                        }`}
                      >
                        {voice.intendedListening ? (
                          <>
                            <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Stop listening</span>
                          </>
                        ) : (
                          <>
                            <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Resume voice</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                  {voice.supported && onToggleListening && (
                    <MicShortcutHint active={voice.intendedListening} compact />
                  )}
                </div>
              </div>
            )}
            {onPostCheckoutCommand && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const cmd = postText.trim();
                  if (!cmd) return;
                  setPostText("");
                  await onPostCheckoutCommand(cmd);
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  aria-label="Post-checkout command"
                  value={postText}
                  onChange={(e) => setPostText(e.target.value)}
                  placeholder='Say or type "Print receipt" or "Start a new bill"…'
                  className="min-h-9 flex-1 rounded-control border border-control-border bg-surface px-3 text-xs text-foreground"
                />
                <button
                  type="submit"
                  disabled={busy || !postText.trim()}
                  aria-label="Run post-checkout command"
                  className="inline-flex min-h-9 items-center gap-1 rounded-control border border-control-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-muted disabled:opacity-45"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Run</span>
                </button>
              </form>
            )}
          </div>
        )}

        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface px-5 py-4">
          <button
            type="button"
            onClick={() => (onPrint ? onPrint() : window.print())}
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
