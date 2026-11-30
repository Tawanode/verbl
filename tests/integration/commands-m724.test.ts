import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as checkout } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/checkout/route";
import { POST as commands } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/commands/route";
import { POST as quote } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/quote/route";
import type { CartSnapshot } from "@/application/cart";
import type { Outcome } from "@/application/cart-contracts";
import { accountsService } from "@/infrastructure/db/accounts-service";
import { cartService } from "@/infrastructure/db/cart-service";
import { closeDatabase, database } from "@/infrastructure/db/connection.mts";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "verbl-m724-"));
  vi.stubEnv("DATABASE_PATH", join(dir, "store.db"));
});

afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

interface CommandApiResponse {
  commandId: string;
  cartVersion: number;
  cart: CartSnapshot;
  outcomes: Outcome[];
  pendingClarifications: CartSnapshot["pending"];
  feedback: string;
  diagnostics?: {
    originalTranscript: string;
    normalizedTranscript: string;
  };
}

async function runCmd(
  text: string,
  options: { locale?: string; cartId?: string } = {},
): Promise<{ status: number; data: CommandApiResponse }> {
  const cartId = options.cartId ?? "sweets-draft";
  const current = cartService(database()).snapshot("sweets", cartId);
  const response = await commands(
    new Request(`http://localhost/api/v1/stores/sweets/carts/${cartId}/commands`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        commandId: randomUUID(),
        source: "voice",
        expectedVersion: current.version,
        text,
        locale: options.locale ?? "hi-IN",
      }),
    }),
    { params: Promise.resolve({ storeId: "sweets", cartId }) },
  );
  const data: CommandApiResponse = await response.json();
  return { status: response.status, data };
}

describe("M7.2.4 transactional integration scenarios A, C, F & H", () => {
  it("Scenario A: halves 1 kg Kaju Katli via 'मेक द काजू कतली हाफ' -> 500g (₹515 total) & answers 'व्हाट इस द टोटल' read-only", async () => {
    await runCmd("Add 1 kg Kaju Katli and 1 Samosa", { locale: "en-IN" });
    const startSnap = cartService(database()).snapshot("sweets", "sweets-draft");
    expect(startSnap.totalMinor).toBe(101500);

    const halved = await runCmd("मेक द काजू कतली हाफ", { locale: "hi-IN" });
    expect(halved.status).toBe(200);
    expect(halved.data.diagnostics?.normalizedTranscript).not.toContain("0.5");
    expect(halved.data.cart.totalMinor).toBe(51500);
    const kk = halved.data.cart.items.find((i) => i.sku === "S01");
    expect(kk?.qty_base).toBe(500);
    const verBeforeQuery = halved.data.cartVersion;

    for (const q of ["व्हाट इस द टोटल", "What is the total?", "What's the total?", "Tell me the total", "Total amount"]) {
      const totRes = await runCmd(q, { locale: q.startsWith("व्हाट") ? "hi-IN" : "en-IN" });
      expect(totRes.status, q).toBe(200);
      expect(totRes.data.cart.totalMinor, q).toBe(51500);
      expect(totRes.data.cartVersion, q).toBe(verBeforeQuery);
      expect(totRes.data.feedback, q).toContain("515.00");
    }
  });

  it("Scenario A variants: all equivalent half & reduce-to-half commands turn 1000g -> 500g cleanly", async () => {
    const variants = [
      "Make the Kaju Katli half",
      "Make Kaju Katli half",
      "Reduce Kaju Katli to half",
      "मेक द काजू कतली हाफ",
      "काजू कतली का आधा कर दो",
      "Kaju Katli half kar do",
    ];
    for (const v of variants) {
      const cart = cartService(database()).create("sweets");
      await runCmd("एक किलो काजू कतली डाल दो", { cartId: cart.id });
      const res = await runCmd(v, { cartId: cart.id, locale: /[a-z]/i.test(v) ? "en-IN" : "hi-IN" });
      expect(res.status, v).toBe(200);
      expect(res.data.cart.items[0]?.qty_base, v).toBe(500);
      expect(res.data.cart.totalMinor, v).toBe(50000);
    }
  });

  it("Scenario F & H: Credit checkout records exact customer ledger balance without cash receipt and prevents duplicate invoices", async () => {
    await runCmd("Add 1 kg Kaju Katli and 1 Samosa", { locale: "en-IN" });
    await runCmd("Make the Kaju Katli half", { locale: "en-IN" });
    const snap = cartService(database()).snapshot("sweets", "sweets-draft");
    expect(snap.totalMinor).toBe(51500);

    const customers = accountsService(database()).customers("sweets");
    const ramesh = customers.find((c) => c.name === "Ramesh")!;
    expect(ramesh).toBeDefined();

    const qRes = await quote(
      new Request("http://localhost/api/v1/stores/sweets/carts/sweets-draft/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedVersion: snap.version,
          settlementKind: "CREDIT",
          customerId: ramesh.id,
        }),
      }),
      { params: Promise.resolve({ storeId: "sweets", cartId: "sweets-draft" }) },
    );
    expect(qRes.status).toBe(200);
    const qData = await qRes.json();

    const requestKey = randomUUID();
    const c1 = await checkout(
      new Request("http://localhost/api/v1/stores/sweets/carts/sweets-draft/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestKey,
          expectedVersion: snap.version,
          settlementKind: "CREDIT",
          customerId: ramesh.id,
          quoteFingerprint: qData.quoteFingerprint,
          confirmed: true,
        }),
      }),
      { params: Promise.resolve({ storeId: "sweets", cartId: "sweets-draft" }) },
    );
    expect(c1.status).toBe(200);
    const inv1 = await c1.json();
    expect(inv1.totalMinor).toBe(51500);

    // Repeat with same requestKey -> idempotent replay returning same invoice without duplicate ledger debit
    const c2 = await checkout(
      new Request("http://localhost/api/v1/stores/sweets/carts/sweets-draft/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestKey,
          expectedVersion: snap.version,
          settlementKind: "CREDIT",
          customerId: ramesh.id,
          quoteFingerprint: qData.quoteFingerprint,
          confirmed: true,
        }),
      }),
      { params: Promise.resolve({ storeId: "sweets", cartId: "sweets-draft" }) },
    );
    expect(c2.status).toBe(200);
    const inv2 = await c2.json();
    expect(inv2.id).toBe(inv1.id);

    // Repeat with a NEW requestKey -> 409 Conflict (already checked out), no second ledger debit
    const c3 = await checkout(
      new Request("http://localhost/api/v1/stores/sweets/carts/sweets-draft/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestKey: randomUUID(),
          expectedVersion: snap.version,
          settlementKind: "CREDIT",
          customerId: ramesh.id,
          quoteFingerprint: qData.quoteFingerprint,
          confirmed: true,
        }),
      }),
      { params: Promise.resolve({ storeId: "sweets", cartId: "sweets-draft" }) },
    );
    expect(c3.status).toBe(409);

    const ledger = accountsService(database()).ledger("sweets", ramesh.id);
    expect(ledger.outstandingMinor).toBe(51500);
    expect(ledger.entries.filter((e) => e.kind === "CREDIT_SALE")).toHaveLength(1);
    expect(ledger.entries.filter((e) => e.kind === "REPAYMENT")).toHaveLength(0);

    const summary = accountsService(database()).summary("sweets");
    expect(summary.creditSalesMinor).toBe(51500);
    expect(summary.cashReceivedMinor).toBe(0);
    expect(summary.outstandingMinor).toBe(51500);
  });
});
