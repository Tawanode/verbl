import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as actions } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/actions/route";
import { POST as commands } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/commands/route";
import type { CartSnapshot } from "@/application/cart";
import type { Outcome } from "@/application/cart-contracts";
import { cartService } from "@/infrastructure/db/cart-service";
import { closeDatabase, database } from "@/infrastructure/db/connection.mts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "verbl-m42-"));
  vi.stubEnv("DATABASE_PATH", join(dir, "store.db"));
});
afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

type Store = "sweets" | "grocery";
function ctx(storeId: Store, cartId = storeId + "-draft") {
  return { params: Promise.resolve({ storeId, cartId }) };
}
function post(body: unknown) {
  return new Request("http://localhost/api/v1", { method: "POST", body: JSON.stringify(body) });
}
function snap(store: Store) {
  return cartService(database()).snapshot(store, store + "-draft");
}
async function say(store: Store, text: string, commandId = randomUUID()) {
  const res = await commands(
    post({
      commandId,
      source: "voice",
      expectedVersion: snap(store).version,
      text,
      locale: "hi-IN",
    }),
    ctx(store),
  );
  const body = (await res.json()) as {
    commandId: string;
    cartVersion: number;
    cart: CartSnapshot;
    outcomes: Outcome[];
    feedback: string;
  };
  expect(res.status).toBe(200);
  return body;
}

it("executes the complete M4.2 §21 conversational Sweet House workflow without automatic checkout", async () => {
  const s1 = await say("sweets", "छह समोसे डाल दे।");
  expect(s1.cart.items[0].qty_base).toBe(6);

  const s2 = await say("sweets", "सात समोसे और डाल दो।");
  expect(s2.outcomes[0]).toMatchObject({ intent: "INCREMENT_QUANTITY", status: "applied" });
  expect(s2.cart.items[0].qty_base).toBe(13);

  const s3 = await say("sweets", "अच्छा, दो समोसे हटा दो।");
  expect(s3.outcomes[0]).toMatchObject({ intent: "DECREMENT_QUANTITY", status: "applied" });
  expect(s3.cart.items[0].qty_base).toBe(11);
  expect(s3.feedback).toContain("Removed 2");
  expect(s3.feedback).toContain("11 remaining");

  const s4 = await say("sweets", "नहीं यार, दस कर दे।");
  expect(s4.outcomes[0]).toMatchObject({ intent: "SET_QUANTITY", status: "applied" });
  expect(s4.cart.items[0].qty_base).toBe(10);

  const s5 = await say("sweets", "तीन और डाल देना।");
  expect(s5.outcomes[0]).toMatchObject({ intent: "INCREMENT_QUANTITY", status: "applied" });
  expect(s5.cart.items[0].qty_base).toBe(13);

  const s6 = await say("sweets", "सात समोसे और डाल दे और हाँ दो समोसे हटा भी देना।");
  expect(s6.outcomes).toMatchObject([
    { intent: "INCREMENT_QUANTITY", status: "applied" },
    { intent: "DECREMENT_QUANTITY", status: "applied" },
  ]);
  expect(s6.cart.items[0].qty_base).toBe(18);

  const s7 = await say("sweets", "साढ़े सात सौ ग्राम काजू कतली।");
  expect(s7.cart.pending).toEqual([]);
  expect(s7.cart.totalMinor).toBe(18 * 1500 + 75000);

  const s8 = await say("sweets", "अब बिल बना दे।");
  expect(s8.outcomes[0]).toMatchObject({ intent: "PREPARE_CHECKOUT", status: "applied" });
  expect(s8.feedback).toContain("ready for review");
  expect(database().prepare("SELECT COUNT(*) FROM invoices").pluck().get()).toBe(0);
});

