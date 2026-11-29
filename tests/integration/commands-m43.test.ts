import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as commands } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/commands/route";
import type { CartSnapshot } from "@/application/cart";
import type { Outcome } from "@/application/cart-contracts";
import { cartService } from "@/infrastructure/db/cart-service";
import { closeDatabase, database } from "@/infrastructure/db/connection.mts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "verbl-m43-"));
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

it("executes Workflows A, B, and C (arbitrary 750g decrement, 850g, 925g, 1200g)", async () => {
  // Workflow A
  await say("sweets", "1 kg Kaju Katli");
  const wfA = await say("sweets", "साढ़े सात सौ ग्राम काजू कतली हटा दो");
  expect(wfA.cart.items[0].qty_base).toBe(250);

  await say("sweets", "काजू कतली हटा दो");

  // Workflow B: 850g
  const wfB = await say("sweets", "साढ़े आठ सौ ग्राम काजू कतली");
  expect(wfB.cart.items[0].qty_base).toBe(850);
  expect(wfB.cart.totalMinor).toBe(85000);

  await say("sweets", "काजू कतली हटा दो");

  // Workflow C: 925g + compound 1 kg 200 g = 1200 g
  const wfC = await say("sweets", "नौ सौ पच्चीस ग्राम काजू कतली");
  expect(wfC.cart.items[0].qty_base).toBe(925);
  expect(wfC.cart.totalMinor).toBe(92500);

  await say("sweets", "काजू कतली हटा दो");
  const compound = await say("sweets", "एक किलो दो सौ ग्राम काजू कतली");
  expect(compound.cart.items[0].qty_base).toBe(1200);
  expect(compound.cart.totalMinor).toBe(120000);
});

it("executes Workflow D (missing-product & missing-quantity multi-turn slot filling)", async () => {
  // Forward slot fill: "आधा किलो और डाल दो" -> asks product -> "काजू कतली" -> adds 500 g
  const askProd = await say("sweets", "आधा किलो और डाल दो");
  expect(askProd.outcomes[0]).toMatchObject({
    intent: "INCREMENT_QUANTITY",
    status: "ambiguous",
    reasonCode: "MISSING_PRODUCT",
  });
  expect(askProd.cart.pending).toHaveLength(1);
  expect(askProd.cart.items).toEqual([]);
  expect(askProd.feedback).toContain("किसमें");

  const fillProd = await say("sweets", "काजू कतली");
  expect(fillProd.outcomes[0]).toMatchObject({ intent: "RESOLVE_VARIANT", status: "applied" });
  expect(fillProd.cart.pending).toEqual([]);
  expect(fillProd.cart.items[0]).toMatchObject({ sku: "S01", qty_base: 500 });
  expect(fillProd.cart.totalMinor).toBe(50000);

  // Subsequent increment with existing Kaju Katli still works seamlessly
  const incMore = await say("sweets", "आधा किलो और डाल दो");
  expect(incMore.cart.items[0].qty_base).toBe(1000);

  // Reversed slot fill: "मोतीचूर लड्डू डाल दो" -> asks quantity -> "साढ़े आठ सौ ग्राम"
  const askQty = await say("sweets", "मोतीचूर लड्डू डाल दो");
  expect(askQty.outcomes[0]).toMatchObject({
    intent: "ADD_ITEM",
    status: "ambiguous",
    reasonCode: "MISSING_QUANTITY",
  });
  expect(askQty.feedback).toContain("कितनी");

  const fillQty = await say("sweets", "साढ़े आठ सौ ग्राम");
  expect(fillQty.outcomes[0]).toMatchObject({ intent: "RESOLVE_VARIANT", status: "applied" });
  expect(fillQty.cart.items.find((i) => i.sku === "S02")?.qty_base).toBe(850);
});

