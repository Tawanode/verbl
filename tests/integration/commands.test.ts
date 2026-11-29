import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as commands } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/commands/route";
import { POST as quote } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/quote/route";
import type { CartSnapshot } from "@/application/cart";
import type { Outcome } from "@/application/cart-contracts";
import { cartService } from "@/infrastructure/db/cart-service";
import { closeDatabase, database } from "@/infrastructure/db/connection.mts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "verbl-commands-"));
  vi.stubEnv("DATABASE_PATH", join(dir, "store.db"));
});
afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

type Store = "sweets" | "grocery";
function context(storeId: Store, cartId = storeId + "-draft") {
  return { params: Promise.resolve({ storeId, cartId }) };
}
function post(body: unknown) {
  return new Request("http://localhost/api/v1", { method: "POST", body: JSON.stringify(body) });
}
function snapshot(store: Store, cartId = store + "-draft") {
  return cartService(database()).snapshot(store, cartId);
}
function input(text: string, expectedVersion: number) {
  return { text, expectedVersion, commandId: randomUUID(), source: "text", locale: "en-IN" };
}
interface Result {
  cartVersion: number;
  cart: CartSnapshot;
  outcomes: Outcome[];
  pendingClarifications: CartSnapshot["pending"];
  feedback: string;
}
async function say(store: Store, text: string, options: Record<string, unknown> = {}) {
  const body = { ...input(text, snapshot(store).version), ...options };
  const response = await commands(post(body), context(store));
  const data: Result = await response.json();
  expect(response.status, JSON.stringify(data)).toBe(200);
  expect(data).toMatchObject({ commandId: body.commandId, feedback: expect.any(String) });
  expect(data.feedback.trim().length).toBeGreaterThan(0);
  const persisted = snapshot(store);
  expect(data.cart).toEqual(persisted);
  expect(data.cartVersion).toBe(persisted.version);
  expect(data.pendingClarifications).toEqual(persisted.pending);
  return data;
}

// Inputs include acceptance examples and unseen combinations of order, spelling,
// script, punctuation, aliases, decimals and units with independently set totals.
const additions: [string, Store, string, string, number, number][] = [
  ["V-T01", "sweets", "ek kilo kaju katli", "S01", 1000, 100000],
  ["V-T02", "sweets", "adha kilo motichoor laddu", "S02", 500, 20000],
  ["V-T04", "sweets", "one and a half litres lassi", "S19", 1500, 15000],
  ["V-T05", "sweets", "आधा किलो मोतीचूर लड्डू", "S02", 500, 20000],
  ["V-T06", "sweets", "७५० ग्राम काजू कतली", "S01", 750, 75000],
  ["V-T07", "sweets", "paav kilo jalebi", "S06", 250, 7500],
  ["V-T08", "grocery", "dhai kilo chawal", "G06", 2500, 30000],
  ["V-T09", "grocery", "do Good Day das wale", "G01", 2, 2000],
  ["X01", "sweets", "two pieces samosa", "S03", 2, 3000],
  ["X02", "sweets", "दो समोसे", "S03", 2, 3000],
  ["X03", "grocery", "  TWO   GOOD DAY 50 wale  ", "G03", 2, 10000],
  ["X04", "sweets", "0.75 kg Kaju Katli", "S01", 750, 75000],
  ["X05", "sweets", "dedh litre lassi", "S19", 1500, 15000],
  ["X06", "sweets", "sava kilo jalebi", "S06", 1250, 37500],
  ["X07", "sweets", "pauna kilo jalebi", "S06", 750, 22500],
  ["X08", "grocery", "sawa teen kilo rice", "G06", 3250, 39000],
  ["X09", "grocery", "ek kilo cheeni", "G08", 1000, 4500],
  ["X10", "grocery", "two detergent packets", "G20", 2, 10000],
  ["X11", "grocery", "two Parle-G 5 wale", "G09", 2, 1000],
  ["X12", "grocery", "one litre milk", "G19", 1000, 6000],
  ["X13", "grocery", "500 ml milk", "G19", 500, 3000],
  ["X14", "grocery", "one and a quarter kilo rice", "G06", 1250, 15000],
  ["X22", "grocery", "one gram rice", "G06", 1, 12],
  ["X23", "sweets", "999 grams Motichoor Laddu", "S02", 999, 39960],
  ["mixed script", "grocery", "Please add २.५ litres तेल!", "G07", 2500, 40000],
  ["product first", "sweets", "Kaju Katli ३२५ grams please", "S01", 325, 32500],
  ["selector", "grocery", "add three Maggi atthais wale", "G05", 3, 8400],
  ["exact SKU", "grocery", "add two G03", "G03", 2, 10000],
  ["compound", "sweets", "add three quarters litre lassi", "S19", 750, 7500],
];
it.each(additions)("%s bills the exact SKU and quantity for %s / %s", async (_id, store, text, sku, qty, total) => {
  const result = await say(store, text);
  expect(result.outcomes).toMatchObject([{ intent: "ADD_ITEM", status: "applied" }]);
  expect(result.cart).toMatchObject({
    version: 1, totalMinor: total, pending: [],
    items: [{ variant_id: store + "-" + sku, qty_base: qty, lineTotalMinor: total }],
  });
  expect(result.cart.items).toHaveLength(1);
});

