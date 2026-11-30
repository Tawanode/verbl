import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as checkoutPost } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/checkout/route";
import { POST as quotePost } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/quote/route";
import { cartService } from "@/infrastructure/db/cart-service";
import { closeDatabase, database } from "@/infrastructure/db/connection.mts";
import { parseCheckoutVoiceCommand } from "@/intelligence/checkout-commands";
import { executeVoiceOrTextCommand } from "@/intelligence/command-service";
import { VoiceSessionController, type DispatchCommandInput } from "@/voice/session-controller";
import {
  isExecutableProvenance,
  type FeedbackProvider,
  type SpeechProvider,
  type SpeechStartOptions,
} from "@/voice/types";

class SafetySpeechMock implements SpeechProvider {
  supported = true;
  current: SpeechStartOptions | null = null;
  starts = 0;

  isSupported(): boolean {
    return this.supported;
  }

  async start(options: SpeechStartOptions): Promise<void> {
    this.starts += 1;
    this.current = options;
    options.onLifecycleEvent?.({ kind: "start_requested", instanceGeneration: this.starts });
    options.onStart();
  }

  stop(): void {}

  dispose(): void {
    this.current = null;
  }

  emitSpeechStart(): void {
    this.current?.onSpeechStart?.();
  }

  emitSpeechEnd(): void {
    this.current?.onSpeechEnd?.();
  }

  emitTranscript(utteranceId: string, text: string, final: boolean): void {
    this.current?.onEvent({
      sessionId: this.current.sessionId,
      utteranceId,
      text,
      final,
    });
  }

  emitEnd(): void {
    this.current?.onEnd();
  }
}

const silentFeedbackMock: FeedbackProvider = {
  isSupported: () => false,
  speak: () => undefined,
  cancel: () => undefined,
};

let tempDir: string | null = null;

function freshDb() {
  if (tempDir) {
    closeDatabase();
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
  tempDir = mkdtempSync(join(tmpdir(), "verbl-m73-safety-"));
  vi.stubEnv("DATABASE_PATH", join(tempDir, "store.db"));
  return database();
}

const jsonPost = (body: unknown) =>
  new Request("http://test/api", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
});

