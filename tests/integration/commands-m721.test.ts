import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as commands } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/commands/route";
import type { CartSnapshot } from "@/application/cart";
import type { Outcome } from "@/application/cart-contracts";
import { cartService } from "@/infrastructure/db/cart-service";
import { closeDatabase, database } from "@/infrastructure/db/connection.mts";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "verbl-m721-"));
  vi.stubEnv("DATABASE_PATH", join(dir, "store.db"));
});

afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

type Store = "sweets" | "grocery";

interface CommandApiResponse {
  commandId: string;
  cartVersion: number;
  cart: CartSnapshot;
  outcomes: Outcome[];
  pendingClarifications: CartSnapshot["pending"];
  feedback: string;
}

async function runCmd(
  store: Store,
  text: string,
  options: { source?: "voice" | "text"; locale?: string; cartId?: string } = {},
): Promise<{ status: number; data: CommandApiResponse }> {
  const cartId = options.cartId ?? `${store}-draft`;
  const current = cartService(database()).snapshot(store, cartId);
  const body = {
    commandId: randomUUID(),
    source: options.source ?? "voice",
    expectedVersion: current.version,
    text,
    locale: options.locale ?? "hi-IN",
  };
  const response = await commands(
    new Request(`http://localhost/api/v1/stores/${store}/carts/${cartId}/commands`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ storeId: store, cartId }) },
  );
  const data: CommandApiResponse = await response.json();
  return { status: response.status, data };
}

