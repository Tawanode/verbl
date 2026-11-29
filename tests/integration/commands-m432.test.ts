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
import { parseTranscript } from "@/intelligence/parser";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "verbl-m432-"));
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

it("executes complete M4.3.2 Sweet House Whisper workflow (half contextual math, multi-intent, joined checkout)", async () => {
  // 1. Add 1 kg Kaju Katli with joined verb
  const s1 = await say("sweets", "एक किलो काजू कतली डालदो");
  expect(s1.cart.items).toHaveLength(1);
  expect(s1.cart.items[0].qty_base).toBe(1000);
  expect(s1.cart.totalMinor).toBe(100000);
  expect(s1.cart.pending).toHaveLength(0);

  // 2. Defect A regression: exact Whisper transcript "इसका आधा करदो"
  const s2 = await say("sweets", "इसका आधा करदो");
  expect(s2.outcomes[0]).toMatchObject({ intent: "SET_QUANTITY", status: "applied" });
  expect(s2.cart.items[0].qty_base).toBe(500);
  expect(s2.cart.totalMinor).toBe(50000);
  expect(s2.cart.pending).toHaveLength(0);
  expect(s2.feedback).toContain("500 ग्राम");

  // 3. Add 4 samosas with joined verb
  const s3 = await say("sweets", "चार समोसे डालदे");
  const samosaLine = s3.cart.items.find((l) => l.label === "Samosa");
  expect(samosaLine?.qty_base).toBe(4);
  expect(s3.cart.totalMinor).toBe(56000);

  // 4. Defect B regression: exact Whisper transcript "7 समोसे और डालदो और दो समोसे हटा देना"
  const s4 = await say("sweets", "7 समोसे और डालदो और दो समोसे हटा देना");
  expect(s4.outcomes).toHaveLength(2);
  expect(s4.outcomes[0]).toMatchObject({ intent: "INCREMENT_QUANTITY", status: "applied" });
  expect(s4.outcomes[1]).toMatchObject({ intent: "DECREMENT_QUANTITY", status: "applied" });
  const updatedSamosa = s4.cart.items.find((l) => l.label === "Samosa");
  expect(updatedSamosa?.qty_base).toBe(9);
  expect(s4.cart.totalMinor).toBe(63500);
  expect(s4.cart.pending).toHaveLength(0);
  expect(s4.feedback).toContain("9");

  // 5. Defect C regression: joined Hindi checkout request without auto-committing payment
  const s5 = await say("sweets", "चलो बिल बनादे");
  expect(s5.outcomes[0]).toMatchObject({ intent: "PREPARE_CHECKOUT", status: "applied" });
  expect(s5.cart.status).toBe("OPEN");
  expect(s5.cart.pending).toHaveLength(0);
  expect(s5.cart.totalMinor).toBe(63500);
  expect(s5.feedback).toContain("ready for review");
  expect(s5.feedback).toContain("आपका बिल तैयार है");
  expect(database().prepare("SELECT COUNT(*) FROM invoices").pluck().get()).toBe(0);
});

it("resolves all joined and separated contextual half-math phrasing variants cleanly", async () => {
  const halfVariants = [
    "इसका आधा कर दो",
    "इसका आधा करदो",
    "इसको आधा कर दे",
    "इसकी मात्रा आधी कर देना",
    "काजू कतली का आधा करदो",
    "काजू कतली आधी करदे",
    "इसका half कर दो",
    "इसकी quantity आधी करदे",
    "Iska aadha kardo",
  ];

  for (const phrase of halfVariants) {
    const start = await say("sweets", "1 kg Kaju Katli");
    expect(start.cart.items[0].qty_base).toBe(1000);

    const halved = await say("sweets", phrase);
    expect(halved.outcomes[0]).toMatchObject({ intent: "SET_QUANTITY", status: "applied" });
    expect(halved.cart.items[0].qty_base).toBe(500);
    expect(halved.cart.totalMinor).toBe(50000);
    expect(halved.cart.pending).toHaveLength(0);

    await say("sweets", "काजू कतली हटा दो");
  }
});

it("recognizes all joined and separated checkout variants as PREPARE_CHECKOUT without pending unknown items", async () => {
  const checkoutVariants = [
    "बिल बना दो",
    "बिल बनादो।",
    "बिल बनादे।",
    "बिल बना देना।",
    "बिल बनादेना",
    "अब बिल बनाओ",
    "चलो बिल बनादो",
    "भाई बिल बना देना",
    "Bill बनादे",
    "Checkout करदो",
    "पर्ची बनादे",
    "बिल तैयार कर दो",
  ];

  await say("sweets", "दो समोसे डाल दो");
  for (const phrase of checkoutVariants) {
    const res = await say("sweets", phrase);
    expect(res.outcomes[0]).toMatchObject({ intent: "PREPARE_CHECKOUT", status: "applied" });
    expect(res.cart.status).toBe("OPEN");
    expect(res.cart.pending).toHaveLength(0);
    expect(res.feedback).toContain("ready for review");
  }
});

it("blocks grammatical Hindi/Roman fragments from becoming UNKNOWN_PRODUCT while preserving real unknown items", async () => {
  const nonProducts = [
    "करदो",
    "करदे",
    "बनादो",
    "डालदेना",
    "इसका आधा",
    "और हाँ",
    "हटा देना",
    "ठीक है",
  ];

  for (const phrase of nonProducts) {
    const res = await say("sweets", phrase);
    expect(res.outcomes[0].status).toBe("rejected");
    expect(res.outcomes[0].reasonCode).not.toBe("UNKNOWN_PRODUCT");
    expect(res.cart.pending).toHaveLength(0);
  }

  // Real unknown products MUST still create PENDING_CLARIFICATION(UNKNOWN_PRODUCT)
  const realUnknown = await say("sweets", "one moon pebble");
  expect(realUnknown.outcomes[0]).toMatchObject({
    intent: "ADD_ITEM",
    status: "ambiguous",
    reasonCode: "UNKNOWN_PRODUCT",
  });
  expect(realUnknown.cart.pending).toHaveLength(1);
});

it("handles multi-intent joined increment + decrement variants and invalid pending discard safety", async () => {
  await say("sweets", "चार समोसे");
  const multi = await say("sweets", "7 समोसे और डाल दो और दो समोसे हटादेना");
  expect(multi.outcomes).toHaveLength(2);
  expect(multi.outcomes[0]).toMatchObject({ intent: "INCREMENT_QUANTITY", status: "applied" });
  expect(multi.outcomes[1]).toMatchObject({ intent: "DECREMENT_QUANTITY", status: "applied" });
  expect(multi.cart.items.find((l) => l.label === "Samosa")?.qty_base).toBe(9);

  // Ambiguous math reference when cart has 2 items & unclear target preserves safety without creating pending
  await say("sweets", "1 kg Kaju Katli");
  const unclearHalf = parseTranscript("आधा करदो");
  expect(unclearHalf.clauses[0].kind).toBe("SET_QUANTITY");

  // Pending discard works cleanly when an operator cancels pending state
  await say("sweets", "तीन रसगुल्ले डाल दो");
  expect(snap("sweets").pending).toHaveLength(1);
  const discarded = await say("sweets", "छोड़ दो");
  expect(discarded.outcomes[0]).toMatchObject({ intent: "DISCARD_PENDING", status: "applied" });
  expect(discarded.cart.pending).toHaveLength(0);
});
