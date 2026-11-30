"use client";

import { useEffect, useState } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { attachMicToggleShortcut } from "@/voice/keyboard-shortcut";
import { CartWorkspace } from "./cart-workspace";
import { CheckoutDialog } from "./checkout-dialog";
import { InvoiceDialog } from "./invoice-dialog";
import { ManualEntryDialog } from "./manual-entry-dialog";
import { useCounterWorkspace } from "./use-counter-workspace";
import { VoicePanel } from "./voice-panel";

export function LiveCounter() {
  const ws = useCounterWorkspace();
  const [manualQuery, setManualQuery] = useState("");
  const storeLocale = ws.activeStore?.locale ?? "en-IN";
  const { toggleListening } = ws;

  useEffect(() => {
    if (typeof window === "undefined") return;
    return attachMicToggleShortcut(window, toggleListening);
  }, [toggleListening]);

  return (
    <AppShell
      stores={ws.stores}
      activeStore={ws.activeStore}
      activeStoreId={ws.activeStoreId}
      switchingStore={ws.switchingStore}
      cartId={ws.cart?.id}
      cartVersion={ws.cart?.version}
      health={ws.health}
      languageMode={ws.voiceSnapshot.languageMode}
      onSelectStore={ws.selectStore}
      onChangeLanguageMode={ws.setLanguageMode}
    >
      {ws.workspaceError ? (
        <div className="mx-auto max-w-lg p-6">
          <div
            role="alert"
            className="rounded-panel border border-danger/35 bg-danger-bg p-5 text-danger"
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div className="space-y-3">
                <div>
                  <p className="text-sm font-semibold">Unable to load billing workspace</p>
                  <p className="mt-1 text-xs">{ws.workspaceError}</p>
                </div>
                <button
                  type="button"
                  onClick={() => ws.selectStore(ws.activeStoreId || "sweets")}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-control border border-danger/40 bg-surface px-3.5 text-xs font-semibold text-foreground hover:bg-surface-muted"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Retry</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex min-h-[calc(100svh-3.5rem)] flex-col lg:flex-row">
          <CartWorkspace
            cart={ws.cart}
            catalogue={ws.catalogue}
            locale={storeLocale}
            loading={ws.loading}
            switchingStore={ws.switchingStore}
            busy={ws.busyAction}
            highlightedVariantIds={ws.highlightedVariantIds}
            onAction={ws.runStructuredActions}
            onOpenManual={(query = "") => {
              setManualQuery(query);
              ws.setManualOpen(true);
            }}
            onOpenCheckout={() => ws.setCheckoutOpen(true)}
          />

          <VoicePanel
            storeId={ws.activeStoreId}
            ready={Boolean(ws.cart) && !ws.loading && !ws.switchingStore}
            voice={ws.voiceSnapshot}
            asrMode={ws.asrMode}
            speechService={ws.speechService}
            whisper={ws.whisperDiagnostics}
            onFinishRecording={ws.finishRecording}
            audioSignal={ws.audioSignal}
            busy={ws.busyAction}
            textDraft={ws.textDraft}
            command={ws.lastCommand}
            commandError={ws.commandError}
            history={ws.history}
            onTextDraftChange={ws.setTextDraft}
            onSubmitText={ws.submitTextCommand}
            onToggleListening={ws.toggleListening}
            onSetFeedbackMode={ws.setFeedbackMode}
            onSetAsrMode={ws.setAsrMode}
            onInterruptFeedback={ws.interruptFeedback}
            onPickAlternative={ws.pickConflictAlternative}
            onConfirmRecoveredInterim={ws.confirmRecoveredInterim}
            onDismissRecoveredInterim={ws.dismissRecoveredInterim}
            onStartMicTest={ws.startMicTest}
            onStopMicTest={ws.stopMicTest}
            onSelectAudioDevice={ws.selectAudioDevice}
          />
        </div>
      )}

      {ws.manualOpen && ws.cart && (
        <ManualEntryDialog
          open={ws.manualOpen}
          initialQuery={manualQuery}
          catalogue={ws.catalogue}
          currencyCode={ws.cart.currencyCode}
          currencyScale={ws.cart.currencyScale}
          locale={storeLocale}
          busy={ws.busyAction}
          onClose={() => ws.setManualOpen(false)}
          onAdd={ws.runStructuredActions}
        />
      )}

      {ws.checkoutOpen && ws.cart && ws.activeStoreId && (
        <CheckoutDialog
          key={`${ws.activeStoreId}:${ws.cart.id}:${ws.cart.version}`}
          open={ws.checkoutOpen}
          storeId={ws.activeStoreId}
          cartId={ws.cart.id}
          cartVersion={ws.cart.version}
          locale={storeLocale}
          customers={ws.customers}
          voice={ws.voiceSnapshot}
          onToggleListening={ws.toggleListening}
          onInterruptFeedback={ws.interruptFeedback}
          onConfirmRecoveredInterim={ws.confirmRecoveredInterim}
          onDismissRecoveredInterim={ws.dismissRecoveredInterim}
          onRegisterVoiceHandler={ws.registerCheckoutVoiceHandler}
          onCheckoutReadyChange={ws.setCheckoutVoiceReady}
          onCheckoutStageChange={ws.setCheckoutInteractionStage}
          onSubmittingChange={ws.setCheckoutSubmitting}
          onClose={() => ws.setCheckoutOpen(false)}
          onRefreshCart={ws.refreshActiveCart}
          onRefreshCustomers={ws.refreshCustomersAndCatalogue}
          onInvoiceCommitted={ws.setCompletedInvoice}
        />
      )}

      {ws.newBillPromptOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-new-bill-title"
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-foreground/50 p-4"
        >
          <div className="w-full max-w-md space-y-4 rounded-panel border border-border bg-surface p-5 shadow-2xl">
            <div>
              <h3 id="confirm-new-bill-title" className="text-base font-semibold text-foreground">
                Current bill already has items
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                To prevent accidental loss of an active customer order, choose whether to keep the
                current draft or discard it and start a fresh bill.
              </p>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={ws.keepCurrentBill}
                className="min-h-10 rounded-control border border-control-border bg-surface px-4 text-sm font-medium text-foreground hover:bg-surface-muted"
              >
                Keep current bill
              </button>
              <button
                type="button"
                disabled={ws.busyAction}
                onClick={() => void ws.discardAndStartNewBill()}
                className="min-h-10 rounded-control bg-danger px-4 text-sm font-semibold text-surface hover:opacity-90 disabled:opacity-50"
              >
                Discard &amp; start new bill
              </button>
            </div>
          </div>
        </div>
      )}

      <InvoiceDialog
        invoice={ws.completedInvoice}
        locale={storeLocale}
        busy={ws.busyAction}
        onStartNewBill={ws.startNewBill}
        onPrint={ws.requestPrintInvoice}
        printStatusMessage={ws.printStatusMessage}
        voice={ws.voiceSnapshot}
        lastCommand={ws.lastCommand}
        commandError={ws.commandError}
        onToggleListening={ws.toggleListening}
        onInterruptFeedback={ws.interruptFeedback}
        onConfirmRecoveredInterim={ws.confirmRecoveredInterim}
        onDismissRecoveredInterim={ws.dismissRecoveredInterim}
        onPostCheckoutCommand={(cmd) => ws.submitTextCommand(cmd)}
      />
    </AppShell>
  );
}