it("V-T03, V-T15–16 applies increment and absolute changes to a named line; one group undoes both clauses", async () => {
  const added = await say("sweets", "750 gram kaju katli aur chhe samose");
  expect(added.cart.totalMinor).toBe(84000);
  expect(added.outcomes).toMatchObject([
    { clauseIndex: 0, affectedVariantIds: ["sweets-S01"] },
    { clauseIndex: 1, affectedVariantIds: ["sweets-S03"] },
  ]);
  expect((await say("sweets", "samose chaar kar do")).cart.totalMinor).toBe(81000);
  const changed = await say("sweets", "do samose aur daal do aur kaju katli hatao");
  expect(changed.outcomes).toMatchObject([
    { intent: "INCREMENT_QUANTITY", status: "applied" }, { intent: "REMOVE_ITEM", status: "applied" },
  ]);
  expect(changed.cart).toMatchObject({ version: 3, items: [{ qty_base: 6 }], totalMinor: 9000 });
  expect((await say("sweets", "pichla hatao")).cart.totalMinor).toBe(81000);
});

it("V-T10–11 and V-T36 reconstruct pending quantity and candidates after reopening SQLite", async () => {
  const first = await say("grocery", "do Good Day");
  const pending = first.pendingClarifications[0];
  expect(first.outcomes).toMatchObject([{ status: "ambiguous", reasonCode: "AMBIGUOUS_SKU", clarificationId: pending.id }]);
  expect(pending.candidateIds.slice().sort()).toEqual(["grocery-G01", "grocery-G02", "grocery-G03"]);
  expect(first.cart).toMatchObject({ items: [], totalMinor: 0 });
  closeDatabase();
  expect(snapshot("grocery").pending).toEqual(first.pendingClarifications);
  const selected = await say("grocery", "pachaas wala", { source: "voice", locale: "hi-IN" });
  expect(selected.outcomes).toMatchObject([{ intent: "RESOLVE_VARIANT", clarificationId: pending.id, status: "applied" }]);
  expect(selected.cart).toMatchObject({ pending: [], totalMinor: 10000, items: [{ variant_id: "grocery-G03", qty_base: 2 }] });
});

it("V-T12 and X38 require a single compatible pending target", async () => {
  await say("grocery", "two Good Day and three Parle-G");
  const uncertain = await say("grocery", "pachaas wala");
  expect(uncertain.outcomes[0].status).not.toBe("applied");
  expect(uncertain.cart.items).toEqual([]);
  expect(uncertain.pendingClarifications).toHaveLength(2);
  const named = await say("grocery", "Good Day pachaas wala");
  expect(named.cart).toMatchObject({ items: [{ variant_id: "grocery-G03", qty_base: 2 }], totalMinor: 10000 });
  expect(named.cart.pending).toHaveLength(1);
});

it("V-T13–14 validates the old quantity and requires a unique cart line for a family edit", async () => {
  await say("grocery", "three Maggi chaudah wale");
  expect((await say("grocery", "Maggi teen nahi chaar kar do")).cart.totalMinor).toBe(5600);
  const mismatch = await commands(post(input("Maggi teen nahi paanch kar do", 2)), context("grocery"));
  expect([200, 409, 422]).toContain(mismatch.status);
  expect(snapshot("grocery").items[0].qty_base).toBe(4);
  await say("grocery", "two Maggi atthais wale");
  const ambiguous = await say("grocery", "Maggi chaar kar do");
  expect(ambiguous.cart.totalMinor).toBe(11200);
  expect(ambiguous.outcomes[0].reasonCode).toBe("AMBIGUOUS_TARGET");
});

it("V-T17–18 and V-T24 remove the selected line and restore its exact quantity on undo", async () => {
  const basket = await say("grocery", "do Good Day pachaas wale aur ek litre tel");
  expect(basket.cart.totalMinor).toBe(26000);
  expect(basket.outcomes).toHaveLength(2);
  const removed = await say("grocery", "oil hatao");
  expect(removed.cart.items).toHaveLength(1);
  expect(removed.cart.totalMinor).toBe(10000);
  const undone = await say("grocery", "undo");
  expect(undone.cart.items).toMatchObject(
    basket.cart.items.map(({ id, variant_id, qty_base, lineTotalMinor }) => ({
      id,
      variant_id,
      qty_base,
      lineTotalMinor,
    })),
  );
  expect(undone.cart.totalMinor).toBe(26000);
});