it("reproduces and resolves all reported P0 Hindi/Hinglish human failures cleanly", async () => {
  await say("sweets", "Add एक किलो काजू कतली");
  expect(snap("sweets").items[0].qty_base).toBe(1000);

  const dec = await say("sweets", "साढ़े सात सौ ग्राम काजू कतली हटा दो");
  expect(dec.outcomes[0]).toMatchObject({ intent: "DECREMENT_QUANTITY", status: "applied" });
  expect(dec.cart.items[0].qty_base).toBe(250);
  expect(dec.cart.totalMinor).toBe(25000);
  expect(dec.feedback).toContain("250 grams remaining");

  // Original mixed discourse phrase: "सात समोसे और हाँ दो समोसे हटा दो"
  const mixed = await say("sweets", "सात समोसे और हाँ दो समोसे हटा दो");
  expect(mixed.outcomes).toMatchObject([
    { intent: "ADD_ITEM", status: "applied" },
    { intent: "DECREMENT_QUANTITY", status: "applied" },
  ]);
  expect(mixed.cart.items.find((l) => l.sku === "S03")?.qty_base).toBe(5);

  const checkoutPrep = await say("sweets", "Bill बना दे");
  expect(checkoutPrep.outcomes[0]).toMatchObject({ intent: "PREPARE_CHECKOUT", status: "applied" });
});

