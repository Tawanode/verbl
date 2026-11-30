import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as actionsPost } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/actions/route";
import { POST as cartCreatePost } from "@/app/api/v1/stores/[storeId]/carts/route";
import { POST as commandPost } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/commands/route";
import type { CartSnapshot } from "@/application/cart";
import type { Outcome } from "@/application/cart-contracts";
import type { CatalogueEntry } from "@/application/repositories";
import { lineTotal } from "@/domain/commerce";
import { catalogueService } from "@/infrastructure/db/catalogue-service";
import { closeDatabase, database } from "@/infrastructure/db/connection.mts";
import { repository } from "@/infrastructure/db/repository";
import { seed } from "@/infrastructure/db/seed.mts";

let activeTempDir: string | null = null;

function freshDb() {
  if (activeTempDir) {
    closeDatabase();
    rmSync(activeTempDir, { recursive: true, force: true });
    activeTempDir = null;
  }
  activeTempDir = mkdtempSync(join(tmpdir(), "verbl-m727b-"));
  vi.stubEnv("DATABASE_PATH", join(activeTempDir, "store.db"));
  return database();
}

const postReq = (body: unknown) =>
  new Request("http://test/api", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

async function createIsolatedCart(storeId: string): Promise<string> {
  const res = await cartCreatePost(
    postReq({}),
    { params: Promise.resolve({ storeId }) },
  );
  expect(res.status).toBe(201);
  const body = (await res.json()) as { id: string };
  return body.id;
}

async function execCmd(
  storeId: string,
  cartId: string,
  expectedVersion: number,
  text: string,
  locale = "en-IN",
) {
  const res = await commandPost(
    postReq({
      commandId: randomUUID(),
      source: "voice",
      expectedVersion,
      text,
      locale,
    }),
    { params: Promise.resolve({ storeId, cartId }) },
  );
  const body = (await res.json()) as {
    cartVersion: number;
    cart: CartSnapshot;
    outcomes: Outcome[];
    pendingClarifications: CartSnapshot["pending"];
    feedback: string;
  };
  expect(res.status, `${storeId}/${text}`).toBe(200);
  return body;
}

async function adjustStockForTest(storeId: string, entry: CatalogueEntry, minStock: number) {
  if (entry.stockQty >= minStock) return;
  database()
    .prepare("UPDATE product_variants SET stock_qty = ? WHERE id = ? AND store_id = ?")
    .run(minStock, entry.variantId, storeId);
}

afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
  if (activeTempDir) {
    rmSync(activeTempDir, { recursive: true, force: true });
    activeTempDir = null;
  }
});

