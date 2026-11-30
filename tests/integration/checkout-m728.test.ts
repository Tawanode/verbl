import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as customersGet, POST as customersPost } from "@/app/api/v1/stores/[storeId]/customers/route";
import { GET as ledgerGet } from "@/app/api/v1/stores/[storeId]/customers/[customerId]/ledger/route";
import { GET as invoicesGet } from "@/app/api/v1/stores/[storeId]/invoices/route";
import { GET as productsGet } from "@/app/api/v1/stores/[storeId]/products/route";
import { POST as cartCreatePost } from "@/app/api/v1/stores/[storeId]/carts/route";
import { POST as checkoutPost } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/checkout/route";
import { POST as commandPost } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/commands/route";
import { POST as quotePost } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/quote/route";
import type { CartSnapshot } from "@/application/cart";
import type { Invoice, Review } from "@/application/checkout";
import type { CustomerRecord } from "@/features/counter/api-client";
import {
  doCustomerNamesMatch,
  matchCustomerForCheckout,
  parseCheckoutVoiceCommand,
} from "@/intelligence/checkout-commands";
import { parseTranscript } from "@/intelligence/parser";
import { closeDatabase, database } from "@/infrastructure/db/connection.mts";

let activeTempDir: string | null = null;

function freshDb() {
  if (activeTempDir) {
    closeDatabase();
    rmSync(activeTempDir, { recursive: true, force: true });
    activeTempDir = null;
  }
  activeTempDir = mkdtempSync(join(tmpdir(), "verbl-m728-"));
  vi.stubEnv("DATABASE_PATH", join(activeTempDir, "store.db"));
  return database();
}

const jsonPost = (body: unknown) =>
  new Request("http://test/api", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const getReq = () => new Request("http://test/api", { method: "GET" });

async function newCart(storeId: string): Promise<string> {
  const res = await cartCreatePost(jsonPost({}), { params: Promise.resolve({ storeId }) });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function runVoice(storeId: string, cartId: string, expectedVersion: number, text: string, locale = "hi-IN") {
  const res = await commandPost(
    jsonPost({ commandId: randomUUID(), source: "voice", expectedVersion, text, locale }),
    { params: Promise.resolve({ storeId, cartId }) },
  );
  expect(res.status).toBe(200);
  return (await res.json()) as {
    cartVersion: number;
    cart: CartSnapshot;
    outcomes: { intent: string; status: string; reasonCode?: string }[];
    pendingClarifications: { id: string; reason: string }[];
    feedback: string;
  };
}

async function fetchQuote(
  storeId: string,
  cartId: string,
  expectedVersion: number,
  settlementKind: "CASH" | "DIGITAL" | "CREDIT",
  customerId?: string,
) {
  const res = await quotePost(
    jsonPost({ expectedVersion, settlementKind, ...(customerId ? { customerId } : {}) }),
    { params: Promise.resolve({ storeId, cartId }) },
  );
  expect(res.status).toBe(200);
  return (await res.json()) as Review;
}

async function getStock(storeId: string, sku: string): Promise<number> {
  const res = await productsGet(getReq(), { params: Promise.resolve({ storeId }) });
  const list = (await res.json()) as { sku: string; stockQty: number }[];
  const found = list.find((p) => p.sku === sku);
  if (!found) throw new Error(`Missing SKU ${sku} in ${storeId}`);
  return found.stockQty;
}

async function listCustomers(storeId: string): Promise<CustomerRecord[]> {
  const res = await customersGet(getReq(), { params: Promise.resolve({ storeId }) });
  expect(res.status).toBe(200);
  return (await res.json()) as CustomerRecord[];
}

afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
  if (activeTempDir) {
    rmSync(activeTempDir, { recursive: true, force: true });
    activeTempDir = null;
  }
});