describe("M7.3 interim-transcript safety, provenance & checkout guards", () => {
  it("never executes unfinalized interim transcripts and supersedes 'Confirm sale' when finalized as 'Do not confirm the sale'", async () => {
    vi.useFakeTimers();
    const speech = new SafetySpeechMock();
    const dispatched: DispatchCommandInput[] = [];

    const ctrl = new VoiceSessionController({
      speechProvider: speech,
      feedbackProvider: silentFeedbackMock,
      incompleteCoalesceMs: 0,
      interimStallMs: 1800,
      speechEndFlushMs: 650,
      onChange: () => undefined,
      onDispatch: async (input) => {
        dispatched.push(input);
        return { accepted: true, hasPendingClarifications: false };
      },
    });

    ctrl.setContext("sweets", "sweets-draft", false);
    ctrl.setInteractionContext("CHECKOUT_CONFIRMATION", { ready: true });
    ctrl.setLanguageMode("en");
    await ctrl.start();

    // Critical safety test: interim "Confirm sale" stalls -> staged ONLY, NEVER dispatched!
    speech.emitSpeechStart();
    speech.emitTranscript("u-1-int", "Confirm sale", false);
    speech.emitSpeechEnd();
    await vi.advanceTimersByTimeAsync(2000);
    expect(dispatched).toHaveLength(0);
    expect(ctrl.getSnapshot().recoveredInterimTranscript).toBe("Confirm sale");

    // Even if recognition emits onend while interim is buffered -> STILL never dispatched!
    speech.emitTranscript("u-2-int", "Confirm sale", false);
    speech.emitEnd();
    await vi.advanceTimersByTimeAsync(100);
    expect(dispatched).toHaveLength(0);
    expect(ctrl.getSnapshot().recoveredInterimTranscript).toBe("Confirm sale");

    // Genuine final transcript revises to "Do not confirm the sale" -> clears staged interim and dispatches ONLY the revocation
    speech.emitTranscript("u-2-fin", "Do not confirm the sale", true);
    await vi.advanceTimersByTimeAsync(1);
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.text).toBe("Do not confirm the sale");
    expect(dispatched[0]?.provenance).toBe("finalized");
    expect(ctrl.getSnapshot().recoveredInterimTranscript).toBeNull();
    expect(ctrl.getSnapshot().diagnostics.lastDispatchProvenance).toBe("finalized");

    // Verify checkout parser treats that finalized utterance strictly as a revocation
    expect(
      parseCheckoutVoiceCommand(dispatched[0]!.text, {
        activeSettlement: "CASH",
        hasValidQuote: true,
      }),
    ).toEqual({
      kind: "REVOKE_PAYMENT_OR_CONFIRMATION",
      reason: "do_not_confirm",
    });
  });

  it("blocks automatic execution for every mutating/financial interim phrase across stall, speech-end, and onend", async () => {
    vi.useFakeTimers();
    const speech = new SafetySpeechMock();
    const dispatched: DispatchCommandInput[] = [];

    const ctrl = new VoiceSessionController({
      speechProvider: speech,
      feedbackProvider: silentFeedbackMock,
      incompleteCoalesceMs: 0,
      interimStallMs: 1800,
      speechEndFlushMs: 650,
      onChange: () => undefined,
      onDispatch: async (input) => {
        dispatched.push(input);
        return { accepted: true, hasPendingClarifications: false };
      },
    });

    ctrl.setContext("sweets", "sweets-draft", false);
    ctrl.setLanguageMode("en");
    await ctrl.start();

    const sensitiveInterims = [
      "Add two samosas",
      "Remove Kaju Katli",
      "Make Kaju Katli half",
      "Cash received",
      "Confirm sale",
      "Create a new customer",
      "Put it on credit",
      "Discard current bill",
    ];

    for (let i = 0; i < sensitiveInterims.length; i += 1) {
      const phrase = sensitiveInterims[i];
      speech.emitTranscript(`s-${i}`, phrase, false);
      await vi.advanceTimersByTimeAsync(2000);
      expect(dispatched, phrase).toHaveLength(0);
      expect(ctrl.getSnapshot().recoveredInterimTranscript, phrase).toBe(phrase);
      expect(ctrl.getSnapshot().recoveredInterimReason).toBe("interim_stall_timeout");
      ctrl.dismissRecoveredInterim();
      expect(ctrl.getSnapshot().recoveredInterimTranscript).toBeNull();
    }

    // Operator explicitly confirms one recovered interim -> executes ONCE with operator_confirmed_interim provenance
    speech.emitTranscript("ok-int", "Add two samosas", false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(dispatched).toHaveLength(0);
    expect(ctrl.confirmRecoveredInterim()).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.text).toBe("Add two samosas");
    expect(dispatched[0]?.provenance).toBe("operator_confirmed_interim");

    // Late final matching the operator-confirmed interim does NOT double-execute
    speech.emitTranscript("ok-late-fin", "Add two samosas", true);
    await vi.advanceTimersByTimeAsync(1);
    expect(dispatched).toHaveLength(1);
    expect(ctrl.getSnapshot().diagnostics.lastRejectedReason).toBe("duplicate_confirmed_interim");

    // Subsequent distinct repeat finalized utterance executes cleanly
    speech.emitTranscript("ok-new-fin", "Add two samosas", true);
    await vi.advanceTimersByTimeAsync(1);
    expect(dispatched).toHaveLength(2);
    expect(dispatched[1]?.provenance).toBe("finalized");

    // Stopping or switching store/context clears any staged unfinalized hypothesis
    speech.emitTranscript("stale-int", "Confirm sale", false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(ctrl.getSnapshot().recoveredInterimTranscript).toBe("Confirm sale");
    ctrl.setContext("grocery", "grocery-draft", false);
    expect(ctrl.getSnapshot().recoveredInterimTranscript).toBeNull();
    expect(ctrl.confirmRecoveredInterim()).toBe(false);
    expect(dispatched).toHaveLength(2);
  });

  it("enforces executable transcript provenance allowlist and checkout version/quote/retry invariants", async () => {
    expect(isExecutableProvenance("finalized")).toBe(true);
    expect(isExecutableProvenance("operator_confirmed_interim")).toBe(true);
    expect(isExecutableProvenance("operator_selected_alternative")).toBe(true);
    expect(isExecutableProvenance(undefined)).toBe(false);
    expect(isExecutableProvenance("interim")).toBe(false);
    expect(isExecutableProvenance("unfinalized")).toBe(false);

    const db = freshDb();
    const svc = cartService(db);
    const cart = svc.create("sweets");

    // CommandId idempotency: repeating the same commandId returns cached outcome without double-adding
    const cmdId = randomUUID();
    const first = executeVoiceOrTextCommand(db, "sweets", cart.id, {
      commandId: cmdId,
      source: "voice",
      expectedVersion: 0,
      text: "Two samosas",
      locale: "en-IN",
    });
    const retry = executeVoiceOrTextCommand(db, "sweets", cart.id, {
      commandId: cmdId,
      source: "voice",
      expectedVersion: 0,
      text: "Two samosas",
      locale: "en-IN",
    });
    expect(first.cartVersion).toBe(1);
    expect(retry.cartVersion).toBe(1);
    expect(first.cart.items[0]?.qty_base).toBe(2);
    expect(retry.cart.items[0]?.qty_base).toBe(2);

    // Quote + version mismatch rejection + checkout idempotency
    const quoteRes = await quotePost(
      jsonPost({ expectedVersion: 1, settlementKind: "CASH", customerId: null }),
      { params: Promise.resolve({ storeId: "sweets", cartId: cart.id }) },
    );
    expect(quoteRes.status).toBe(200);
    const quote = (await quoteRes.json()) as { quoteFingerprint: string; totalMinor: number };

    // Mutate cart after quote -> stale quote fingerprint/version must reject checkout with 409
    const v2 = executeVoiceOrTextCommand(db, "sweets", cart.id, {
      commandId: randomUUID(),
      source: "voice",
      expectedVersion: 1,
      text: "Samosa",
      locale: "en-IN",
    });
    expect(v2.cartVersion).toBe(2);

    const staleCheckout = await checkoutPost(
      jsonPost({
        expectedVersion: 1,
        settlementKind: "CASH",
        customerId: null,
        requestKey: randomUUID(),
        quoteFingerprint: quote.quoteFingerprint,
        confirmed: true,
        fundsReceived: true,
      }),
      { params: Promise.resolve({ storeId: "sweets", cartId: cart.id }) },
    );
    expect(staleCheckout.status).toBe(409);

    // Refresh quote at v2 -> confirm checkout + retry idempotently
    const quote2Res = await quotePost(
      jsonPost({ expectedVersion: 2, settlementKind: "CASH", customerId: null }),
      { params: Promise.resolve({ storeId: "sweets", cartId: cart.id }) },
    );
    const quote2 = (await quote2Res.json()) as { quoteFingerprint: string; totalMinor: number };
    expect(quote2.totalMinor).toBe(4500);

    const reqKey = randomUUID();
    const ok1 = await checkoutPost(
      jsonPost({
        expectedVersion: 2,
        settlementKind: "CASH",
        customerId: null,
        requestKey: reqKey,
        quoteFingerprint: quote2.quoteFingerprint,
        confirmed: true,
        fundsReceived: true,
      }),
      { params: Promise.resolve({ storeId: "sweets", cartId: cart.id }) },
    );
    expect(ok1.status).toBe(200);
    const inv1 = (await ok1.json()) as { id: string; invoiceNumber: string; totalMinor: number };

    const okReplay = await checkoutPost(
      jsonPost({
        expectedVersion: 2,
        settlementKind: "CASH",
        customerId: null,
        requestKey: reqKey,
        quoteFingerprint: quote2.quoteFingerprint,
        confirmed: true,
        fundsReceived: true,
      }),
      { params: Promise.resolve({ storeId: "sweets", cartId: cart.id }) },
    );
    expect(okReplay.status).toBe(200);
    const inv2 = (await okReplay.json()) as { id: string; invoiceNumber: string; totalMinor: number };
    expect(inv2.id).toBe(inv1.id);
    expect(inv2.invoiceNumber).toBe(inv1.invoiceNumber);
  });

  it("changing checkout context invalidates any outstanding recovered proposal", async () => {
    vi.useFakeTimers();
    const speech = new SafetySpeechMock();
    const dispatched: DispatchCommandInput[] = [];

    const ctrl = new VoiceSessionController({
      speechProvider: speech,
      feedbackProvider: silentFeedbackMock,
      incompleteCoalesceMs: 0,
      interimStallMs: 1800,
      onChange: () => undefined,
      onDispatch: async (input) => {
        dispatched.push(input);
        return { accepted: true, hasPendingClarifications: false };
      },
    });

    ctrl.setContext("sweets", "sweets-draft", false);
    ctrl.setInteractionContext("CHECKOUT_REVIEW", { ready: true });
    await ctrl.start();

    speech.emitSpeechStart();
    speech.emitTranscript("u-int", "Confirm sale", false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(ctrl.getSnapshot().recoveredInterimTranscript).toBe("Confirm sale");

    // Checkout sub-transition CHECKOUT_REVIEW -> CHECKOUT_CONFIRMATION invalidates the staged proposal.
    ctrl.setInteractionContext("CHECKOUT_CONFIRMATION");
    expect(ctrl.getSnapshot().recoveredInterimTranscript).toBeNull();
    expect(ctrl.getSnapshot().recoveredInterimReason).toBeNull();
    expect(ctrl.confirmRecoveredInterim()).toBe(false);
    expect(dispatched).toHaveLength(0);

    // ... and back again; nothing resurrects the stale proposal.
    ctrl.setInteractionContext("CHECKOUT_REVIEW");
    expect(ctrl.getSnapshot().recoveredInterimTranscript).toBeNull();
    expect(ctrl.confirmRecoveredInterim()).toBe(false);
    expect(dispatched).toHaveLength(0);
  });

  it("stopping the microphone invalidates any outstanding recovered proposal", async () => {
    vi.useFakeTimers();
    const speech = new SafetySpeechMock();
    const dispatched: DispatchCommandInput[] = [];

    const ctrl = new VoiceSessionController({
      speechProvider: speech,
      feedbackProvider: silentFeedbackMock,
      incompleteCoalesceMs: 0,
      interimStallMs: 1800,
      onChange: () => undefined,
      onDispatch: async (input) => {
        dispatched.push(input);
        return { accepted: true, hasPendingClarifications: false };
      },
    });

    ctrl.setContext("sweets", "sweets-draft", false);
    await ctrl.start();
    speech.emitSpeechStart();
    speech.emitTranscript("u-int", "Add two samosas", false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(ctrl.getSnapshot().recoveredInterimTranscript).toBe("Add two samosas");

    ctrl.stop(); // F8 stop path
    expect(ctrl.getSnapshot().recoveredInterimTranscript).toBeNull();
    expect(ctrl.confirmRecoveredInterim()).toBe(false);
    expect(dispatched).toHaveLength(0);
  });

  it("a late finalized transcript cannot duplicate an accepted recovered command, regardless of timing", async () => {
    vi.useFakeTimers();
    const speech = new SafetySpeechMock();
    const dispatched: DispatchCommandInput[] = [];

    const ctrl = new VoiceSessionController({
      speechProvider: speech,
      feedbackProvider: silentFeedbackMock,
      incompleteCoalesceMs: 0,
      interimStallMs: 1800,
      onChange: () => undefined,
      onDispatch: async (input) => {
        dispatched.push(input);
        return { accepted: true, hasPendingClarifications: false };
      },
    });

    ctrl.setContext("sweets", "sweets-draft", false);
    await ctrl.start();

    speech.emitTranscript("u-int", "Add two samosas", false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(ctrl.confirmRecoveredInterim()).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.provenance).toBe("operator_confirmed_interim");

    // Genuine late final for the same utterance, well beyond any short window: cannot double-execute.
    await vi.advanceTimersByTimeAsync(30_000);
    speech.emitTranscript("u-late-fin", "Add two samosas", true);
    await vi.advanceTimersByTimeAsync(1);
    expect(dispatched).toHaveLength(1);
    expect(ctrl.getSnapshot().diagnostics.lastRejectedReason).toBe("duplicate_confirmed_interim");

    // A subsequent distinct repeat finalized utterance executes cleanly.
    speech.emitTranscript("u-new-fin", "Add two samosas", true);
    await vi.advanceTimersByTimeAsync(1);
    expect(dispatched).toHaveLength(2);
    expect(dispatched[1]?.provenance).toBe("finalized");
  });

  it("mandatory regression: interim 'Confirm sale' + finalized 'Do not confirm the sale' creates zero invoices, payments, inventory movements or ledger mutations", async () => {
    vi.useFakeTimers();
    const db = freshDb();
    const svc = cartService(db);
    const cart = svc.create("sweets");

    // Build a real billable cart through the same command pipeline.
    executeVoiceOrTextCommand(db, "sweets", cart.id, {
      commandId: randomUUID(),
      source: "voice",
      expectedVersion: 0,
      text: "Two samosas",
      locale: "en-IN",
    });

    const counts = () => ({
      invoices: (db.prepare("SELECT COUNT(*) AS c FROM invoices").get() as { c: number }).c,
      payments: (db.prepare("SELECT COUNT(*) AS c FROM payments").get() as { c: number }).c,
      inventoryMovements: (db.prepare("SELECT COUNT(*) AS c FROM inventory_movements").get() as { c: number }).c,
      ledgerEntries: (db.prepare("SELECT COUNT(*) AS c FROM ledger_entries").get() as { c: number }).c,
    });
    const baseline = counts();

    const speech = new SafetySpeechMock();
    const dispatched: DispatchCommandInput[] = [];
    let confirmSaleDispatches = 0;
    let checkoutRequests = 0;

    const ctrl = new VoiceSessionController({
      speechProvider: speech,
      feedbackProvider: silentFeedbackMock,
      incompleteCoalesceMs: 0,
      interimStallMs: 1800,
      onChange: () => undefined,
      // Faithful checkout wiring mirroring checkout-dialog: only an explicit CONFIRM_SALE may call checkout.
      onDispatch: async (input) => {
        dispatched.push(input);
        const isCheckout =
          input.interactionContext === "CHECKOUT_REVIEW" || input.interactionContext === "CHECKOUT_CONFIRMATION";
        if (isCheckout) {
          const parsed = parseCheckoutVoiceCommand(input.text, { activeSettlement: "CASH", hasValidQuote: true });
          if (parsed.kind === "CONFIRM_SALE") {
            confirmSaleDispatches += 1;
            checkoutRequests += 1;
            await checkoutPost(
              jsonPost({
                expectedVersion: 1,
                settlementKind: "CASH",
                customerId: null,
                requestKey: randomUUID(),
                quoteFingerprint: "x",
                confirmed: true,
                fundsReceived: true,
              }),
              { params: Promise.resolve({ storeId: "sweets", cartId: cart.id }) },
            );
          }
        }
        return { accepted: true, hasPendingClarifications: false };
      },
    });

    ctrl.setContext("sweets", cart.id, false);
    ctrl.setInteractionContext("CHECKOUT_CONFIRMATION", { ready: true });
    await ctrl.start();

    // Interim "Confirm sale" stalls -> staged only, NEVER dispatched.
    speech.emitSpeechStart();
    speech.emitTranscript("u-int", "Confirm sale", false);
    speech.emitSpeechEnd();
    await vi.advanceTimersByTimeAsync(2500);
    expect(dispatched).toHaveLength(0);
    expect(ctrl.getSnapshot().recoveredInterimTranscript).toBe("Confirm sale");
    expect(counts()).toEqual(baseline);

    // Actual finalized transcript revises to a revocation -> dispatch only the revocation.
    speech.emitTranscript("u-fin", "Do not confirm the sale", true);
    await vi.advanceTimersByTimeAsync(1);

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.text).toBe("Do not confirm the sale");
    expect(dispatched[0]?.provenance).toBe("finalized");
    expect(
      parseCheckoutVoiceCommand(dispatched[0]!.text, { activeSettlement: "CASH", hasValidQuote: true }),
    ).toEqual({ kind: "REVOKE_PAYMENT_OR_CONFIRMATION", reason: "do_not_confirm" });

    // Zero invoices, payments, NEW inventory movements, ledger mutations; no checkout request.
    expect(confirmSaleDispatches).toBe(0);
    expect(checkoutRequests).toBe(0);
    expect(counts()).toEqual(baseline);
    expect(counts().invoices).toBe(0);
    expect(counts().payments).toBe(0);
    expect(counts().ledgerEntries).toBe(0);
    expect(counts().inventoryMovements).toBe(baseline.inventoryMovements);
  });

  it.each([
    "Payment has not been received.",
    "Don't create the customer.",
    "बिल कन्फर्म मत करो।",
    "पैसे नहीं मिले हैं।",
    "Do not remove the item.",
  ])("negative instructions remain safe and never trigger a mutation or checkout: %s", async (phrase) => {
    vi.useFakeTimers();
    const db = freshDb();
    const speech = new SafetySpeechMock();
    const dispatched: DispatchCommandInput[] = [];

    const ctrl = new VoiceSessionController({
      speechProvider: speech,
      feedbackProvider: silentFeedbackMock,
      incompleteCoalesceMs: 0,
      interimStallMs: 1800,
      onChange: () => undefined,
      onDispatch: async (input) => {
        dispatched.push(input);
        return { accepted: true, hasPendingClarifications: false };
      },
    });

    ctrl.setContext("sweets", "sweets-draft", false);
    ctrl.setInteractionContext("CHECKOUT_CONFIRMATION", { ready: true });
    await ctrl.start();

    // Staged unfinalized hypothesis then a genuine finalized negative instruction.
    speech.emitTranscript("u-int", phrase, false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(dispatched).toHaveLength(0);
    speech.emitTranscript("u-fin", phrase, true);
    await vi.advanceTimersByTimeAsync(1);

    // Superseded interim never executes; the finalized negative instruction itself creates no mutation.
    expect(dispatched.every((d) => d.provenance !== "operator_confirmed_interim")).toBe(true);
    const parsed = parseCheckoutVoiceCommand(phrase, { activeSettlement: "CASH", hasValidQuote: true });
    expect(parsed.kind).not.toBe("CONFIRM_SALE");
    expect(parsed.kind).not.toBe("CONFIRM_CREATE_CUSTOMER");
    expect(parsed.kind).not.toBe("CART_MUTATION_IN_CHECKOUT");
    expect((db.prepare("SELECT COUNT(*) AS c FROM invoices").get() as { c: number }).c).toBe(0);
    expect((db.prepare("SELECT COUNT(*) AS c FROM payments").get() as { c: number }).c).toBe(0);
  });
});