it("executes Workflows E, F, and G + conversational focus & math transformations", async () => {
  // Workflow E with focus across turns even alongside another item in the cart
  await say("sweets", "4 samose");
  await say("sweets", "एक किलो काजू कतली डाल दो");
  const wfE = await say("sweets", "इसका आधा कर दो");
  expect(wfE.cart.items.find((i) => i.sku === "S01")?.qty_base).toBe(500);
  expect(wfE.cart.items.find((i) => i.sku === "S03")?.qty_base).toBe(4);

  // Restore to 1 kg via focus + compatible metric unit
  const restoreFocus = await say("sweets", "आधा किलो और डाल दो");
  expect(restoreFocus.cart.items.find((i) => i.sku === "S01")?.qty_base).toBe(1000);

  // Workflow F explicit target math transforms + percentage + doubling
  const explicitHalf = await say("sweets", "काजू कतली का आधा कर दो");
  expect(explicitHalf.cart.items.find((i) => i.sku === "S01")?.qty_base).toBe(500);

  const doubled = await say("sweets", "काजू कतली दुगनी कर दो");
  expect(doubled.cart.items.find((i) => i.sku === "S01")?.qty_base).toBe(1000);

  const quartered = await say("sweets", "काजू कतली एक चौथाई कर दो");
  expect(quartered.cart.items.find((i) => i.sku === "S01")?.qty_base).toBe(250);

  const pctUp = await say("sweets", "काजू कतली 20 प्रतिशत और डाल दो");
  expect(pctUp.cart.items.find((i) => i.sku === "S01")?.qty_base).toBe(300);

  const halfRemoved = await say("sweets", "काजू कतली में से आधा निकाल दो");
  expect(halfRemoved.cart.items.find((i) => i.sku === "S01")?.qty_base).toBe(150);

  // Odd count cannot silently round to 1.5 pieces
  await say("sweets", "काजू कतली हटा दो");
  await say("sweets", "samose teen kar do");
  const oddHalf = await say("sweets", "इसका आधा कर दो");
  expect(oddHalf.outcomes[0]).toMatchObject({ intent: "SET_QUANTITY", status: "rejected", reasonCode: "INVALID_QUANTITY" });
  expect(snap("sweets").items[0].qty_base).toBe(3);

  // Context invalidation: removing S03 clears conversational focus
  await say("sweets", "समोसे हटा दो");
  const staleFocus = await say("sweets", "इसका आधा कर दो");
  expect(staleFocus.outcomes[0]).toMatchObject({ status: "rejected", reasonCode: "LINE_NOT_FOUND" });

  // Workflow G: Start with 4 samosas -> +7 -2 = 9
  await say("sweets", "4 samosa");
  const wfG = await say("sweets", "सात समोसे और डाल दे और हाँ दो समोसे हटा भी देना");
  expect(wfG.outcomes).toMatchObject([
    { intent: "INCREMENT_QUANTITY", status: "applied" },
    { intent: "DECREMENT_QUANTITY", status: "applied" },
  ]);
  expect(wfG.cart.items.find((i) => i.sku === "S03")?.qty_base).toBe(9);
});

it("executes Workflows H and I: auto-repairs unambiguous 8:30/7:30 सौ ग्राम, confirms ambiguous scale, and preserves unrelated pending", async () => {
  // M4.3.3 + Workflow H1: "8:30 सौ ग्राम काजू कतली" -> auto-executes 850 g cleanly, ZERO UNKNOWN_PRODUCT
  const repairAdd = await say("sweets", "8:30 सौ ग्राम काजू कतली");
  expect(repairAdd.outcomes[0]).toMatchObject({
    intent: "ADD_ITEM",
    status: "applied",
  });
  expect(repairAdd.cart.items[0].qty_base).toBe(850);
  expect(repairAdd.cart.pending).toHaveLength(0);

  // Ambiguous time artifact without scale ("7:30 ग्राम काजू कतली") still prompts clarification without unknown product
  const ambiguousScale = await say("sweets", "7:30 ग्राम काजू कतली");
  expect(ambiguousScale.outcomes[0]).toMatchObject({
    intent: "ADD_ITEM",
    status: "ambiguous",
    reasonCode: "UNCERTAIN_NUMBER",
  });
  expect(ambiguousScale.cart.pending[0].candidateIds).toEqual(["sweets-S01"]);
  await say("sweets", "discard pending");

  // Reset to 1 kg and test 7:30 सौ ग्राम decrement with UNRELATED pending clarification open (Workflow I + A)
  await say("sweets", "काजू कतली 1 kg kar do");
  const unrelatedPending = await say("sweets", "one moon pebble");
  expect(unrelatedPending.cart.pending).toHaveLength(1);
  const unrelatedId = unrelatedPending.cart.pending[0].id;

  // Unambiguous "7:30 सौ ग्राम काजू कतली हटा दो" decrements 750 g -> 250 g remaining, leaving unrelated pending intact
  const wfI = await say("sweets", "7:30 सौ ग्राम काजू कतली हटा दो");
  expect(wfI.outcomes[0]).not.toMatchObject({ intent: "DISCARD_PENDING" });
  expect(wfI.outcomes[0]).toMatchObject({
    intent: "DECREMENT_QUANTITY",
    status: "applied",
  });
  expect(wfI.cart.items[0].qty_base).toBe(250);
  // Unrelated pending clarification MUST still be OPEN
  expect(wfI.cart.pending.some((p) => p.id === unrelatedId)).toBe(true);

  // Test homophone "साथ समोसे और डाल दो" without blind rewrite
  await say("sweets", "4 samose");
  const homophone = await say("sweets", "साथ समोसे और डाल दो");
  expect(homophone.outcomes[0]).toMatchObject({
    intent: "INCREMENT_QUANTITY",
    status: "ambiguous",
    reasonCode: "UNCERTAIN_NUMBER",
  });

  // Cross-store isolation: Sweets focus cannot leak to Grocery
  const crossStore = await say("grocery", "इसका आधा कर दो");
  expect(crossStore.outcomes[0]).toMatchObject({ status: "rejected", reasonCode: "LINE_NOT_FOUND" });
});
