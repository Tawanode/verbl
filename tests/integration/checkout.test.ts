import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fork, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkoutRequest, quoteRequest, type QuoteRequest } from "../../src/application/checkout";
import { cartService } from "../../src/infrastructure/db/cart-service";
import { checkoutService } from "../../src/infrastructure/db/checkout-service";
import { migrate, openDatabase } from "../../src/infrastructure/db/connection.mts";
import { seed } from "../../src/infrastructure/db/seed.mts";

function nextMessage(child: ChildProcess): Promise<unknown> {
  return new Promise((resolve, reject) => {
    function cleanup() {
      child.off("exit", exit);
      child.off("error", fail);
      child.off("message", message);
    }
    function message(value: unknown) {
      cleanup();
      resolve(value);
    }
    function fail(error: Error) {
      cleanup();
      reject(error);
    }
    function exit(code: number | null) {
      fail(new Error("Checkout worker exited early: " + code));
    }
    child.once("message", message);
    child.once("exit", exit);
    child.once("error", fail);
  });
}

describe("M2 confirmed checkout", () => {
  let dir: string, filename: string;
  let db: ReturnType<typeof openDatabase>, service: ReturnType<typeof checkoutService>;
  const store = "sweets",
    cartId = "sweets-draft";
  const cash = { expectedVersion: 1, settlementKind: "CASH" } as const;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "verbl-checkout-"));
    filename = join(dir, "store.db");
    db = openDatabase(filename);
    migrate(db);
    seed(db);
    service = checkoutService(db);
  });
  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const draftCart = (variants: [string, number, string][], cart = cartId, profile = store) =>
    cartService(db).execute(profile, cart, {
      expectedVersion: 0,
      commandId: "add-items",
      source: "touch",
      actions: variants.map(([variantId, value, unit]) => ({
        kind: "ADD_ITEM",
        variantId,
        quantity: { value, unit },
      })),
    });
  function confirmBody(input: QuoteRequest = cash, cart = cartId, profile = store) {
    const review = service.quote(profile, cart, input);
    return {
      ...input,
      quoteFingerprint: review.quoteFingerprint,
      confirmed: true,
      fundsReceived: input.settlementKind !== "CREDIT",
      requestKey: "sale-" + cart,
    };
  }
  const scalar = (sql: string) => db.prepare(sql).pluck().get();
  function financialState() {
    return {
      invoices: scalar("SELECT COUNT(*) FROM invoices"),
      items: scalar("SELECT COUNT(*) FROM invoice_items"),
      movements: scalar("SELECT COUNT(*) FROM inventory_movements WHERE kind='SALE'"),
      payments: scalar("SELECT COUNT(*) FROM payments"),
      credits: scalar("SELECT COUNT(*) FROM ledger_entries"),
      receipts: scalar("SELECT COUNT(*) FROM operation_receipts"),
      next: scalar("SELECT next_number FROM invoice_sequences WHERE store_id='sweets'"),
      draft: db.prepare("SELECT * FROM carts WHERE id=?").get(cartId),
      lines: db.prepare("SELECT * FROM cart_items ORDER BY id").all(),
      stocks: db.prepare("SELECT id,stock_qty,revision FROM product_variants ORDER BY id").all(),
    };
  }
  it("DB03/12/21 prepares the 104000-paise sweet bill read-only, then commits every sale record", () => {
    draftCart([
      ["sweets-S01", 750, "g"],
      ["sweets-S02", 500, "g"],
      ["sweets-S03", 6, "piece"],
    ]);
    const before = financialState();
    const review = service.quote(store, cartId, cash);
    expect(review.totalMinor).toBe(104000);
    expect(review.items.map((i) => i.lineTotalMinor).sort((a, b) => a - b)).toEqual([
      9000, 20000, 75000,
    ]);
    expect(financialState()).toEqual(before);
    const invoice = service.checkout(store, cartId, confirmBody());
    expect(invoice).toMatchObject({
      invoiceNumber: "VBL-000001",
      totalMinor: 104000,
      currencyCode: "INR",
      currencyScale: 2,
      creditEntry: null,
      payments: [{ amountMinor: 104000, method: "CASH", status: "CONFIRMED" }],
    });
    expect(
      db
        .prepare(
          `SELECT m.variant_id AS sku,m.delta_qty AS delta,m.balance_after AS balance
      FROM inventory_movements m JOIN invoice_items i ON i.store_id=m.store_id AND i.id=m.invoice_item_id
      AND i.variant_id=m.variant_id AND i.qty_base=-m.delta_qty WHERE i.invoice_id=? ORDER BY m.variant_id`,
        )
        .all(invoice.id),
    ).toEqual([
      { sku: "sweets-S01", delta: -750, balance: 9250 },
      { sku: "sweets-S02", delta: -500, balance: 14500 },
      { sku: "sweets-S03", delta: -6, balance: 94 },
    ]);
    expect(
      scalar(`SELECT COUNT(*) FROM product_variants v WHERE stock_qty !=
      (SELECT SUM(delta_qty) FROM inventory_movements WHERE store_id=v.store_id AND variant_id=v.id)`),
    ).toBe(0);
    expect(financialState()).toMatchObject({
      invoices: 1,
      items: 3,
      movements: 3,
      payments: 1,
      credits: 0,
      receipts: 1,
      next: 2,
      draft: { status: "CHECKED_OUT", version: 2 },
    });
  });

  it("DB07 rejects empty carts and unresolved proposals including mixed valid lines", () => {
    expect(() => service.quote(store, cartId, { ...cash, expectedVersion: 0 })).toThrow(
      expect.objectContaining({ code: "EMPTY_CART" }),
    );
    cartService(db).execute(store, cartId, {
      commandId: "pick",
      source: "touch",
      expectedVersion: 0,
      actions: [
        { kind: "ADD_ITEM", variantId: "sweets-S03", quantity: { value: 1, unit: "piece" } },
        {
          kind: "PENDING_CLARIFICATION",
          reason: "UNKNOWN_PRODUCT",
          proposal: { intent: "ADD_ITEM", phrase: "unknown" },
          candidateIds: [],
        },
      ],
    });
    expect(() => service.quote(store, cartId, cash)).toThrow(
      expect.objectContaining({ code: "PENDING_CLARIFICATIONS" }),
    );
    expect(scalar("SELECT COUNT(*) FROM invoices")).toBe(0);
  });

  it("DB11 compares all visible review inputs, including rate, cart, customer and payment changes", () => {
    draftCart([["sweets-S03", 1, "piece"]]);
    const body = confirmBody({ ...cash, customerId: "sweets-ramesh" });
    expect(() => service.checkout(store, cartId, { ...body, settlementKind: "DIGITAL" })).toThrow(
      expect.objectContaining({ code: "STALE_QUOTE" }),
    );
    db.exec("UPDATE customers SET name='Changed' WHERE id='sweets-ramesh'");
    expect(() => service.checkout(store, cartId, body)).toThrow(
      expect.objectContaining({ code: "STALE_QUOTE" }),
    );
    const refreshed = confirmBody();
    db.exec("UPDATE product_variants SET rate_minor=1800 WHERE id='sweets-S03'");
    expect(() => service.checkout(store, cartId, refreshed)).toThrow(
      expect.objectContaining({ code: "STALE_QUOTE" }),
    );
    const updated = confirmBody();
    cartService(db).execute(store, cartId, {
      commandId: "quantity",
      expectedVersion: 1,
      source: "touch",
      actions: [
        { kind: "ADD_ITEM", variantId: "sweets-S03", quantity: { value: 1, unit: "piece" } },
      ],
    });
    expect(() => service.checkout(store, cartId, updated)).toThrow(
      expect.objectContaining({ code: "STALE_VERSION" }),
    );
    expect(scalar("SELECT COUNT(*) FROM invoices")).toBe(0);
  });

  it.each(["CASH", "DIGITAL"] as const)(
    "DB12/25 requires explicit sale and %s receipt acknowledgements",
    (method) => {
      draftCart([["sweets-S03", 1, "piece"]]);
      const body = confirmBody({ ...cash, settlementKind: method });
      const before = financialState();
      expect(() => service.checkout(store, cartId, { ...body, confirmed: false })).toThrow(
        expect.objectContaining({ code: "CONFIRMATION_REQUIRED" }),
      );
      expect(() => service.checkout(store, cartId, { ...body, fundsReceived: false })).toThrow(
        expect.objectContaining({ code: "FUNDS_NOT_CONFIRMED" }),
      );
      expect(financialState()).toEqual(before);
      expect(service.checkout(store, cartId, body).payments).toMatchObject([
        { method, amountMinor: 1500, status: "CONFIRMED" },
      ]);
    },
  );

  it("DB13 posts grocery credit against the selected store customer and price-point SKU only", () => {
    const grocery = "grocery",
      draft = "grocery-draft";
    draftCart([["grocery-G03", 10, "piece"]], draft, grocery);
    const credit = { expectedVersion: 1, settlementKind: "CREDIT" } as const;
    expect(() => service.quote(grocery, draft, credit)).toThrow(
      expect.objectContaining({ code: "INVALID_CREDIT" }),
    );
    expect(() => service.quote(grocery, draft, { ...credit, customerId: "sweets-ramesh" })).toThrow(
      expect.objectContaining({ code: "INVALID_CUSTOMER" }),
    );
    const body = confirmBody({ ...credit, customerId: "grocery-ramesh" }, draft, grocery);
    const sale = service.checkout(grocery, draft, body);
    expect(sale).toMatchObject({
      totalMinor: 50000,
      settlementKind: "CREDIT",
      customerId: "grocery-ramesh",
      customerName: "Ramesh",
      items: [{ variantId: "grocery-G03", sku: "G03", qtyBase: 10, rateMinor: 5000 }],
      payments: [],
      creditEntry: { kind: "CREDIT_SALE", amountMinor: 50000 },
    });
    expect(service.invoices(store)).toEqual([]);
    expect(() => service.invoice(store, sale.id)).toThrow(expect.objectContaining({ status: 404 }));
    expect(scalar("SELECT stock_qty FROM product_variants WHERE id='grocery-G01'")).toBe(100);
  });

  it("DB14/15/18 recovers the original immutable invoice after catalogue edits, rejects changed retries", () => {
    draftCart([["sweets-S03", 3, "piece"]]);
    const body = confirmBody(),
      sale = service.checkout(store, cartId, body);
    db.exec("UPDATE product_variants SET label='Different',rate_minor=50 WHERE id='sweets-S03'");
    db.exec("UPDATE products SET name='Renamed' WHERE store_id='sweets'");
    expect(service.invoice(store, sale.id)).toEqual(sale);
    expect(service.checkout(store, cartId, body)).toEqual(sale);
    expect(() => service.checkout(store, cartId, { ...body, settlementKind: "DIGITAL" })).toThrow(
      expect.objectContaining({ code: "KEY_CONFLICT" }),
    );
    expect(() => service.checkout(store, cartId, { ...body, requestKey: "other" })).toThrow(
      expect.objectContaining({ status: 409 }),
    );
    expect(scalar("SELECT COUNT(*) FROM inventory_movements WHERE kind='SALE'")).toBe(1);
    expect(service.invoices(store)).toMatchObject([{ id: sale.id, totalMinor: 4500 }]);
  });

  it.each(["invoices", "inventory_movements", "payments", "operation_receipts"])(
    "DB16 rolls back every write after an injected failure on %s",
    (table) => {
      draftCart([["sweets-S03", 1, "piece"]]);
      const body = confirmBody(),
        before = financialState();
      db.exec(
        `CREATE TEMP TRIGGER fail_write AFTER INSERT ON ${table} BEGIN SELECT RAISE(ABORT,'controlled failure'); END`,
      );
      expect(() => service.checkout(store, cartId, body)).toThrow(/controlled failure/);
      expect(financialState()).toEqual(before);
      db.exec("DROP TRIGGER fail_write");
      expect(service.checkout(store, cartId, body).invoiceNumber).toBe("VBL-000001");
    },
  );

  it("DB17 concurrent processes compete for the same remaining units", async () => {
    const other = cartService(db).create(store).id;
    const contenders = [cartId, other].map((cart) => {
      draftCart([["sweets-S03", 100, "piece"]], cart);
      return { cart, body: confirmBody(cash, cart) };
    });
    const children = contenders.map(({ cart, body }) =>
      fork(
        join(process.cwd(), "tests/integration/checkout-worker.ts"),
        [filename, cart, JSON.stringify(body)],
        {
          execArgv: ["--import", "./tests/integration/checkout-loader.mjs"],
        },
      ),
    );
    try {
      expect(await Promise.all(children.map(nextMessage))).toEqual(["ready", "ready"]);
      const replies = children.map(nextMessage);
      children.forEach((child) => child.send("confirm"));
      expect((await Promise.all(replies)).sort()).toEqual(["INSUFFICIENT_STOCK", "VBL-000001"]);
      expect(scalar("SELECT stock_qty FROM product_variants WHERE id='sweets-S03'")).toBe(0);
      expect(scalar("SELECT COUNT(*) FROM inventory_movements WHERE kind='SALE'")).toBe(1);
      expect(scalar("SELECT COUNT(*) FROM carts WHERE store_id='sweets' AND status='OPEN'")).toBe(
        1,
      );
    } finally {
      await Promise.all(
        children.map((child) => {
          if (child.exitCode !== null || child.signalCode !== null) return;
          return new Promise<void>((resolve) => {
            child.once("exit", () => resolve());
            if (child.connected) child.kill();
          });
        }),
      );
    }
  }, 30000);

  it("rejects client-supplied totals and supports a zero-total cash sale without a fabricated payment", () => {
    draftCart([["sweets-S03", 1, "piece"]]);
    db.exec("UPDATE product_variants SET rate_minor=0 WHERE id='sweets-S03'");
    const body = confirmBody();
    expect(quoteRequest.safeParse({ ...cash, rateMinor: 10 }).success).toBe(false);
    expect(checkoutRequest.safeParse({ ...body, totalMinor: 1 }).success).toBe(false);
    expect(() =>
      service.quote(store, cartId, {
        ...cash,
        settlementKind: "CREDIT",
        customerId: "sweets-ramesh",
      }),
    ).toThrow(expect.objectContaining({ code: "INVALID_CREDIT" }));
    expect(service.checkout(store, cartId, body)).toMatchObject({
      totalMinor: 0,
      payments: [],
      creditEntry: null,
    });
  });
});