it("V-T19/25/31 and X37 persist partial results, block review, discard, and undo discard", async () => {
  const group = await say("sweets", "two samose and one moon pebble 50 wale");
  expect(group.outcomes).toMatchObject([
    { clauseIndex: 0, status: "applied" }, { clauseIndex: 1, reasonCode: "UNKNOWN_PRODUCT" },
  ]);
  expect(group.cart).toMatchObject({ totalMinor: 3000, version: 1, pending: [{ candidateIds: [] }] });
  expect(database().prepare("SELECT COUNT(*) FROM product_variants").pluck().get()).toBe(40);
  const review = await commands(post(input("bill banao", 1)), context("sweets"));
  const body = await review.json();
  expect(JSON.stringify(body)).toMatch(/PENDING_CLARIFICATIONS/);
  const blocked = await quote(post({ expectedVersion: snapshot("sweets").version, settlementKind: "CASH" }), context("sweets"));
  expect(blocked.status).toBe(409);
  expect(await blocked.json()).toMatchObject({ error: { code: "PENDING_CLARIFICATIONS" } });
  expect((await say("sweets", "discard pending")).cart).toMatchObject({ pending: [], totalMinor: 3000 });
  expect((await say("sweets", "undo")).cart.pending).toEqual(group.cart.pending);
});

const declined: [string, Store, string][] = [
  ["V-T20", "sweets", "500 gram samosa"],
  ["V-T21", "grocery", "half packet Good Day das wale"],
  ["V-T22", "grocery", "zero kilo chawal"],
  ["V-T22 negative", "sweets", "add -2 samose"],
  ["V-T23", "grocery", "0.0001 kg rice"],
  ["X15", "sweets", "Kaju Katli"],
  ["X16", "sweets", "two Kaju Katli"],
  ["X19", "grocery", "two Good Day 99 wale"],
  ["X20", "grocery", "one kg Good Day 10 wale"],
  ["X21", "grocery", "two boxes of Good Day das wale"],
  ["X24", "sweets", "two samose at zero rupees"],
  ["X26", "sweets", "good morning everyone"],
  ["X30", "sweets", "99999999999999999999999999 samose"],
  ["X32", "sweets", "1.5 pieces samosa"],
  ["X33", "sweets", "undo"],
  ["X35", "sweets", "remove samosa"],
  ["X36", "grocery", "Maggi chaar kar do"],
  ["V-T37 stock", "sweets", "101 samose"],
  ["negation", "sweets", "do not add two samose"],
  ["out of scope", "grocery", "pay the bill using cash"],
];
it.each(declined)("%s prevents a charge for %s / %s", async (_id, store, text) => {
  const response = await commands(post(input(text, 0)), context(store));
  const data = await response.json();
  if (response.ok) expect(data.outcomes).toEqual([expect.objectContaining({ status: expect.stringMatching(/^(ambiguous|rejected)$/) })]);
  else {
    expect([404, 409, 422]).toContain(response.status);
    expect(data).toMatchObject({ error: { code: expect.any(String), message: expect.any(String) } });
  }
  expect(snapshot(store)).toMatchObject({ items: [], totalMinor: 0 });
  expect(database().prepare("SELECT COUNT(*) FROM invoices").pluck().get()).toBe(0);
});

it("V-T26–29 persist receipt identity and diagnostics while allowing intentional repetitions", async () => {
  const original = input("two samose", 0);
  const first = await say("sweets", original.text, original);
  const second = await say("sweets", original.text);
  expect(second.cart).toMatchObject({ version: 2, totalMinor: 6000 });
  closeDatabase();
  const replay = await say("sweets", original.text, original);
  expect(replay.outcomes).toEqual(first.outcomes);
  expect(replay.cart).toEqual(second.cart);
  for (const [body, code] of [
    [{ ...original, text: "two kachori" }, "COMMAND_CONFLICT"],
    [input("four samose", 0), "STALE_VERSION"],
  ] as const) {
    const response = await commands(post(body), context("sweets"));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code } });
  }
  const db = database();
  expect(db.prepare("SELECT COUNT(*) FROM command_receipts").pluck().get()).toBe(2);
  expect(db.prepare("SELECT COUNT(*) FROM cart_actions").pluck().get()).toBe(2);
  const events = db.prepare("SELECT * FROM voice_events ORDER BY created_at").all();
  expect(events).toHaveLength(2);
  expect(events[0]).toMatchObject({ command_id: original.commandId, source: "TEXT", latency_ms: expect.any(Number) });
  expect(JSON.stringify(events)).not.toContain(original.text);
});

it("V-T30 prepares review without recording money or deducting inventory", async () => {
  await say("sweets", "two samose");
  const review = await say("sweets", "bill bana do");
  expect(review.outcomes).toMatchObject([{ intent: "PREPARE_CHECKOUT", status: "applied" }]);
  expect(review.cart).toMatchObject({ totalMinor: 3000, status: "OPEN" });
  const db = database();
  expect(db.prepare("SELECT stock_qty FROM product_variants WHERE id='sweets-S03'").pluck().get()).toBe(100);
  expect(db.prepare("SELECT (SELECT COUNT(*) FROM invoices)+(SELECT COUNT(*) FROM payments)+(SELECT COUNT(*) FROM ledger_entries)").pluck().get()).toBe(0);
});
