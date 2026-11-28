import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, migrate } from "../../src/infrastructure/db/connection.mts";
import { seed } from "../../src/infrastructure/db/seed.mts";
import { accountsService } from "../../src/infrastructure/db/accounts-service";
import { cartService } from "../../src/infrastructure/db/cart-service";
import { checkoutService } from "../../src/infrastructure/db/checkout-service";
import { MAX_MONEY, MAX_QTY } from "../../src/domain/commerce";

describe("M2 account, inventory and store-day queries", () => {
  let dir: string, db: ReturnType<typeof openDatabase>;
  const store = "grocery",
    customer = "grocery-ramesh",
    variant = "grocery-G03";
  const repayment = {
    method: "DIGITAL",
    confirmed: true,
    requestKey: "repay",
    amountMinor: 20000,
  } as const;
  const adjustment = {
    confirmed: true,
    requestKey: "stock",
    deltaQty: -3,
    reason: "Damaged packets",
  } as const;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "verbl-accounts-"));
    db = openDatabase(join(dir, "store.db"));
    migrate(db);
    seed(db);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const accounts = () => accountsService(db);
  function sell(kind: "CASH" | "DIGITAL" | "CREDIT", qty = 10) {
    const carts = cartService(db),
      checkout = checkoutService(db);
    const cart = carts.create(store);
    carts.execute(store, cart.id, {
      commandId: "add",
      source: "touch",
      expectedVersion: 0,
      actions: [{ kind: "ADD_ITEM", variantId: variant, quantity: { value: qty, unit: "packet" } }],
    });
    const selection = { expectedVersion: 1, customerId: customer, settlementKind: kind };
    const quote = checkout.quote(store, cart.id, selection);
    return checkout.checkout(store, cart.id, {
      ...selection,
      quoteFingerprint: quote.quoteFingerprint,
      requestKey: cart.id,
      confirmed: true,
      fundsReceived: kind !== "CREDIT",
    });
  }

  it("DB19/20 posts partial and exact repayments once, keeping received funds distinct from sales", () => {
    sell("CREDIT");
    const service = accounts();
    expect(service.ledger(store, customer).outstandingMinor).toBe(50000);
    const payment = service.repay(store, customer, repayment);
    expect(payment).toMatchObject({
      amount_minor: 20000,
      invoice_id: null,
      customer_id: customer,
      purpose: "REPAYMENT",
      status: "CONFIRMED",
    });
    expect(service.ledger(store, customer).outstandingMinor).toBe(30000);
    expect(() => service.repay(store, customer, { ...repayment, amountMinor: 1 })).toThrow(/key/);
    expect(() =>
      service.repay(store, customer, { ...repayment, requestKey: "excess", amountMinor: 30001 }),
    ).toThrow(/exceeds/);
    service.repay(store, customer, {
      ...repayment,
      requestKey: "final",
      method: "CASH",
      amountMinor: 30000,
    });
    expect(service.repay(store, customer, repayment)).toEqual(payment);
    expect(service.ledger(store, customer)).toMatchObject({
      outstandingMinor: 0,
      entries: expect.any(Array),
    });
    expect(service.ledger(store, customer).entries).toHaveLength(3);
    expect(service.summary(store)).toMatchObject({
      invoiceCount: 1,
      grossSalesMinor: 50000,
      creditSalesMinor: 50000,
      repaymentsMinor: 50000,
      outstandingMinor: 0,
      digitalReceivedMinor: 20000,
      cashReceivedMinor: 30000,
    });
    expect(service.summary("sweets")).toMatchObject({
      invoiceCount: 0,
      outstandingMinor: 0,
      cashReceivedMinor: 0,
    });
  });

  it("rejects zero, negative, cross-store and unacknowledged repayments and rolls back an interrupted posting", () => {
    sell("CREDIT");
    const service = accounts();
    for (const amountMinor of [0, -1, 1.2, MAX_MONEY + 1])
      expect(() => service.repay(store, customer, { ...repayment, amountMinor })).toThrow();
    expect(() => service.repay("sweets", customer, repayment)).toThrow(/customer/i);
    expect(() => service.ledger("sweets", customer)).toThrow(/customer/i);
    db.exec(
      "CREATE TEMP TRIGGER interrupt AFTER INSERT ON ledger_entries BEGIN SELECT RAISE(ABORT,'interrupted'); END",
    );
    expect(() => service.repay(store, customer, repayment)).toThrow(/interrupted/);
    expect(service.ledger(store, customer).outstandingMinor).toBe(50000);
    expect(db.prepare("SELECT COUNT(*) FROM payments").pluck().get()).toBe(0);
    expect(
      db
        .prepare("SELECT COUNT(*) FROM operation_receipts WHERE operation='REPAYMENT'")
        .pluck()
        .get(),
    ).toBe(0);
  });

  it("DB20/21 adjusts canonical stock atomically and returns the original movement on retry", () => {
    const service = accounts();
    const movement = service.adjust(store, variant, adjustment);
    expect(movement).toMatchObject({
      delta_qty: -3,
      reason: "Damaged packets",
      balance_after: 37,
      kind: "ADJUSTMENT",
    });
    service.adjust(store, variant, {
      ...adjustment,
      requestKey: "delivery",
      deltaQty: 5,
      reason: "Delivery",
    });
    expect(service.adjust(store, variant, adjustment)).toEqual(movement);
    expect(() => service.adjust(store, variant, { ...adjustment, deltaQty: 1 })).toThrow(/key/);
    expect(() =>
      service.adjust(store, variant, { ...adjustment, requestKey: "excess", deltaQty: -43 }),
    ).toThrow(/range/);
    expect(() =>
      service.adjust(store, variant, { ...adjustment, requestKey: "overflow", deltaQty: MAX_QTY }),
    ).toThrow(/range/);
    expect(() => service.adjust("sweets", variant, adjustment)).toThrow(/variant/i);
    expect(
      db
        .prepare("SELECT SUM(delta_qty) FROM inventory_movements WHERE variant_id=?")
        .pluck()
        .get(variant),
    ).toBe(42);
    expect(
      db.prepare("SELECT stock_qty FROM product_variants WHERE id=?").pluck().get(variant),
    ).toBe(42);
    db.exec(
      "CREATE TEMP TRIGGER interrupt AFTER INSERT ON inventory_movements BEGIN SELECT RAISE(ABORT,'interrupted'); END",
    );
    expect(() => service.adjust(store, variant, { ...adjustment, requestKey: "retry" })).toThrow(
      /interrupted/,
    );
    expect(
      db.prepare("SELECT stock_qty FROM product_variants WHERE id=?").pluck().get(variant),
    ).toBe(42);
  });

  it("DB22 separates sales and receipts across Kolkata midnight with all-time outstanding credit", () => {
    const midnight = Date.parse("2026-11-27T18:30:00Z");
    const clock = vi.spyOn(Date, "now").mockReturnValue(midnight - 1);
    sell("CREDIT");
    clock.mockReturnValue(midnight);
    sell("CASH", 1);
    accounts().repay(store, customer, repayment);
    const yesterday = accounts().summary(store, "2026-11-27");
    const today = accounts().summary(store, "2026-11-28");
    expect(yesterday).toMatchObject({
      grossSalesMinor: 50000,
      creditSalesMinor: 50000,
      cashReceivedMinor: 0,
      digitalReceivedMinor: 0,
      invoiceCount: 1,
      businessDay: { end: midnight },
    });
    expect(today).toMatchObject({
      grossSalesMinor: 5000,
      cashReceivedMinor: 5000,
      digitalReceivedMinor: 20000,
      repaymentsMinor: 20000,
      outstandingMinor: 30000,
      invoiceCount: 1,
      businessDay: { start: midnight },
    });
  });

  it("checks report aggregate and credit limits with exact integer arithmetic", () => {
    db.prepare("UPDATE product_variants SET rate_minor=? WHERE id=?").run(MAX_MONEY, variant);
    sell("CREDIT", 1);
    expect(() => sell("CREDIT", 1)).toThrow(/monetary range/);
    sell("CASH", 1);
    expect(() => accounts().summary(store)).toThrow(/monetary range/);
    expect(accounts().ledger(store, customer).outstandingMinor).toBe(MAX_MONEY);
  });
});