describe("M7.2.7B P0: exact Milk Cake regression, confirmations & duplicate pending guard", () => {
  it("executes the exact Milk Cake sequence without false fuzzy clarifications and preserves read-only queries before Undo", async () => {
    freshDb();
    const cartId = await createIsolatedCart("sweets");

    const s1 = await execCmd("sweets", cartId, 0, "Add 1 kg milk cake", "en-IN");
    expect(s1.outcomes[0]).toMatchObject({ intent: "ADD_ITEM", status: "applied" });
    expect(s1.pendingClarifications).toEqual([]);
    expect(s1.cart.items[0]).toMatchObject({ sku: "S08", qty_base: 1000 });
    expect(s1.cart.totalMinor).toBe(55000);

    const s2 = await execCmd("sweets", cartId, s1.cartVersion, "Make it 3 kg", "en-IN");
    expect(s2.outcomes[0]).toMatchObject({ intent: "SET_QUANTITY", status: "applied" });
    expect(s2.cart.items[0].qty_base).toBe(3000);
    expect(s2.cart.totalMinor).toBe(165000);

    // Exact observed physical mic phrase: must add directly with zero pending clarifications
    const s3 = await execCmd("sweets", cartId, s2.cartVersion, "1 किलो मिल्क केक ऐड कर दो", "hi-IN");
    expect(s3.outcomes[0]).toMatchObject({ intent: "ADD_ITEM", status: "applied" });
    expect(s3.pendingClarifications).toEqual([]);
    expect(s3.cart.items[0]).toMatchObject({ sku: "S08", qty_base: 4000 });
    expect(s3.cart.totalMinor).toBe(220000);

    const s4 = await execCmd("sweets", cartId, s3.cartVersion, "मिल्क केक का आधा कर दो", "hi-IN");
    expect(s4.cart.items[0].qty_base).toBe(2000);
    expect(s4.cart.totalMinor).toBe(110000);

    const s5 = await execCmd("sweets", cartId, s4.cartVersion, "Remove 500 grams of Milk Cake", "en-IN");
    expect(s5.cart.items[0].qty_base).toBe(1500);
    expect(s5.cart.totalMinor).toBe(82500);

    const qQty = await execCmd("sweets", cartId, s5.cartVersion, "How much Milk Cake is in the cart?", "en-IN");
    expect(qQty.cartVersion).toBe(s5.cartVersion);
    expect(qQty.cart.totalMinor).toBe(82500);
    expect(qQty.feedback).toContain("1.5 kg");

    const qPrice = await execCmd("sweets", cartId, s5.cartVersion, "What is the price of Milk Cake?", "en-IN");
    expect(qPrice.cartVersion).toBe(s5.cartVersion);
    expect(qPrice.feedback).toContain("₹550.00");

    // Read-only queries MUST NOT consume Undo history
    const undo = await execCmd("sweets", cartId, s5.cartVersion, "Undo the last action", "en-IN");
    expect(undo.cart.items[0].qty_base).toBe(2000);
    expect(undo.cart.totalMinor).toBe(110000);
  });

  it("prevents duplicate pending clarifications and confirms genuine fuzzy Milk Cake suggestions across EN/HI/HG affirmatives", async () => {
    freshDb();

    // Standalone "हां" with empty cart MUST NOT mutate anything
    const idleCart = await createIsolatedCart("sweets");
    const idleHaan = await execCmd("sweets", idleCart, 0, "हां", "hi-IN");
    expect(idleHaan.outcomes[0]).toMatchObject({ intent: "NO_ACTION", status: "rejected" });
    expect(idleHaan.cart.items).toEqual([]);

    const affirmatives = [
      "Yes",
      "Confirm",
      "Correct",
      "Yes, add it.",
      "हां।",
      "हाँ।",
      "जी हाँ।",
      "सही है।",
      "हाँ डाल दो।",
      "Haan add kar do",
    ];

    for (const affirm of affirmatives) {
      const cId = await createIsolatedCart("sweets");
      const fuzzy = await execCmd("sweets", cId, 0, "1 kg milky cake", "en-IN");
      expect(fuzzy.outcomes[0]).toMatchObject({
        intent: "ADD_ITEM",
        status: "ambiguous",
        reasonCode: "FUZZY_MATCH",
      });
      expect(fuzzy.pendingClarifications).toHaveLength(1);

      // Repeating identical uncertain command must NOT create a 2nd duplicate pending clarification
      const repeated = await execCmd("sweets", cId, fuzzy.cartVersion, "1 kg milky cake", "en-IN");
      expect(repeated.pendingClarifications).toHaveLength(1);
      expect(repeated.pendingClarifications[0].id).toBe(fuzzy.pendingClarifications[0].id);

      // Confirmation resolves the single pending record cleanly
      const confirmed = await execCmd("sweets", cId, repeated.cartVersion, affirm, "hi-IN");
      expect(confirmed.outcomes[0], affirm).toMatchObject({
        intent: "RESOLVE_VARIANT",
        status: "applied",
      });
      expect(confirmed.pendingClarifications).toEqual([]);
      expect(confirmed.cart.items[0]).toMatchObject({ sku: "S08", qty_base: 1000 });
      expect(confirmed.cart.totalMinor).toBe(55000);

      // Intentional repeat AFTER resolution adds a second kilogram normally
      const secondOrder = await execCmd("sweets", cId, confirmed.cartVersion, "Add 1 kg Milk Cake", "en-IN");
      expect(secondOrder.cart.items[0].qty_base).toBe(2000);
      expect(secondOrder.cart.totalMinor).toBe(110000);
    }

    // Multiple ambiguous candidates ("1 kg Barfi" / "1 kg Laddu") must NOT auto-resolve on "हां"
    const ambCart = await createIsolatedCart("sweets");
    const barfi = await execCmd("sweets", ambCart, 0, "1 kg Barfi", "en-IN");
    expect(barfi.pendingClarifications).toHaveLength(1);
    expect(barfi.pendingClarifications[0].candidateIds.length).toBeGreaterThanOrEqual(2);
    const yesOnAmb = await execCmd("sweets", ambCart, barfi.cartVersion, "हां", "hi-IN");
    expect(yesOnAmb.outcomes[0].status).toBe("rejected");
    expect(yesOnAmb.cart.items).toEqual([]);

    const ladduCart = await createIsolatedCart("sweets");
    const laddu = await execCmd("sweets", ladduCart, 0, "1 kg Laddu", "en-IN");
    expect(laddu.cart.items).toEqual([]);
    expect(laddu.pendingClarifications).toHaveLength(1);
    expect(laddu.pendingClarifications[0].candidateIds.length).toBeGreaterThanOrEqual(2);
  });
});