it("handles universal DECREMENT_QUANTITY across MASS, VOLUME, LENGTH, COUNT and financial guards", async () => {
  // Insert a LENGTH product/variant in grocery store cleanly to verify LENGTH cm/m decrement too
  const db = database();
  const now = Date.now();
  db.prepare(
    "INSERT INTO products (id,store_id,name,normalized_name,category,active,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?)",
  ).run("grocery-p-G99", "grocery", "Twine Rope", "twine rope", "Utility", now, now);
  db.prepare(
    "INSERT INTO product_variants (id,store_id,product_id,sku,label,attributes_json,dimension,display_unit,price_basis_qty,rate_minor,stock_qty,low_stock_qty,revision,active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,1,?,?)",
  ).run("grocery-G99", "grocery", "grocery-p-G99", "G99", "Twine Rope", "{}", "LENGTH", "cm", 100, 2000, 10000, 100, now, now);

  // MASS: 1 kg - 750 g = 250 g, and multiple paraphrases
  await say("sweets", "एक किलो काजू कतली");
  const decKgToG = await say("sweets", "काजू कतली में से ढाई सौ ग्राम निकाल दो");
  expect(decKgToG.cart.items[0].qty_base).toBe(750);
  const decHalfKg = await say("sweets", "Reduce Kaju Katli by half a kilogram");
  expect(decHalfKg.cart.items[0].qty_base).toBe(250);
  const decToZero = await say("sweets", "काजू कतली ढाई सौ ग्राम घटा दो");
  expect(decToZero.cart.items).toEqual([]);
  const undone = await say("sweets", "undo");
  expect(undone.cart.items[0].qty_base).toBe(250);

  // Excessive decrement never clamps or creates negative quantities
  const excess = await say("sweets", "एक किलो काजू कतली हटा दो");
  expect(excess.outcomes[0]).toMatchObject({
    intent: "DECREMENT_QUANTITY",
    status: "rejected",
    reasonCode: "INSUFFICIENT_CART_QUANTITY",
  });
  expect(snap("sweets").items[0].qty_base).toBe(250);

  // Dimension mismatch is rejected cleanly
  const badDim = await say("sweets", "100 ml काजू कतली कम कर दो");
  expect(badDim.outcomes[0]).toMatchObject({
    intent: "DECREMENT_QUANTITY",
    status: "rejected",
    reasonCode: "INVALID_UNIT",
  });

  // VOLUME: L -> mL
  await say("grocery", "दो लीटर दूध");
  const milkDec = await say("grocery", "दूध में से 500 ml निकाल दो");
  expect(milkDec.cart.items[0].qty_base).toBe(1500);
  expect(milkDec.cart.totalMinor).toBe(9000);

  // LENGTH: m -> cm
  await say("grocery", "two metres G99");
  const lenDec = await say("grocery", "75 cm G99 कम कर दो");
  const rope = lenDec.cart.items.find((l) => l.sku === "G99");
  expect(rope?.qty_base).toBe(125);
  expect(rope?.lineTotalMinor).toBe(2500);

  // Vague decrement prompts for exact amount instead of deleting line
  const vague = await say("sweets", "इसमें से थोड़ा कम कर दो");
  expect(vague.outcomes[0]).toMatchObject({
    intent: "DECREMENT_QUANTITY",
    status: "rejected",
    reasonCode: "MISSING_DECREMENT_QUANTITY",
  });
  expect(snap("sweets").items[0].qty_base).toBe(250);

  // "इसका आधा कर दो" cuts unambiguous quantity in half
  const halfSet = await say("sweets", "इसका आधा कर दो");
  expect(halfSet.cart.items[0].qty_base).toBe(125);

  // Multi-action with contextual pronoun and idempotent replay protection
  await say("sweets", "कजु कतली? discard"); // noop if empty
  await say("sweets", "काजू कतली हटा दो");
  const multiId = randomUUID();
  const multi = await say(
    "sweets",
    "एक किलो काजू कतली डाल दे, उसमें से ढाई सौ ग्राम निकाल देना और छह समोसे भी डाल दो।",
    multiId,
  );
  expect(multi.outcomes).toMatchObject([
    { intent: "ADD_ITEM", status: "applied" },
    { intent: "DECREMENT_QUANTITY", status: "applied" },
    { intent: "ADD_ITEM", status: "applied" },
  ]);
  expect(multi.cart.totalMinor).toBe(84000);

  // Stale cart version rejected safely
  const staleRes = await actions(
    post({
      commandId: randomUUID(),
      expectedVersion: 0,
      source: "touch",
      actions: [{ kind: "DECREMENT_QUANTITY", lineId: multi.cart.items[0].id, quantity: { value: 100, unit: "g" } }],
    }),
    ctx("sweets"),
  );
  expect(staleRes.status).toBe(409);

  // Replay same commandId with same text does not double-mutate
  const resReplay = await commands(
    post({
      commandId: multiId,
      source: "voice",
      expectedVersion: multi.cartVersion - 1,
      text: "एक किलो काजू कतली डाल दे, उसमें से ढाई सौ ग्राम निकाल देना और छह समोसे भी डाल दो।",
      locale: "hi-IN",
    }),
    ctx("sweets"),
  );
  expect(resReplay.status).toBe(200);
  expect(snap("sweets").totalMinor).toBe(84000);
});

it("keeps self-correction atomic before cart mutation and honors natural fillers and ordinals", async () => {
  const corr = await say("sweets", "सात नहीं, पाँच समोसे डाल दो।");
  expect(corr.outcomes).toHaveLength(1);
  expect(corr.cart.items[0].qty_base).toBe(5);

  await say("sweets", "हाँ भाई, आधा किलो जलेबी भी डाल दे।");
  const beforeOrdinal = snap("sweets").items;
  expect(beforeOrdinal).toHaveLength(2);
  // "पहले वाला हटा दो" removes the first listed cart line cleanly
  const remFirst = await say("sweets", "पहले वाला हटा दो");
  expect(remFirst.outcomes[0]).toMatchObject({ intent: "REMOVE_ITEM", status: "applied" });
  expect(remFirst.cart.items.map((i) => i.sku)).toEqual([beforeOrdinal[1].sku]);

  // "अच्छा नहीं, पहले वाला रहने दो" undoes that removal cleanly
  const reverted = await say("sweets", "अच्छा नहीं, पहले वाला रहने दो");
  expect(reverted.outcomes[0]).toMatchObject({ intent: "UNDO", status: "applied" });
  expect(reverted.cart.items).toHaveLength(2);
});
