import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { beforeEach, afterEach, describe, expect, it } from "vitest";
import { actionRequest, requireBillableCart } from "../../src/application/cart";
import { cartService } from "../../src/infrastructure/db/cart-service";
import { migrate, openDatabase } from "../../src/infrastructure/db/connection.mts";
import { seed } from "../../src/infrastructure/db/seed.mts";

const quantity = (value: string | number, unit = "piece") => ({ value, unit });
const add = (id: string, value: string | number, unit = "piece") => ({
  kind: "ADD_ITEM",
  variantId: id,
  quantity: quantity(value, unit),
});
const pending = {
  kind: "PENDING_CLARIFICATION",
  reason: "AMBIGUOUS_SKU",
  proposal: { intent: "ADD_ITEM", phrase: "Good Day", quantity: quantity(2) },
  candidateIds: ["grocery-G01", "grocery-G02", "grocery-G03"],
};

describe("M2 cart commands on migrated SQLite", () => {
  let dir: string;
  let db: ReturnType<typeof openDatabase>;
  let service: ReturnType<typeof cartService>;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "verbl-cart-"));
    db = openDatabase(join(dir, "isolated.db"));
    migrate(db);
    seed(db);
    service = cartService(db);
  });
  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  function run(actions: unknown[], version: number, key: string = randomUUID(), store = "grocery") {
    return service.execute(
      store,
      store + "-draft",
      actionRequest.parse({ expectedVersion: version, commandId: key, actions }),
    );
  }
  const draft = () => service.snapshot("grocery", "grocery-draft");

  it("creates a server-identified open draft in the selected store", () => {
    const first = service.create("grocery");
    const second = service.create("grocery");
    expect(first).toMatchObject({
      status: "OPEN",
      version: 0,
      totalMinor: 0,
      currencyCode: "INR",
      currencyScale: 2,
    });
    expect(second.id).not.toBe(first.id);
    expect(() => service.snapshot("sweets", first.id)).toThrow(/not found/i);
    expect(() => service.create("absent")).toThrow(/not found/i);
  });

  it("DB03/06 persists the exact sweet order through reopen without reserving stock", () => {
    const order = run(
      [add("sweets-S01", "0.75", "kg"), add("sweets-S02", 500, "g"), add("sweets-S03", 6)],
      0,
      "sweet",
      "sweets",
    );
    db.close();
    db = openDatabase(join(dir, "isolated.db"));
    const restored = cartService(db).snapshot("sweets", "sweets-draft");
    expect(restored).toEqual(order.cart);
    expect(requireBillableCart(restored).totalMinor).toBe(104000);
    expect(
      restored.items.map((i) => [i.sku, i.qty_base, i.stockQty, i.lineTotalMinor]).sort(),
    ).toEqual([
      ["S01", 750, 10000, 75000],
      ["S02", 500, 15000, 20000],
      ["S03", 6, 100, 9000],
    ]);
    expect(
      db.prepare("SELECT count(*) FROM inventory_movements WHERE kind='SALE'").pluck().get(),
    ).toBe(0);
  });

  it("DB08 merges additions from different sources and recovers original outcomes with the latest snapshot", () => {
    const actions = [add("grocery-G01", 3)];
    const original = run(actions, 0, "same");
    const deliberate = service.execute(
      "grocery",
      "grocery-draft",
      actionRequest.parse({
        commandId: "another",
        expectedVersion: 1,
        source: "voice",
        actions,
      }),
    );
    expect(deliberate.cart.items).toHaveLength(1);
    expect(deliberate.cart.items[0]).toMatchObject({ id: original.cart.items[0].id, qty_base: 6 });
    expect(run(actions, 0, "same")).toMatchObject({
      outcomes: original.outcomes,
      cart: deliberate.cart,
      cartVersion: 2,
    });
    expect(() => run([add("grocery-G02", 3)], 0, "same")).toThrow(/different input/);
    expect(() => run(actions, 0, "stale")).toThrow(/current cart/);
    expect(db.prepare("SELECT count(*) FROM command_receipts").pluck().get()).toBe(2);
  });

  it("sets and increments checked quantities, removes and restores the exact line ID, and permits consecutive undo", () => {
    const lineId = run([add("grocery-G01", 3)], 0).cart.items[0].id;
    const set = { kind: "SET_QUANTITY", lineId, oldQuantity: quantity(2), quantity: quantity(8) };
    expect(() => run([set], 1)).toThrow(/previous quantity/);
    expect(run([{ ...set, oldQuantity: quantity(3) }], 1).cart.items[0].qty_base).toBe(8);
    expect(
      run([{ kind: "INCREMENT_QUANTITY", lineId, quantity: quantity(2) }], 2).cart.totalMinor,
    ).toBe(10000);
    expect(run([{ kind: "REMOVE_ITEM", lineId }], 3).cart.items).toEqual([]);
    for (const [index, amount] of [10, 8, 3].entries()) {
      expect(run([{ kind: "UNDO" }], 4 + index).cart.items[0]).toMatchObject({
        id: lineId,
        qty_base: amount,
      });
    }
    expect(run([{ kind: "UNDO" }], 7).cart.items).toEqual([]);
    expect(() => run([{ kind: "UNDO" }], 8)).toThrow(/no cart action/);
    expect(draft().version).toBe(8);
  });

  it("DB07/10 preserves mixed groups and reverses a variant choice back into the original pending clause", () => {
    const mixed = run([add("grocery-G04", 1), pending], 0);
    const clarificationId = mixed.cart.pending[0].id;
    expect(mixed.outcomes.map((o) => o.status)).toEqual(["applied", "ambiguous"]);
    expect(draft().pending).toEqual(mixed.cart.pending);
    expect(() => requireBillableCart(draft())).toThrow(/clarifications/);
    const choose = { kind: "RESOLVE_VARIANT", clarificationId, variantId: "grocery-G03" };
    expect(() => run([{ ...choose, variantId: "grocery-G04" }], 1)).toThrow(/candidate/);
    expect(run([choose], 1).cart).toMatchObject({ totalMinor: 11400, pending: [] });
    expect(run([{ kind: "UNDO" }], 2).cart).toMatchObject({
      items: mixed.cart.items,
      pending: mixed.cart.pending,
    });
    expect(run([{ kind: "UNDO" }], 3).cart).toMatchObject({
      items: [],
      pending: [],
      totalMinor: 0,
    });
  });

  it("targets explicit pending IDs and rejects candidates changed before selection", () => {
    const mixed = run([pending, { ...pending, reason: "UNKNOWN_PRODUCT", candidateIds: [] }], 0);
    const [first, second] = mixed.cart.pending;
    db.exec("UPDATE product_variants SET revision=revision+1 WHERE id='grocery-G01'");
    expect(() =>
      run([{ kind: "RESOLVE_VARIANT", clarificationId: first.id, variantId: "grocery-G01" }], 1),
    ).toThrow(/candidate changed/);
    const discarded = run([{ kind: "DISCARD_PENDING", clarificationId: first.id }], 1);
    expect(discarded.cart.pending.map((p) => p.id)).toEqual([second.id]);
    expect(discarded.cart.items).toEqual([]);
    expect(
      run([{ kind: "RESOLVE_VARIANT", clarificationId: second.id, variantId: "grocery-G02" }], 2)
        .cart,
    ).toMatchObject({ totalMinor: 4000, pending: [] });
  });

  it("DB02/09 scopes line and pending identifiers to a single cart and candidate references to its store", () => {
    const mixed = run([add("grocery-G01", 3), pending], 0);
    const other = service.create("grocery");
    for (const action of [
      { kind: "REMOVE_ITEM", lineId: mixed.cart.items[0].id },
      { kind: "DISCARD_PENDING", clarificationId: mixed.cart.pending[0].id },
    ]) {
      expect(() =>
        service.execute(
          "grocery",
          other.id,
          actionRequest.parse({
            commandId: "wrong-cart",
            expectedVersion: 0,
            actions: [action],
          }),
        ),
      ).toThrow(/not found/);
    }
    expect(() => run([add("sweets-S01", 1, "g")], 1)).toThrow(/not found/);
    expect(() => run([{ ...pending, candidateIds: ["grocery-G02", "sweets-S01"] }], 1)).toThrow(
      /not found/,
    );
    expect(draft()).toEqual(mixed.cart);
  });

  it("rolls back prior clauses and the receipt if a later structured edit fails", () => {
    expect(() => run([pending, add("grocery-G01", 101)], 0, "retry")).toThrow(/stock/);
    expect(draft()).toMatchObject({ version: 0, items: [], pending: [] });
    expect(db.prepare("SELECT count(*) FROM command_receipts").pluck().get()).toBe(0);
    expect(db.prepare("SELECT count(*) FROM cart_actions").pluck().get()).toBe(0);
    expect(run([add("grocery-G01", 100)], 0, "retry").cartVersion).toBe(1);
  });

  it("allows removal of archived and overpriced lines from invalidated drafts", () => {
    const original = run([add("grocery-G01", 3), add("grocery-G02", 2)], 0).cart;
    db.exec("UPDATE products SET active=0 WHERE store_id='grocery' AND name='Good Day'");
    db.exec("UPDATE product_variants SET rate_minor=1000000000000 WHERE id='grocery-G01'");
    expect(draft().totalMinor).toBeNull();
    expect(() => requireBillableCart(draft())).toThrow(/inactive/);
    const removed = run(
      original.items.map((line) => ({ kind: "REMOVE_ITEM", lineId: line.id })),
      1,
    );
    expect(removed.cart).toMatchObject({ totalMinor: 0, items: [] });
    expect(() => run([{ kind: "UNDO" }], 2)).toThrow(/inactive/);
    expect(draft()).toEqual(removed.cart);
  });

  it("closes a cancelled draft once, retaining its receipt and leaving financial records untouched", () => {
    const mixed = run([add("grocery-G01", 3), pending], 0);
    const cancel = [{ kind: "CANCEL_CART" }];
    const closed = run(cancel, 1, "cancel");
    expect(closed.cart).toMatchObject({ status: "CANCELLED", version: 2, pending: [] });
    expect(run(cancel, 1, "cancel")).toEqual(closed);
    expect(() => run([{ kind: "UNDO" }], 2)).toThrow(/must be open/);
    expect(closed.cart.items).toEqual(mixed.cart.items);
    expect(db.prepare("SELECT count(*) FROM invoices").pluck().get()).toBe(0);
  });

  it("rejects client prices, mixed undo, excessive clauses and duplicate clause indexes", () => {
    const invalid = [
      [{ ...add("grocery-G01", 1), rateMinor: 0 }],
      [pending, { kind: "UNDO" }],
      Array.from({ length: 13 }, () => add("grocery-G01", 1)),
      [
        { ...pending, clauseIndex: 1 },
        { ...pending, clauseIndex: 1 },
      ],
    ];
    for (const actions of invalid) {
      expect(
        actionRequest.safeParse({ commandId: "bad", expectedVersion: 0, actions }).success,
      ).toBe(false);
    }
  });
});
