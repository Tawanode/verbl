import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as commandsRoute } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/commands/route";
import { POST as productsRoute } from "@/app/api/v1/stores/[storeId]/products/route";
import type { CartSnapshot } from "@/application/cart";
import type { Outcome } from "@/application/cart-contracts";
import { cartService } from "@/infrastructure/db/cart-service";
import { closeDatabase, database } from "@/infrastructure/db/connection.mts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "verbl-m444-"));
  vi.stubEnv("DATABASE_PATH", join(dir, "store.db"));
});
afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore transient Windows SQLite lock
  }
});

type Store = "sweets" | "grocery";

function snap(store: Store, cartId = `${store}-draft`) {
  return cartService(database()).snapshot(store, cartId);
}

async function say(store: Store, text: string, source: "voice" | "text" = "voice") {
  const cartId = `${store}-draft`;
  const pre = snap(store, cartId);
  const res = await commandsRoute(
    new Request("http://localhost/api/v1", {
      method: "POST",
      body: JSON.stringify({
        commandId: randomUUID(),
        source,
        expectedVersion: pre.version,
        text,
        locale: "hi-IN",
      }),
    }),
    { params: Promise.resolve({ storeId: store, cartId }) },
  );
  const body = (await res.json()) as {
    commandId: string;
    cartVersion: number;
    cart: CartSnapshot;
    outcomes: Outcome[];
    pendingClarifications: CartSnapshot["pending"];
    feedback: string;
  };
  expect(res.status).toBe(200);
  return body;
}

it("recovers M4.4.3 multi-error math, fractional increments, compound verbs, and checkout review cleanly", async () => {
  await say("sweets", "चार समोसे और एक किलो काजू कतली डाल दो", "text");

  // 1. Defect A (M4.4.3): "काजू कतली का आथा करदो" -> 500 g Kaju Katli, ₹560.00
  const halfAtha = await say("sweets", "काजू कतली का आथा करदो");
  expect(halfAtha.outcomes[0]).toMatchObject({ intent: "SET_QUANTITY", status: "applied" });
  expect(halfAtha.cart.items.find((i) => i.variant_id === "sweets-S01")?.qty_base).toBe(500);
  expect(halfAtha.cart.totalMinor).toBe(56000);

  // 2. Defect B1 (M4.4.3): "सबा साथ सो ग्राम काजू कतली और डाल रोगा" -> +725 g = 1,225 g
  const incSawa = await say("sweets", "सबा साथ सो ग्राम काजू कतली और डाल रोगा");
  expect(incSawa.outcomes[0]).toMatchObject({ intent: "INCREMENT_QUANTITY", status: "applied" });
  expect(incSawa.cart.items.find((i) => i.variant_id === "sweets-S01")?.qty_base).toBe(1225);

  // 3. Defect B2 (M4.4.3): "समा 700 ग्राम काजू कतली और डालगु" -> preserves Kaju Katli & INCREMENT, asks 725 vs 700
  const uncertainMod = await say("sweets", "समा 700 ग्राम काजू कतली और डालगु");
  expect(uncertainMod.outcomes[0]).toMatchObject({
    intent: "INCREMENT_QUANTITY",
    status: "ambiguous",
    reasonCode: "UNCERTAIN_NUMBER",
  });
  expect(uncertainMod.pendingClarifications[0].candidateIds).toEqual(["sweets-S01"]);
  expect(uncertainMod.feedback).toBe("725 ग्राम या 700 ग्राम?");
  const picked = await say("sweets", "725 ग्राम");
  expect(picked.cart.items.find((i) => i.variant_id === "sweets-S01")?.qty_base).toBe(1950);

  // 4. Defect C (M4.4.3): "चार समोसे और डाड़, और दो समोसे हटा देना।" -> 4 + 4 - 2 = 6 Samosas
  const compound = await say("sweets", "चार समोसे और डाड़, और दो समोसे हटा देना।");
  expect(compound.outcomes).toHaveLength(2);
  expect(compound.outcomes[0]).toMatchObject({ intent: "INCREMENT_QUANTITY", status: "applied" });
  expect(compound.outcomes[1]).toMatchObject({ intent: "DECREMENT_QUANTITY", status: "applied" });
  expect(compound.cart.items.find((i) => i.variant_id === "sweets-S03")?.qty_base).toBe(6);

  // 5. Defect D1/D2 (M4.4.3): "चलो आप बेल बनादो" / "चड़ो आप बेल बनादो" -> PREPARE_CHECKOUT, ZERO false unknown
  for (const phrase of ["चलो आप बेल बनादो", "चड़ो आप बेल बनादो", "चलो अब बिल बना दो"]) {
    const chk = await say("sweets", phrase);
    expect(chk.outcomes[0], phrase).toMatchObject({ intent: "PREPARE_CHECKOUT", status: "applied" });
    expect(chk.cart.pending, phrase).toHaveLength(0);
  }
  expect(database().prepare("SELECT COUNT(*) FROM invoices").pluck().get()).toBe(0);
});