describe("M7.2.7B P0: Mixed-product orders & additive seed alias backfill", () => {
  it("executes all 4 mixed-product orders (A–D) and compound operations at authoritative seeded totals", async () => {
    freshDb();

    // Order A: ₹825
    const cartA = await createIsolatedCart("sweets");
    const resA = await execCmd(
      "sweets",
      cartA,
      0,
      "Add one kilogram of Milk Cake, half a kilo of Jalebi, three Kachoris and half a litre of Lassi.",
      "en-IN",
    );
    expect(resA.pendingClarifications).toEqual([]);
    expect(resA.cart.items).toHaveLength(4);
    expect(resA.cart.totalMinor).toBe(82500);

    // Order B: ₹1,230
    const cartB = await createIsolatedCart("sweets");
    const resB = await execCmd(
      "sweets",
      cartB,
      0,
      "दो किलो पेड़ा आधा किलो कलाकंद और चार गुलाब जामुन डाल दो।",
      "hi-IN",
    );
    expect(resB.pendingClarifications).toEqual([]);
    expect(resB.cart.items).toHaveLength(3);
    expect(resB.cart.totalMinor).toBe(123000);

    // Order C: ₹390
    const cartC = await createIsolatedCart("sweets");
    const resC = await execCmd(
      "sweets",
      cartC,
      0,
      "Add 500 grams of Coconut Barfi and 250 grams of Chocolate Barfi.",
      "en-IN",
    );
    expect(resC.pendingClarifications).toEqual([]);
    expect(resC.cart.items).toHaveLength(2);
    expect(resC.cart.totalMinor).toBe(39000);

    // Order D: ₹260
    const cartD = await createIsolatedCart("sweets");
    const resD = await execCmd(
      "sweets",
      cartD,
      0,
      "आधा किलो नमकीन, one litre Lassi और दो कचौरी add कर दो।",
      "hi-IN",
    );
    expect(resD.pendingClarifications).toEqual([]);
    expect(resD.cart.items).toHaveLength(3);
    expect(resD.cart.totalMinor).toBe(26000);

    // Compound adjustment on populated cart: seed 1 kg Namkeen + 1 kg Dhokla, then compound
    const cartComp = await createIsolatedCart("sweets");
    const seedComp = await execCmd(
      "sweets",
      cartComp,
      0,
      "Add 1 kg Namkeen and 1 kg Dhokla",
      "en-IN",
    );
    const comp = await execCmd(
      "sweets",
      cartComp,
      seedComp.cartVersion,
      "Remove 250 grams of Namkeen and make Dhokla double.",
      "en-IN",
    );
    expect(comp.cart.items.find((l) => l.sku === "S18")?.qty_base).toBe(750);
    expect(comp.cart.items.find((l) => l.sku === "S16")?.qty_base).toBe(2000);
    // 750/1000 * 22000 + 2000/1000 * 24000 = 16500 + 48000 = 64500
    expect(comp.cart.totalMinor).toBe(64500);
  });

  it("backfills missing seeded aliases onto persisted DBs without overwriting merchant data", async () => {
    const db = freshDb();
    // Simulate older persisted DB missing S08 Hindi alias while merchant modified S08 price & added custom alias
    db.prepare("DELETE FROM product_aliases WHERE store_id='sweets' AND variant_id='sweets-S08'").run();
    db.prepare("UPDATE product_variants SET rate_minor = 60000 WHERE id = 'sweets-S08'").run();
    db.prepare(
      "INSERT INTO product_aliases(id,store_id,variant_id,alias,normalized_alias,locale,source,created_at) VALUES (?,?,?,?,?,?,'MERCHANT_CONFIRMED',?)",
    ).run("merch-1", "sweets", "sweets-S08", "Alwar Mawa", "alwar mawa", "en-IN", Date.now());

    // Re-running seed() must add "मिल्क केक" additively WITHOUT resetting rate 60000 or erasing merchant alias
    seed(db);

    const entry = repository(db).catalogue("sweets").find((e) => e.sku === "S08");
    expect(entry?.rateMinor).toBe(60000);
    const aliasTexts = entry?.aliases.map((a) => a.alias) ?? [];
    expect(aliasTexts).toContain("Alwar Mawa");
    expect(aliasTexts).toContain("मिल्क केक");
  });
});