describe("M7.2.8: transactional checkout scenarios A–G", () => {
  it("Scenario A: Hindi cash sale commits ₹1,060 once, deducts stock, and keeps idempotency", async () => {
    const db = freshDb();
    const s01Before = await getStock("sweets", "S01");
    const s03Before = await getStock("sweets", "S03");
    const cartId = await newCart("sweets");

    const c1 = await runVoice("sweets", cartId, 0, "एक किलो काजू कतली डाल दो।");
    const c2 = await runVoice("sweets", cartId, c1.cartVersion, "चार समोसे डाल दो।");
    const c3 = await runVoice("sweets", cartId, c2.cartVersion, "बिल बना दो।");
    expect(c3.outcomes[0]).toMatchObject({ intent: "PREPARE_CHECKOUT", status: "applied" });
    expect(c3.cart.totalMinor).toBe(106000);

    expect(parseCheckoutVoiceCommand("कैश में कर दो", { hasValidQuote: true })).toEqual({
      kind: "SELECT_SETTLEMENT",
      method: "CASH",
    });
    const quote = await fetchQuote("sweets", cartId, c3.cartVersion, "CASH");
    expect(quote.totalMinor).toBe(106000);

    expect(
      parseCheckoutVoiceCommand("कैश मिल गया।", { activeSettlement: "CASH", hasValidQuote: true }),
    ).toEqual({ kind: "ACKNOWLEDGE_PAYMENT", explicitMethod: "CASH" });
    expect(parseCheckoutVoiceCommand("बिल कन्फर्म कर दो।")).toEqual({ kind: "CONFIRM_SALE" });

    const reqKey = randomUUID();
    const body = {
      expectedVersion: quote.cartVersion,
      settlementKind: "CASH" as const,
      quoteFingerprint: quote.quoteFingerprint,
      confirmed: true,
      fundsReceived: true,
      requestKey: reqKey,
    };
    const commitRes = await checkoutPost(jsonPost(body), { params: Promise.resolve({ storeId: "sweets", cartId }) });
    expect(commitRes.status).toBe(200);
    const inv = (await commitRes.json()) as Invoice;
    expect(inv.totalMinor).toBe(106000);
    expect(inv.settlementKind).toBe("CASH");

    // Identical retry recovers original invoice without creating duplicate payments/invoices
    const retryRes = await checkoutPost(jsonPost(body), { params: Promise.resolve({ storeId: "sweets", cartId }) });
    expect(retryRes.status).toBe(200);
    expect(((await retryRes.json()) as Invoice).id).toBe(inv.id);

    expect(db.prepare("SELECT COUNT(*) FROM invoices WHERE store_id='sweets'").pluck().get()).toBe(1);
    expect(db.prepare("SELECT COUNT(*) FROM payments WHERE store_id='sweets' AND method='CASH'").pluck().get()).toBe(1);
    expect(db.prepare("SELECT COUNT(*) FROM ledger_entries WHERE store_id='sweets'").pluck().get()).toBe(0);
    expect(await getStock("sweets", "S01")).toBe(s01Before - 1000);
    expect(await getStock("sweets", "S03")).toBe(s03Before - 4);
  });

  it("Scenario B: Hindi digital/UPI sale commits ₹335 and deducts stock", async () => {
    const db = freshDb();
    const s08Before = await getStock("sweets", "S08");
    const s03Before = await getStock("sweets", "S03");
    const cartId = await newCart("sweets");

    const c1 = await runVoice("sweets", cartId, 0, "आधा किलो मिल्क केक डाल दो।");
    const c2 = await runVoice("sweets", cartId, c1.cartVersion, "चार समोसे डाल दो।");
    const c3 = await runVoice("sweets", cartId, c2.cartVersion, "बिल बना दो।");
    expect(c3.cart.totalMinor).toBe(33500);

    expect(parseCheckoutVoiceCommand("यूपीआई से कर दो।", { hasValidQuote: true })).toEqual({
      kind: "SELECT_SETTLEMENT",
      method: "DIGITAL",
    });
    const quote = await fetchQuote("sweets", cartId, c3.cartVersion, "DIGITAL");
    expect(quote.totalMinor).toBe(33500);

    expect(
      parseCheckoutVoiceCommand("यूपीआई हो गया।", { activeSettlement: "DIGITAL", hasValidQuote: true }),
    ).toEqual({ kind: "ACKNOWLEDGE_PAYMENT", explicitMethod: "DIGITAL" });
    expect(parseCheckoutVoiceCommand("बिल फाइनल कर दो।")).toEqual({ kind: "CONFIRM_SALE" });

    const commitRes = await checkoutPost(
      jsonPost({
        expectedVersion: quote.cartVersion,
        settlementKind: "DIGITAL",
        quoteFingerprint: quote.quoteFingerprint,
        confirmed: true,
        fundsReceived: true,
        requestKey: randomUUID(),
      }),
      { params: Promise.resolve({ storeId: "sweets", cartId }) },
    );
    expect(commitRes.status).toBe(200);
    const inv = (await commitRes.json()) as Invoice;
    expect(inv.totalMinor).toBe(33500);
    expect(inv.settlementKind).toBe("DIGITAL");

    expect(db.prepare("SELECT COUNT(*) FROM invoices WHERE store_id='sweets'").pluck().get()).toBe(1);
    expect(db.prepare("SELECT COUNT(*) FROM payments WHERE store_id='sweets' AND method='DIGITAL'").pluck().get()).toBe(1);
    expect(await getStock("sweets", "S08")).toBe(s08Before - 500);
    expect(await getStock("sweets", "S03")).toBe(s03Before - 4);
  });

  it("Scenario C: Hindi credit sale selects customer cross-script and records ₹1,000 unpaid credit", async () => {
    const db = freshDb();
    const cartId = await newCart("sweets");

    const c1 = await runVoice("sweets", cartId, 0, "एक किलो काजू कतली डाल दो।");
    const c2 = await runVoice("sweets", cartId, c1.cartVersion, "बिल बना दो।");

    expect(parseCheckoutVoiceCommand("उधार लिख दो।", { hasValidQuote: true })).toEqual({
      kind: "SELECT_SETTLEMENT",
      method: "CREDIT",
    });
    const custCmd = parseCheckoutVoiceCommand("ग्राहक का नाम रमेश है।");
    expect(custCmd).toEqual({ kind: "SELECT_CUSTOMER", query: "रमेश" });

    const customers = await listCustomers("sweets");
    const match = matchCustomerForCheckout("रमेश", customers);
    expect(match.kind).toBe("EXACT");
    if (match.kind !== "EXACT") throw new Error("Expected exact cross-script match for Ramesh");

    const quote = await fetchQuote("sweets", cartId, c2.cartVersion, "CREDIT", match.customer.id);
    expect(quote.totalMinor).toBe(100000);
    expect(quote.customerId).toBe(match.customer.id);

    expect(parseCheckoutVoiceCommand("बिल कन्फर्म कर दो।")).toEqual({ kind: "CONFIRM_SALE" });

    const commitRes = await checkoutPost(
      jsonPost({
        expectedVersion: quote.cartVersion,
        settlementKind: "CREDIT",
        customerId: match.customer.id,
        quoteFingerprint: quote.quoteFingerprint,
        confirmed: true,
        fundsReceived: false,
        requestKey: randomUUID(),
      }),
      { params: Promise.resolve({ storeId: "sweets", cartId }) },
    );
    expect(commitRes.status).toBe(200);
    const inv = (await commitRes.json()) as Invoice;
    expect(inv.totalMinor).toBe(100000);
    expect(inv.settlementKind).toBe("CREDIT");

    const ledgerRes = await ledgerGet(getReq(), {
      params: Promise.resolve({ storeId: "sweets", customerId: match.customer.id }),
    });
    const ledger = (await ledgerRes.json()) as { outstandingMinor: number };
    expect(ledger.outstandingMinor).toBe(100000);
    expect(db.prepare("SELECT COUNT(*) FROM payments WHERE store_id='sweets'").pluck().get()).toBe(0);
  });

  it("Scenario D: unknown spoken customer Robin creates one customer cleanly without cross-name confusion", async () => {
    freshDb();
    const cartId = await newCart("sweets");

    const c1 = await runVoice("sweets", cartId, 0, "Add two samosas", "en-IN");
    const c2 = await runVoice("sweets", cartId, c1.cartVersion, "Prepare the bill", "en-IN");
    expect(parseCheckoutVoiceCommand("Credit")).toEqual({ kind: "SELECT_SETTLEMENT", method: "CREDIT" });

    const findRobin = parseCheckoutVoiceCommand("Customer name Robin");
    expect(findRobin).toEqual({ kind: "SELECT_CUSTOMER", query: "robin" });
    const existing = await listCustomers("sweets");
    const matched = matchCustomerForCheckout("robin", existing);
    expect(matched).toEqual({ kind: "UNKNOWN", extractedName: "Robin" });

    // Conflicting name must NOT match pending name Robin
    const conflictCmd = parseCheckoutVoiceCommand("Create Amit", {
      awaitingCustomerCreationConfirmation: true,
    });
    expect(conflictCmd).toEqual({ kind: "CONFIRM_CREATE_CUSTOMER", targetName: "Amit" });
    expect(doCustomerNamesMatch("Amit", "Robin")).toBe(false);

    // Valid creation confirmation
    expect(
      parseCheckoutVoiceCommand("Create a new customer", { awaitingCustomerCreationConfirmation: true }),
    ).toEqual({ kind: "CONFIRM_CREATE_CUSTOMER" });

    const createdRes = await customersPost(jsonPost({ name: "Robin" }), {
      params: Promise.resolve({ storeId: "sweets" }),
    });
    expect(createdRes.status).toBe(201);
    const robin = (await createdRes.json()) as CustomerRecord;

    const quote = await fetchQuote("sweets", cartId, c2.cartVersion, "CREDIT", robin.id);
    expect(quote.totalMinor).toBe(3000);

    const commitRes = await checkoutPost(
      jsonPost({
        expectedVersion: quote.cartVersion,
        settlementKind: "CREDIT",
        customerId: robin.id,
        quoteFingerprint: quote.quoteFingerprint,
        confirmed: true,
        fundsReceived: false,
        requestKey: randomUUID(),
      }),
      { params: Promise.resolve({ storeId: "sweets", cartId }) },
    );
    expect(commitRes.status).toBe(200);
    expect(((await commitRes.json()) as Invoice).totalMinor).toBe(3000);

    const ledgerRes = await ledgerGet(getReq(), {
      params: Promise.resolve({ storeId: "sweets", customerId: robin.id }),
    });
    expect(((await ledgerRes.json()) as { outstandingMinor: number }).outstandingMinor).toBe(3000);
    expect((await listCustomers("sweets")).filter((c) => c.name === "Robin")).toHaveLength(1);
  });

  it("Scenario E: rejects negative, future, conditional, generic-yes, unacknowledged cash, and stale quotes", async () => {
    const db = freshDb();
    const s03Before = await getStock("sweets", "S03");
    const cartId = await newCart("sweets");

    const c1 = await runVoice("sweets", cartId, 0, "Add two samosas", "en-IN");
    const quote = await fetchQuote("sweets", cartId, c1.cartVersion, "CASH");

    expect(parseCheckoutVoiceCommand("कैश नहीं मिला।", { activeSettlement: "CASH", hasValidQuote: true })).toEqual({
      kind: "REVOKE_PAYMENT_OR_CONFIRMATION",
      reason: "payment_not_received",
    });
    expect(parseCheckoutVoiceCommand("बिल कन्फर्म मत करो।")).toEqual({
      kind: "REVOKE_PAYMENT_OR_CONFIRMATION",
      reason: "do_not_confirm",
    });
    expect(parseCheckoutVoiceCommand("Payment will arrive later.")).toEqual({
      kind: "REVOKE_PAYMENT_OR_CONFIRMATION",
      reason: "future_payment",
    });
    expect(parseCheckoutVoiceCommand("If payment arrives, confirm the sale.")).toEqual({
      kind: "REVOKE_PAYMENT_OR_CONFIRMATION",
      reason: "conditional_or_question",
    });
    expect(parseCheckoutVoiceCommand("Yes")).toEqual({ kind: "GENERIC_AFFIRMATIVE" });

    // Server MUST refuse cash commit with fundsReceived: false
    const unackRes = await checkoutPost(
      jsonPost({
        expectedVersion: quote.cartVersion,
        settlementKind: "CASH",
        quoteFingerprint: quote.quoteFingerprint,
        confirmed: true,
        fundsReceived: false,
        requestKey: randomUUID(),
      }),
      { params: Promise.resolve({ storeId: "sweets", cartId }) },
    );
    expect(unackRes.status).toBe(422);

    // Server MUST refuse stale quoteFingerprint
    const staleRes = await checkoutPost(
      jsonPost({
        expectedVersion: quote.cartVersion,
        settlementKind: "CASH",
        quoteFingerprint: "0".repeat(64),
        confirmed: true,
        fundsReceived: true,
        requestKey: randomUUID(),
      }),
      { params: Promise.resolve({ storeId: "sweets", cartId }) },
    );
    expect(staleRes.status).toBe(409);

    expect(db.prepare("SELECT COUNT(*) FROM invoices WHERE store_id='sweets'").pluck().get()).toBe(0);
    expect(db.prepare("SELECT COUNT(*) FROM ledger_entries WHERE store_id='sweets'").pluck().get()).toBe(0);
    expect(await getStock("sweets", "S03")).toBe(s03Before);
  });

  it("Scenario F: post-checkout lifecycle keeps committed invoice immutable and starts clean fresh bill", async () => {
    freshDb();
    const firstCart = await newCart("sweets");
    const c1 = await runVoice("sweets", firstCart, 0, "Add one samosa", "en-IN");
    const quote = await fetchQuote("sweets", firstCart, c1.cartVersion, "CASH");
    const commitRes = await checkoutPost(
      jsonPost({
        expectedVersion: quote.cartVersion,
        settlementKind: "CASH",
        quoteFingerprint: quote.quoteFingerprint,
        confirmed: true,
        fundsReceived: true,
        requestKey: randomUUID(),
      }),
      { params: Promise.resolve({ storeId: "sweets", cartId: firstCart }) },
    );
    expect(commitRes.status).toBe(200);
    const inv = (await commitRes.json()) as Invoice;

    expect(parseTranscript("Print receipt").clauses[0]?.kind).toBe("PRINT_INVOICE");
    expect(parseTranscript("Start a new bill").clauses[0]?.kind).toBe("START_NEW_BILL");

    const nextCart = await newCart("sweets");
    expect(nextCart).not.toBe(firstCart);
    const c2 = await runVoice("sweets", nextCart, 0, "Add two samosas", "en-IN");
    expect(c2.cart.totalMinor).toBe(3000);

    // Non-empty draft new bill is safely blocked pending confirmation instead of discarding items
    const discardGuard = await runVoice("sweets", nextCart, c2.cartVersion, "Start a new bill", "en-IN");
    expect(discardGuard.outcomes[0]).toMatchObject({
      intent: "START_NEW_BILL",
      reasonCode: "NON_EMPTY_DRAFT",
    });
    expect(discardGuard.cart.totalMinor).toBe(3000);

    // Committed invoice stays intact
    const invListRes = await invoicesGet(getReq(), { params: Promise.resolve({ storeId: "sweets" }) });
    const invList = (await invListRes.json()) as Invoice[];
    expect(invList).toHaveLength(1);
    expect(invList[0].id).toBe(inv.id);
    expect(invList[0].totalMinor).toBe(1500);
  });

  it("Scenario G: General Store uses the same checkout engine cleanly without cross-store writes", async () => {
    const db = freshDb();
    const sweetsBefore = await getStock("sweets", "S01");
    const riceBefore = await getStock("grocery", "G06");
    const goodDayBefore = await getStock("grocery", "G01");
    const cartId = await newCart("grocery");

    const c1 = await runVoice("grocery", cartId, 0, "Add one kilogram of Basmati Rice", "en-IN");
    const c2 = await runVoice("grocery", cartId, c1.cartVersion, "Add two 10 rupee Good Day packets", "en-IN");
    const c3 = await runVoice("grocery", cartId, c2.cartVersion, "Prepare the bill", "en-IN");
    expect(c3.cart.totalMinor).toBe(14000);

    expect(parseCheckoutVoiceCommand("Cash", { hasValidQuote: true })).toEqual({
      kind: "SELECT_SETTLEMENT",
      method: "CASH",
    });
    const quote = await fetchQuote("grocery", cartId, c3.cartVersion, "CASH");
    expect(quote.totalMinor).toBe(14000);

    expect(
      parseCheckoutVoiceCommand("कैश मिल गया", { activeSettlement: "CASH", hasValidQuote: true }),
    ).toEqual({ kind: "ACKNOWLEDGE_PAYMENT", explicitMethod: "CASH" });
    expect(parseCheckoutVoiceCommand("Confirm sale")).toEqual({ kind: "CONFIRM_SALE" });

    const commitRes = await checkoutPost(
      jsonPost({
        expectedVersion: quote.cartVersion,
        settlementKind: "CASH",
        quoteFingerprint: quote.quoteFingerprint,
        confirmed: true,
        fundsReceived: true,
        requestKey: randomUUID(),
      }),
      { params: Promise.resolve({ storeId: "grocery", cartId }) },
    );
    expect(commitRes.status).toBe(200);
    const inv = (await commitRes.json()) as Invoice;
    expect(inv.totalMinor).toBe(14000);

    expect(await getStock("grocery", "G06")).toBe(riceBefore - 1000);
    expect(await getStock("grocery", "G01")).toBe(goodDayBefore - 2);
    expect(await getStock("sweets", "S01")).toBe(sweetsBefore);
    expect(db.prepare("SELECT COUNT(*) FROM invoices WHERE store_id='sweets'").pluck().get()).toBe(0);
    expect(db.prepare("SELECT COUNT(*) FROM payments WHERE store_id='grocery' AND method='CASH'").pluck().get()).toBe(1);
  });
});