describe("M7.2.1 transactional billing compatibility and multi-product regression", () => {
  it("handles Defect A cross-script Milk packet vs volume requests honestly without mutating cart", async () => {
    const packetVariants = [
      "एड मिल्क थ्री पैकेट",
      "Add milk three packets",
      "Add three packets of milk",
      "Add milk 3 packets",
      "Milk three packets",
      "थ्री पैकेट मिल्क",
      "तीन पैकेट मिल्क डाल दो",
      "Milk ke 3 packet add karo.",
      "मिल्क 3 पैकेट",
    ];

    for (const phrase of packetVariants) {
      const { status, data } = await runCmd("grocery", phrase);
      expect(status, phrase).toBe(200);
      expect(data.cart.items, phrase).toHaveLength(0);
      expect(data.cart.totalMinor, phrase).toBe(0);
      expect(data.outcomes[0], phrase).toMatchObject({
        intent: "ADD_ITEM",
        status: "rejected",
        reasonCode: "INVALID_UNIT",
      });
      expect(data.feedback, phrase).toContain("Milk (loose demo)");
      expect(data.feedback, phrase).toContain("volume");
      expect(data.feedback, phrase).not.toContain("No valid billing command was recognized");
    }

    // Compatible volume request via Devanagari English STT words must succeed cleanly
    const { status, data } = await runCmd("grocery", "एड मिल्क थ्री लीटर");
    expect(status).toBe(200);
    expect(data.cart.items).toHaveLength(1);
    expect(data.cart.items[0]).toMatchObject({
      variant_id: "grocery-G19",
      qty_base: 3000,
      displayUnit: "L",
      lineTotalMinor: 18000,
    });
    expect(data.cart.totalMinor).toBe(18000);
  });

  it("supports a packaged Milk COUNT variant when present in catalogue without fabrication", async () => {
    const db = database();
    const variantId = "grocery-G21";
    const productId = "grocery-packet-milk";
    const now = Date.now();
    db.prepare(
      `INSERT INTO products (id, store_id, name, normalized_name, active, created_at, updated_at)
       VALUES (?, 'grocery', 'Packet Milk', 'packet milk', 1, ?, ?)`,
    ).run(productId, now, now);
    db.prepare(
      `INSERT INTO product_variants (
         id, store_id, product_id, sku, label, attributes_json,
         dimension, display_unit, price_basis_qty, rate_minor, stock_qty,
         low_stock_qty, revision, active, created_at, updated_at
       ) VALUES (?, 'grocery', ?, 'G21', 'Packet Milk', '{}', 'COUNT', 'packet', 1, 3000, 20, 0, 1, 1, ?, ?)`,
    ).run(variantId, productId, now, now);
    db.prepare(
      `INSERT INTO product_aliases (id, store_id, variant_id, alias, normalized_alias, locale, source, created_at)
       VALUES (?, 'grocery', ?, 'packet milk', 'packet milk', 'en-IN', 'SEED', ?)`,
    ).run(randomUUID(), variantId, now);
    db.prepare(
      `INSERT INTO product_aliases (id, store_id, variant_id, alias, normalized_alias, locale, source, created_at)
       VALUES (?, 'grocery', ?, 'milk', 'milk', 'en-IN', 'SEED', ?)`,
    ).run(randomUUID(), variantId, now);

    // Narrowing by unit compatibility picks the packaged Milk variant for packet requests
    const resPacket = await runCmd("grocery", "एड मिल्क थ्री पैकेट");
    expect(resPacket.status).toBe(200);
    expect(resPacket.data.cart.items).toHaveLength(1);
    expect(resPacket.data.cart.items[0]).toMatchObject({
      variant_id: variantId,
      qty_base: 3,
      displayUnit: "packet",
      lineTotalMinor: 9000,
    });

    // Narrowing by unit compatibility picks the loose Milk variant for litre requests
    const resLitre = await runCmd("grocery", "एड मिल्क वन लीटर");
    expect(resLitre.status).toBe(200);
    expect(resLitre.data.cart.items).toHaveLength(2);
    const loose = resLitre.data.cart.items.find((l) => l.variant_id === "grocery-G19");
    expect(loose).toMatchObject({
      qty_base: 1000,
      displayUnit: "L",
      lineTotalMinor: 6000,
    });
  });

  it("supports Devanagari English vocabulary for Grocery and Sweets cart actions and read-only queries", async () => {
    const r1 = await runCmd("grocery", "वन किलो राइस");
    expect(r1.data.cart.items[0]).toMatchObject({
      variant_id: "grocery-G06",
      qty_base: 1000,
      lineTotalMinor: 12000,
    });

    const r2 = await runCmd("grocery", "एड टू टी पैकेट");
    expect(r2.data.cart.items.find((l) => l.variant_id === "grocery-G17")).toMatchObject({
      qty_base: 2,
      displayUnit: "packet",
      lineTotalMinor: 20000,
    });

    const r3 = await runCmd("grocery", "लास्ट एक्शन अनडू करो");
    expect(r3.data.cart.items).toHaveLength(1);
    expect(r3.data.cart.totalMinor).toBe(12000);

    // Unlisted cross-script product ("ब्रेड") returns unknown-product clarification without mutating valid cart
    const rUnknown = await runCmd("grocery", "एड टू ब्रेड");
    expect(rUnknown.data.cart.totalMinor).toBe(12000);
    expect(rUnknown.data.pendingClarifications[0]).toMatchObject({ kind: "UNKNOWN_PRODUCT" });
    await runCmd("grocery", "discard pending");

    const r4 = await runCmd("grocery", "टोटल बताओ");
    expect(r4.data.cart.totalMinor).toBe(12000);
    expect(r4.data.feedback).toContain("120");

    // Non-empty draft blocks START_NEW_BILL safely; undo empties it; then START_NEW_BILL is allowed
    const rBlockedNewBill = await runCmd("grocery", "न्यू बिल शुरू करो");
    expect(rBlockedNewBill.data.outcomes[0]).toMatchObject({
      status: "rejected",
      reasonCode: "NON_EMPTY_DRAFT",
    });

    // Remove rice by Devanagari English words so cart becomes empty, then START_NEW_BILL succeeds
    const r5 = await runCmd("grocery", "रिमूव राइस");
    expect(r5.data.cart.items).toHaveLength(0);
    expect(r5.data.cart.totalMinor).toBe(0);

    const rNewBill = await runCmd("grocery", "न्यू बिल शुरू करो");
    expect(rNewBill.status).toBe(200);
    expect(rNewBill.data.outcomes[0]).toMatchObject({ status: "applied" });

    const s1 = await runCmd("sweets", "एड थ्री समोसे");
    expect(s1.data.cart.items[0]).toMatchObject({
      variant_id: "sweets-S03",
      qty_base: 3,
      lineTotalMinor: 4500,
    });
    const s2 = await runCmd("sweets", "रिमूव टू समोसे");
    expect(s2.data.cart.items[0]).toMatchObject({
      variant_id: "sweets-S03",
      qty_base: 1,
      lineTotalMinor: 1500,
    });
  });

  it("executes all 8 multi-product Defect B regression cases against seeded SQLite", async () => {
    // CASE 1 (100000 + 80000 + 4500 + 12000 = 196500)
    let res = await runCmd(
      "sweets",
      "1 किलो काजू कतली 2 किलो मोतीचूर लड्डू तीन समोसे और एक डब्बा रसमलाई",
    );
    expect(res.data.pendingClarifications).toHaveLength(0);
    expect(res.data.cart.items).toHaveLength(4);
    expect(res.data.cart.totalMinor).toBe(196500);
    expect((await runCmd("sweets", "लास्ट एक्शन अनडू करो")).data.cart.items).toHaveLength(0);

    // CASE 2 (6000 + 50000 + 24000 = 80000)
    res = await runCmd("sweets", "चार समोसे आधा किलो काजू कतली दो डब्बे रसमलाई");
    expect(res.data.pendingClarifications).toHaveLength(0);
    expect(res.data.cart.items).toHaveLength(3);
    expect(res.data.cart.totalMinor).toBe(80000);
    expect((await runCmd("sweets", "undo")).data.cart.items).toHaveLength(0);

    // CASE 3 (100000 + 4500 = 104500)
    res = await runCmd("sweets", "Add one kilogram of Kaju Katli and three samosas");
    expect(res.data.pendingClarifications).toHaveLength(0);
    expect(res.data.cart.items).toHaveLength(2);
    expect(res.data.cart.totalMinor).toBe(104500);
    expect((await runCmd("sweets", "undo")).data.cart.items).toHaveLength(0);

    // CASE 4 (75000 + 6000 + 12000 = 93000)
    res = await runCmd("sweets", "750 gram kaju katli 4 samose 1 rasmalai box");
    expect(res.data.pendingClarifications).toHaveLength(0);
    expect(res.data.cart.items).toHaveLength(3);
    expect(res.data.cart.totalMinor).toBe(93000);
    expect((await runCmd("sweets", "undo")).data.cart.items).toHaveLength(0);

    // CASE 5 (72500 + 31000 + 4500 = 108000)
    res = await runCmd(
      "sweets",
      "सवा सात सौ ग्राम काजू कतली पौने आठ सौ ग्राम मोतीचूर लड्डू तीन समोसे",
    );
    expect(res.data.pendingClarifications).toHaveLength(0);
    expect(res.data.cart.items).toHaveLength(3);
    expect(res.data.cart.totalMinor).toBe(108000);
    expect((await runCmd("sweets", "undo")).data.cart.items).toHaveLength(0);

    // CASE 6 (100000 + 80000 + 4500 + 12000 = 196500)
    res = await runCmd(
      "sweets",
      "Add one kilogram of Kaju Katli two kilograms of Motichoor Laddu three samosas and one box of Rasmalai",
    );
    expect(res.data.pendingClarifications).toHaveLength(0);
    expect(res.data.cart.items).toHaveLength(4);
    expect(res.data.cart.totalMinor).toBe(196500);
    expect((await runCmd("sweets", "undo")).data.cart.items).toHaveLength(0);

    // CASE 7 (100000 + 4500 + 12000 = 116500)
    res = await runCmd("sweets", "Kaju Katli 1 kg Samosa 3 pieces Rasmalai 1 box");
    expect(res.data.pendingClarifications).toHaveLength(0);
    expect(res.data.cart.items).toHaveLength(3);
    expect(res.data.cart.totalMinor).toBe(116500);
    expect((await runCmd("sweets", "undo")).data.cart.items).toHaveLength(0);

    // CASE 8: "एड वन किलो काजू कतली थ्री समोसे और वन बॉक्स रसमलाई" (100000 + 4500 + 12000 = 116500)
    res = await runCmd("sweets", "एड वन किलो काजू कतली थ्री समोसे और वन बॉक्स रसमलाई");
    expect(res.data.pendingClarifications).toHaveLength(0);
    expect(res.data.cart.items).toHaveLength(3);
    expect(res.data.cart.items.find((i) => i.variant_id === "sweets-S01")).toMatchObject({
      sku: "S01",
      qty_base: 1000,
      displayUnit: "kg",
      lineTotalMinor: 100000,
    });
    expect(res.data.cart.items.find((i) => i.variant_id === "sweets-S03")).toMatchObject({
      sku: "S03",
      qty_base: 3,
      displayUnit: "piece",
      lineTotalMinor: 4500,
    });
    expect(res.data.cart.items.find((i) => i.variant_id === "sweets-S04")).toMatchObject({
      sku: "S04",
      qty_base: 1,
      displayUnit: "box",
      lineTotalMinor: 12000,
    });
    expect(res.data.cart.totalMinor).toBe(116500);
    expect((await runCmd("sweets", "undo")).data.cart.items).toHaveLength(0);

    // Standalone Rasmalai box terminology equivalence checks (12000 each)
    for (const boxOrder of ["एक डब्बा रसमलाई", "One box of Rasmalai", "Rasmalai one box"]) {
      res = await runCmd("sweets", boxOrder);
      expect(res.data.pendingClarifications, boxOrder).toHaveLength(0);
      expect(res.data.cart.items, boxOrder).toHaveLength(1);
      expect(res.data.cart.items[0], boxOrder).toMatchObject({
        variant_id: "sweets-S04",
        qty_base: 1,
        displayUnit: "box",
        lineTotalMinor: 12000,
      });
      expect((await runCmd("sweets", "undo")).data.cart.items, boxOrder).toHaveLength(0);
    }
  });

  it("handles mixed mutations, partial unknown-product clauses, and negative/safety guards", async () => {
    // Partial valid + unknown item commits valid items and avoids duplicate additions
    const partial = await runCmd("sweets", "1 किलो काजू कतली 2 किलो अननोन मिठाई तीन समोसे");
    expect(partial.data.cart.items).toHaveLength(2);
    expect(partial.data.cart.totalMinor).toBe(104500);
    expect(partial.data.pendingClarifications[0]).toMatchObject({ kind: "UNKNOWN_PRODUCT" });
    expect(
      partial.data.outcomes.some((o) => o.reasonCode === "UNKNOWN_PRODUCT"),
    ).toBe(true);
    const dismiss = await runCmd("sweets", "discard pending");
    expect(dismiss.data.cart.items).toHaveLength(2);
    expect(dismiss.data.cart.totalMinor).toBe(104500);

    // Mixed remove and add in a single command
    const mixed = await runCmd("sweets", "दो समोसे हटाओ और एक डब्बा रसमलाई डाल दो");
    expect(mixed.data.cart.items.find((l) => l.variant_id === "sweets-S03")?.qty_base).toBe(1);
    expect(mixed.data.cart.items.find((l) => l.variant_id === "sweets-S04")).toMatchObject({
      qty_base: 1,
      lineTotalMinor: 12000,
    });

    // Price-point variant selector must not split into another item
    const price = await runCmd("grocery", "दो गुड डे पचास वाले");
    expect(price.data.cart.items).toHaveLength(1);
    expect(price.data.cart.items[0]).toMatchObject({
      variant_id: "grocery-G03",
      qty_base: 2,
      lineTotalMinor: 10000,
    });

    // Negation and non-billing speech must never mutate cart
    const gBefore = price.data.cart.totalMinor;
    const neg = await runCmd("grocery", "do not add two parle g");
    expect(neg.data.cart.totalMinor).toBe(gBefore);
    for (const nonBilling of ["good morning", "how are you", "please open menu"]) {
      const nb = await runCmd("grocery", nonBilling);
      expect(nb.data.cart.totalMinor, nonBilling).toBe(gBefore);
      expect(nb.data.pendingClarifications, nonBilling).toHaveLength(0);
    }
  });
});