describe("M7.2.7B Universal Seeded Matrix: Sweet Shop (20 SKUs) & General Store (20 SKUs)", () => {
  it("verifies applicable billing operations, transforms, queries, undo, and unit rejection across every active Sweet Shop SKU", async () => {
    const db = freshDb();
    const catalogue = repository(db).catalogue("sweets");
    expect(catalogue).toHaveLength(20);

    for (const entry of catalogue) {
      await adjustStockForTest("sweets", entry, 50000);
      const cartId = await createIsolatedCart("sweets");
      const devAlias = entry.aliases.find((a) => /[\u0900-\u097F]/u.test(a.alias) && a.alias !== "laddu" && a.alias !== "लड्डू")?.alias;

      const addUnit = entry.dimension === "MASS" ? "kg" : entry.dimension === "VOLUME" ? "L" : entry.displayUnit;
      const basePerAdd = entry.dimension === "MASS" || entry.dimension === "VOLUME" ? 1000 : 2;
      const addText = entry.dimension === "COUNT" ? `Add 2 ${addUnit} ${entry.label}` : `Add 1 ${addUnit} ${entry.label}`;

      // 1. English add
      let res = await execCmd("sweets", cartId, 0, addText, "en-IN");
      expect(res.outcomes[0], entry.sku).toMatchObject({ intent: "ADD_ITEM", status: "applied" });
      expect(res.cart.items[0].variant_id).toBe(entry.variantId);
      expect(res.cart.items[0].qty_base).toBe(basePerAdd);
      expect(res.cart.totalMinor).toBe(lineTotal(basePerAdd, entry.rateMinor, entry.priceBasisQty));

      // 2. Increment using Hindi alias when available + Hinglish
      const incQtyBase = entry.dimension === "COUNT" ? 2 : 500;
      const hiCmd = devAlias
        ? entry.dimension === "MASS"
          ? `500 ग्राम ${devAlias} और डाल दो`
          : entry.dimension === "VOLUME"
            ? `500 ml ${devAlias} और डाल दो`
            : `2 ${devAlias} और डाल दो`
        : entry.dimension === "COUNT"
          ? `Add 2 more ${entry.label}`
          : `Add 500 ${entry.dimension === "MASS" ? "grams" : "ml"} more ${entry.label}`;
      res = await execCmd("sweets", cartId, res.cartVersion, hiCmd, "hi-IN");
      const afterInc = basePerAdd + incQtyBase;
      expect(res.cart.items[0].qty_base, `${entry.sku} inc`).toBe(afterInc);
      expect(res.cart.totalMinor).toBe(lineTotal(afterInc, entry.rateMinor, entry.priceBasisQty));

      // 3. Decrement
      const decCmd =
        entry.dimension === "COUNT"
          ? `Remove 1 ${entry.label}`
          : `Remove 500 ${entry.dimension === "MASS" ? "grams" : "ml"} of ${entry.label}`;
      const afterDec = afterInc - (entry.dimension === "COUNT" ? 1 : 500);
      res = await execCmd("sweets", cartId, res.cartVersion, decCmd, "en-IN");
      expect(res.cart.items[0].qty_base, `${entry.sku} dec`).toBe(afterDec);

      // 4. Set quantity (to 2 kg / 2 L / 4 count)
      const setQtyBase = entry.dimension === "COUNT" ? 4 : 2000;
      const setCmd =
        entry.dimension === "COUNT"
          ? `Set ${entry.label} to 4`
          : `Set ${entry.label} to 2 ${addUnit}`;
      res = await execCmd("sweets", cartId, res.cartVersion, setCmd, "en-IN");
      expect(res.cart.items[0].qty_base, `${entry.sku} set`).toBe(setQtyBase);

      // 5. Half transformation -> 1000 / 2
      res = await execCmd("sweets", cartId, res.cartVersion, `Make ${entry.label} half`, "en-IN");
      const afterHalf = setQtyBase / 2;
      expect(res.cart.items[0].qty_base, `${entry.sku} half`).toBe(afterHalf);

      // 6. Double transformation -> back to 2000 / 4
      res = await execCmd("sweets", cartId, res.cartVersion, `Double ${entry.label}`, "en-IN");
      expect(res.cart.items[0].qty_base, `${entry.sku} double`).toBe(setQtyBase);

      // 7. Read-only quantity query + Undo
      const q = await execCmd("sweets", cartId, res.cartVersion, `How much ${entry.label} is in the cart?`, "en-IN");
      expect(q.cartVersion).toBe(res.cartVersion);
      res = await execCmd("sweets", cartId, res.cartVersion, "Undo", "en-IN");
      expect(res.cart.items[0].qty_base, `${entry.sku} undo`).toBe(afterHalf);

      // 8. Invalid unit rejection never mutates cart
      const badUnitCmd =
        entry.dimension === "MASS"
          ? `Add 2 litres of ${entry.label}`
          : entry.dimension === "VOLUME"
            ? `Add 2 kg ${entry.label}`
            : `Add 2 litres of ${entry.label}`;
      const bad = await execCmd("sweets", cartId, res.cartVersion, badUnitCmd, "en-IN");
      expect(bad.outcomes[0], `${entry.sku} bad unit`).toMatchObject({ status: "rejected", reasonCode: "INVALID_UNIT" });
      expect(bad.cart.items[0].qty_base).toBe(afterHalf);

      // 9. Odd count half safeguard (e.g. 3 count cannot silently round to 1 or 2)
      if (entry.dimension === "COUNT") {
        const setThree = await execCmd("sweets", cartId, res.cartVersion, `Set ${entry.label} to 3`, "en-IN");
        const badHalf = await execCmd("sweets", cartId, setThree.cartVersion, `Make ${entry.label} half`, "en-IN");
        expect(badHalf.outcomes[0].status).toBe("rejected");
        expect(badHalf.cart.items[0].qty_base).toBe(3);
        res = setThree;
      }

      // 10. Complete removal (using Hinglish "hata do")
      const removed = await execCmd("sweets", cartId, res.cartVersion, `${entry.label} hata do`, "hi-IN");
      expect(removed.cart.items).toEqual([]);
      expect(removed.cart.totalMinor).toBe(0);
    }
  });

  it("verifies all 20 active General Store SKUs plus variant family ambiguity protection", async () => {
    const db = freshDb();
    const catalogue = repository(db).catalogue("grocery");
    expect(catalogue).toHaveLength(20);

    // Ambiguity check: shared families must ask rather than guess arbitrarily
    for (const ambText of ["Add 2 Good Day", "Add 2 Maggi", "Add 2 Parle-G", "Add 1 kg Dal"]) {
      const cId = await createIsolatedCart("grocery");
      const r = await execCmd("grocery", cId, 0, ambText, "en-IN");
      expect(r.cart.items, ambText).toEqual([]);
      expect(r.pendingClarifications.length, ambText).toBeGreaterThanOrEqual(1);
    }

    for (const entry of catalogue) {
      await adjustStockForTest("grocery", entry, 50000);
      const cartId = await createIsolatedCart("grocery");
      // Use clean exact phrase (label for unique SKUs; SKU or price point for price-point families)
      const targetName = entry.label.includes("₹")
        ? entry.sku
        : entry.label.replace(/\s*\(loose demo\)/i, "").trim();
      const addUnit = entry.dimension === "MASS" ? "kg" : entry.dimension === "VOLUME" ? "L" : entry.displayUnit;
      const basePerAdd = entry.dimension === "MASS" || entry.dimension === "VOLUME" ? 1000 : 2;
      const addText = entry.dimension === "COUNT" ? `Add 2 ${addUnit} ${targetName}` : `Add 1 ${addUnit} ${targetName}`;

      let res = await execCmd("grocery", cartId, 0, addText, "en-IN");
      expect(res.outcomes[0], entry.sku).toMatchObject({ intent: "ADD_ITEM", status: "applied" });
      expect(res.cart.items[0].variant_id).toBe(entry.variantId);
      expect(res.cart.items[0].qty_base).toBe(basePerAdd);
      expect(res.cart.totalMinor).toBe(lineTotal(basePerAdd, entry.rateMinor, entry.priceBasisQty));

      res = await execCmd("grocery", cartId, res.cartVersion, `Double ${targetName}`, "en-IN");
      expect(res.cart.items[0].qty_base, `${entry.sku} double`).toBe(basePerAdd * 2);

      const q = await execCmd("grocery", cartId, res.cartVersion, `How much ${targetName} is in the cart?`, "en-IN");
      expect(q.cartVersion).toBe(res.cartVersion);

      const undo = await execCmd("grocery", cartId, res.cartVersion, "Undo", "en-IN");
      expect(undo.cart.items[0].qty_base).toBe(basePerAdd);

      const badUnit =
        entry.dimension === "VOLUME" ? `Add 2 kg ${targetName}` : `Add 2 litres of ${targetName}`;
      const badRes = await execCmd("grocery", cartId, undo.cartVersion, badUnit, "en-IN");
      expect(badRes.outcomes[0]).toMatchObject({ status: "rejected", reasonCode: "INVALID_UNIT" });

      const removed = await execCmd("grocery", cartId, undo.cartVersion, `Remove ${targetName}`, "en-IN");
      expect(removed.cart.items).toEqual([]);
      expect(removed.cart.totalMinor).toBe(0);
    }

    // Price-point variant selection still resolves Good Day ₹50 unambiguously via natural Hindi
    const gdCart = await createIsolatedCart("grocery");
    const gdAmb = await execCmd("grocery", gdCart, 0, "do Good Day", "hi-IN");
    expect(gdAmb.pendingClarifications).toHaveLength(1);
    const gdPick = await execCmd("grocery", gdCart, gdAmb.cartVersion, "pachaas wala", "hi-IN");
    expect(gdPick.cart.items[0]).toMatchObject({ sku: "G03", qty_base: 2 });
    expect(gdPick.cart.totalMinor).toBe(10000);
  });
});