it("recovers all M4.4.4 paune fractional & nikao decrement variants accurately while preserving safety", async () => {
  const variants = [
    "पहुने 800 ग्राम काजू कतली निकाल दो",
    "पाने 800 ग्राम काजू कतली निकाल दो",
    "पौने 800 ग्राम काजू कतली निकाओ दो",
    "पौने आठ सौ ग्राम काजू कतली निकाल दो",
  ];

  for (const transcript of variants) {
    await say("sweets", "2075 ग्राम काजू कतली और चार समोसे डाल दो", "text");
    expect(snap("sweets").totalMinor).toBe(213500);

    const res = await say("sweets", transcript);
    expect(res.outcomes[0], transcript).toMatchObject({
      intent: "DECREMENT_QUANTITY",
      status: "applied",
      affectedVariantIds: ["sweets-S01"],
    });
    expect(res.cart.items.find((i) => i.variant_id === "sweets-S01")?.qty_base, transcript).toBe(1300);
    expect(res.cart.totalMinor, transcript).toBe(136000);
    expect(res.cart.pending, transcript).toHaveLength(0);

    await say("sweets", "undo");
    await say("sweets", "undo");
    expect(snap("sweets").totalMinor).toBe(0);
  }

  // Uncertain broken fractional decrement preserves Kaju Katli + DECREMENT_QUANTITY and asks quantity only
  await say("sweets", "2075 ग्राम काजू कतली और चार समोसे डाल दो", "text");
  const broken = await say("sweets", "पौने 750 ग्राम काजू कतली निकाल दो");
  expect(broken.outcomes[0]).toMatchObject({
    intent: "DECREMENT_QUANTITY",
    status: "ambiguous",
    reasonCode: "MISSING_QUANTITY",
  });
  expect(broken.pendingClarifications[0].candidateIds).toEqual(["sweets-S01"]);
  const resolved = await say("sweets", "775 ग्राम");
  expect(resolved.cart.items.find((i) => i.variant_id === "sweets-S01")?.qty_base).toBe(1300);
  expect(resolved.cart.totalMinor).toBe(136000);

  // Excessive deduction still rejected safely
  const excess = await say("sweets", "पहुने 1500 ग्राम काजू कतली निकाल दो");
  expect(excess.outcomes[0].status).not.toBe("applied");
  expect(snap("sweets").items.find((i) => i.variant_id === "sweets-S01")?.qty_base).toBe(1300);

  // Prompt hallucination (multi-clause bare product echoes without quantities/verbs) -> rejected NO_ACTION
  const hallu = await say("sweets", "काजू कतली, समोसा, मोतीचूर लड्डू");
  expect(hallu.outcomes[0]).toMatchObject({ intent: "NO_ACTION", status: "rejected" });

  // Grocery equivalent fractional deduction + genuine "बेल फल" product stays a valid product
  await say("grocery", "एक किलो चावल डाल दो", "text");
  const riceDec = await say("grocery", "पहुने 500 ग्राम चावल निकाल दो");
  expect(riceDec.cart.items.find((i) => i.variant_id === "grocery-G06")?.qty_base).toBe(525);

  const createProdRes = await productsRoute(
    new Request("http://localhost/api/v1", {
      method: "POST",
      body: JSON.stringify({
        productName: "बेल फल",
        label: "बेल फल",
        sku: "G99",
        dimension: "COUNT",
        displayUnit: "piece",
        priceBasisQty: 1,
        rateMinor: 3000,
        openingQty: 20,
      }),
    }),
    { params: Promise.resolve({ storeId: "grocery" }) },
  );
  expect(createProdRes.status).toBe(201);
  const addBel = await say("grocery", "दो बेल फल डाल दो");
  expect(addBel.outcomes[0]).toMatchObject({ intent: "ADD_ITEM", status: "applied" });
  expect(addBel.cart.items.some((i) => i.sku === "G99" && i.qty_base === 2)).toBe(true);
});