describe("M7.2.7B Dynamically Created Products: 100% Catalogue Independence (§9)", () => {
  it("supports brand-new MASS, COUNT, VOLUME, LENGTH, similar-name, and multi-variant products without parser changes", async () => {
    const db = freshDb();
    const svc = catalogueService(db);

    const massItem = svc.create("sweets", {
      productName: "Kesar Mawa",
      category: null,
      sku: "C-KM",
      label: "Kesar Mawa",
      barcode: null,
      dimension: "MASS",
      displayUnit: "g",
      priceBasisQty: 1000,
      rateMinor: 80000,
      openingQty: 5000,
      lowStockQty: 500,
      attributes: {},
      aliases: ["केसर मावा"],
    });
    const countItem = svc.create("sweets", {
      productName: "Rose Syrup Bottle",
      category: null,
      sku: "C-RS",
      label: "Rose Syrup Bottle",
      barcode: null,
      dimension: "COUNT",
      displayUnit: "packet",
      priceBasisQty: 1,
      rateMinor: 12000,
      openingQty: 30,
      lowStockQty: 5,
      attributes: {},
      aliases: ["गुलाब शरबत बॉटल"],
    });
    const volItem = svc.create("sweets", {
      productName: "Badam Thandai",
      category: null,
      sku: "C-BT",
      label: "Badam Thandai",
      barcode: null,
      dimension: "VOLUME",
      displayUnit: "mL",
      priceBasisQty: 1000,
      rateMinor: 20000,
      openingQty: 5000,
      lowStockQty: 500,
      attributes: {},
      aliases: ["बादाम ठंडाई"],
    });
    const lengthItem = svc.create("grocery", {
      productName: "Decorative Ribbon",
      category: null,
      sku: "C-DR",
      label: "Decorative Ribbon",
      barcode: null,
      dimension: "LENGTH",
      displayUnit: "cm",
      priceBasisQty: 100,
      rateMinor: 5000,
      openingQty: 2000,
      lowStockQty: 100,
      attributes: {},
      aliases: ["सजावटी रिबन"],
    });
    svc.create("sweets", {
      productName: "Cardamom Biscuit",
      category: null,
      sku: "C-CB",
      label: "Cardamom Biscuit",
      barcode: null,
      dimension: "COUNT",
      displayUnit: "packet",
      priceBasisQty: 1,
      rateMinor: 4000,
      openingQty: 20,
      lowStockQty: 2,
      attributes: {},
      aliases: [],
    });
    svc.create("sweets", {
      productName: "Cardamom Toast",
      category: null,
      sku: "C-CT",
      label: "Cardamom Toast",
      barcode: null,
      dimension: "COUNT",
      displayUnit: "packet",
      priceBasisQty: 1,
      rateMinor: 4500,
      openingQty: 20,
      lowStockQty: 2,
      attributes: {},
      aliases: [],
    });
    const tinSmall = svc.create("sweets", {
      productName: "Festival Gift Tin",
      category: null,
      sku: "C-FT1",
      label: "Festival Gift Tin ₹250",
      barcode: null,
      dimension: "COUNT",
      displayUnit: "box",
      priceBasisQty: 1,
      rateMinor: 25000,
      openingQty: 20,
      lowStockQty: 2,
      attributes: { price_point_minor: 25000 },
      aliases: ["फेस्टिवल गिफ्ट टिन"],
    });
    svc.create("sweets", {
      productId: tinSmall.productId,
      category: null,
      sku: "C-FT2",
      label: "Festival Gift Tin ₹500",
      barcode: null,
      dimension: "COUNT",
      displayUnit: "box",
      priceBasisQty: 1,
      rateMinor: 50000,
      openingQty: 20,
      lowStockQty: 2,
      attributes: { price_point_minor: 50000 },
      aliases: ["फेस्टिवल गिफ्ट टिन"],
    });

    // Multi-product order mixing brand-new MASS + COUNT + VOLUME items at authoritative prices
    const cId = await createIsolatedCart("sweets");
    const rMulti = await execCmd(
      "sweets",
      cId,
      0,
      "Add 500 grams केसर मावा, 2 packets Rose Syrup Bottle and 500 ml बादाम ठंडाई",
      "en-IN",
    );
    expect(rMulti.pendingClarifications).toEqual([]);
    expect(rMulti.cart.items).toHaveLength(3);
    // 500g * 80000/1000 (40000) + 2 * 12000 (24000) + 500ml * 20000/1000 (10000) = 74000
    expect(rMulti.cart.totalMinor).toBe(74000);

    // Query & transform custom product without rebuild
    const qCustom = await execCmd("sweets", cId, rMulti.cartVersion, "How much Kesar Mawa is in the cart?", "en-IN");
    expect(qCustom.cartVersion).toBe(rMulti.cartVersion);
    const rDouble = await execCmd("sweets", cId, rMulti.cartVersion, "Double Rose Syrup Bottle", "en-IN");
    expect(rDouble.cart.items.find((l) => l.variant_id === countItem.variantId)?.qty_base).toBe(4);
    expect(rDouble.cart.totalMinor).toBe(98000);

    // Live alias addition without app rebuild
    svc.edit("sweets", volItem.variantId, {
      expectedRevision: volItem.revision,
      aliases: ["बादाम ठंडाई", "Royal Almond Drink"],
    });
    const rAlias = await execCmd("sweets", cId, rDouble.cartVersion, "Remove Royal Almond Drink", "en-IN");
    expect(rAlias.cart.items.some((l) => l.variant_id === volItem.variantId)).toBe(false);
    expect(rAlias.cart.totalMinor).toBe(88000);

    // Multi-variant custom product clarifies cleanly, then resolves via price-point selector
    const vCart = await createIsolatedCart("sweets");
    const vAmb = await execCmd("sweets", vCart, 0, "Add 2 Festival Gift Tin", "en-IN");
    expect(vAmb.pendingClarifications).toHaveLength(1);
    const vPick = await execCmd("sweets", vCart, vAmb.cartVersion, "250 वाला", "hi-IN");
    expect(vPick.cart.items[0]).toMatchObject({ variant_id: tinSmall.variantId, qty_base: 2 });
    expect(vPick.cart.totalMinor).toBe(50000);

    // Similar-name custom products clarify safely
    const simCart = await createIsolatedCart("sweets");
    const sim = await execCmd("sweets", simCart, 0, "Add 2 Cardamom", "en-IN");
    expect(sim.cart.items).toEqual([]);
    expect(sim.pendingClarifications.length).toBeGreaterThanOrEqual(1);

    // LENGTH dimension product works end-to-end in grocery
    const lenCart = await createIsolatedCart("grocery");
    const l1 = await execCmd("grocery", lenCart, 0, "Add 2 metres Decorative Ribbon", "en-IN");
    expect(l1.cart.items[0]).toMatchObject({ variant_id: lengthItem.variantId, qty_base: 200 });
    expect(l1.cart.totalMinor).toBe(10000);
    const l2 = await execCmd("grocery", lenCart, l1.cartVersion, "Remove 50 cm Decorative Ribbon", "en-IN");
    expect(l2.cart.items[0].qty_base).toBe(150);
    expect(l2.cart.totalMinor).toBe(7500);

    // Cross-store isolation: grocery cannot bill sweets' Kesar Mawa
    const crossStore = await execCmd("grocery", lenCart, l2.cartVersion, "Add 1 kg Kesar Mawa", "en-IN");
    expect(crossStore.cart.items.some((l) => l.variant_id === massItem.variantId)).toBe(false);

    // Inactive product cannot be billed
    svc.edit("sweets", massItem.variantId, {
      expectedRevision: massItem.revision,
      active: false,
    });
    const inactCart = await createIsolatedCart("sweets");
    const inactRes = await execCmd("sweets", inactCart, 0, "Add 1 kg Kesar Mawa", "en-IN");
    expect(inactRes.cart.items).toEqual([]);

    // Sanity check CANCEL_CART works cleanly with actions route
    const cancelRes = await actionsPost(
      postReq({ commandId: randomUUID(), expectedVersion: crossStore.cartVersion, source: "touch", actions: [{ kind: "CANCEL_CART" }] }),
      { params: Promise.resolve({ storeId: "grocery", cartId: lenCart }) },
    );
    expect(cancelRes.status).toBe(200);
  });
});
