import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cartService } from "@/infrastructure/db/cart-service";
import { catalogueService } from "@/infrastructure/db/catalogue-service";
import { closeDatabase, database } from "@/infrastructure/db/connection.mts";
import { repository } from "@/infrastructure/db/repository";
import { isLikelyIncompleteFragment } from "@/intelligence/alternatives";
import { parseCheckoutVoiceCommand } from "@/intelligence/checkout-commands";
import { executeVoiceOrTextCommand } from "@/intelligence/command-service";

let tempDir: string | null = null;

function freshDb() {
  if (tempDir) {
    closeDatabase();
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
  tempDir = mkdtempSync(join(tmpdir(), "verbl-m7213-"));
  vi.stubEnv("DATABASE_PATH", join(tempDir, "store.db"));
  return database();
}

function runVoice(
  db: ReturnType<typeof database>,
  storeId: string,
  cartId: string,
  expectedVersion: number,
  text: string,
  locale = "en-IN",
) {
  return executeVoiceOrTextCommand(db, storeId, cartId, {
    commandId: randomUUID(),
    source: "voice",
    expectedVersion,
    text,
    locale,
  });
}

function pendingQuantity(res: ReturnType<typeof executeVoiceOrTextCommand>) {
  return (res.cart.pending[0]?.proposal as { quantity?: unknown } | undefined)?.quantity;
}

afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
});

describe("M7.2.13: intelligent default quantities & minimal clarifications", () => {
  it("Defect A: adds 1 Soap bar without quantity clarification (₹150 -> ₹185) and increments on repeat", () => {
    const db = freshDb();
    const svc = cartService(db);
    const cart = svc.create("grocery");

    // Seed General Store cart to ₹150: 2 kg wheat flour (₹80) + 1 L milk (₹60) + 1 Parle-G ₹10 (₹10)
    let version = runVoice(db, "grocery", cart.id, 0, "2 kg wheat flour").cartVersion;
    version = runVoice(db, "grocery", cart.id, version, "1 litre milk").cartVersion;
    const seeded = runVoice(db, "grocery", cart.id, version, "Parle-G ten rupees");
    expect(seeded.cart.totalMinor).toBe(15000);
    expect(seeded.cart.pending).toHaveLength(0);

    // Mention "Soap bar" without quantity -> immediate qty 1 add (₹150 -> ₹185), zero pending clarification
    const soap = runVoice(db, "grocery", cart.id, seeded.cartVersion, "Soap bar");
    expect(soap.outcomes).toHaveLength(1);
    expect(soap.outcomes[0]).toMatchObject({
      intent: "ADD_ITEM",
      status: "applied",
      affectedVariantIds: ["grocery-G18"],
    });
    expect(soap.cart.pending).toHaveLength(0);
    expect(soap.cart.totalMinor).toBe(18500);
    const soapLine = soap.cart.items.find((line) => line.variant_id === "grocery-G18");
    expect(soapLine?.qty_base).toBe(1);
    expect(soapLine?.lineTotalMinor).toBe(3500);

    // Repeating "Soap bar" on a fresh cart increments qty 1 -> 2 (₹35 -> ₹70), never overwrites
    const repeatCart = svc.create("grocery");
    const first = runVoice(db, "grocery", repeatCart.id, 0, "Soap bar");
    expect(first.cart.totalMinor).toBe(3500);
    expect(first.cart.items[0]?.qty_base).toBe(1);

    const second = runVoice(db, "grocery", repeatCart.id, first.cartVersion, "Soap bar");
    expect(second.outcomes[0]?.status).toBe("applied");
    expect(second.cart.pending).toHaveLength(0);
    expect(second.cart.totalMinor).toBe(7000);
    expect(second.cart.items[0]?.qty_base).toBe(2);
  });

  it("Defect B: recovers 'And one good date and rupees' retaining qty 1 and asks variant prices cleanly", () => {
    const db = freshDb();
    const svc = cartService(db);

    const c = svc.create("grocery");
    const res = runVoice(db, "grocery", c.id, 0, "And one good date and rupees");
    expect(res.outcomes).toHaveLength(1);
    expect(res.outcomes[0]).toMatchObject({
      intent: "ADD_ITEM",
      status: "ambiguous",
      reasonCode: "FUZZY_MATCH",
    });
    expect(res.cart.items).toHaveLength(0); // Never blindly assumes ₹10
    expect(res.cart.pending).toHaveLength(1);
    expect(res.cart.pending[0]?.candidateIds).toHaveLength(3);
    expect(pendingQuantity(res)).toMatchObject({
      numerator: 1,
      denominator: 1,
      unit: "packet",
    });
    expect(res.feedback).toBe("Which Good Day variant? ₹10, ₹20 or ₹50?");

    // All natural variant replies resolve qty=1 cleanly with zero duplicate pending items
    const expectedTotalsByReply: Array<[string, number, string]> = [
      ["Ten", 1000, "grocery-G01"],
      ["Ten rupees", 1000, "grocery-G01"],
      ["The ten-rupee one", 1000, "grocery-G01"],
      ["Twenty rupees", 2000, "grocery-G02"],
      ["Fifty wala", 5000, "grocery-G03"],
      ["दस वाला", 1000, "grocery-G01"],
      ["बीस रुपये वाला", 2000, "grocery-G02"],
    ];

    for (const [reply, expectedMinor, expectedVariant] of expectedTotalsByReply) {
      const vc = svc.create("grocery");
      const open = runVoice(db, "grocery", vc.id, 0, "And one good date and rupees");
      expect(open.cart.pending).toHaveLength(1);
      const resolved = runVoice(db, "grocery", vc.id, open.cartVersion, reply);
      expect(resolved.outcomes[0]?.status, reply).toBe("applied");
      expect(resolved.cart.pending, reply).toHaveLength(0);
      expect(resolved.cart.items, reply).toHaveLength(1);
      expect(resolved.cart.items[0]?.variant_id, reply).toBe(expectedVariant);
      expect(resolved.cart.items[0]?.qty_base, reply).toBe(1);
      expect(resolved.cart.totalMinor, reply).toBe(expectedMinor);
    }

    // Maggi variant family in Hindi feminine "चौदह वाली"
    const mc = svc.create("grocery");
    const openMaggi = runVoice(db, "grocery", mc.id, 0, "Maggi");
    expect(openMaggi.outcomes[0]?.status).toBe("ambiguous");
    expect(openMaggi.feedback).toBe("Which Maggi variant? ₹14 or ₹28?");
    const maggiResolved = runVoice(db, "grocery", mc.id, openMaggi.cartVersion, "चौदह वाली", "hi-IN");
    expect(maggiResolved.outcomes[0]?.status).toBe("applied");
    expect(maggiResolved.cart.items[0]?.variant_id).toBe("grocery-G04");
    expect(maggiResolved.cart.items[0]?.qty_base).toBe(1);
    expect(maggiResolved.cart.totalMinor).toBe(1400);
  });

  it("handles General Store and Sweet Shop EN/HI/HG COUNT defaults, packaging fallbacks, and MASS/VOLUME clarifications", () => {
    const db = freshDb();
    const svc = cartService(db);

    // General Store direct COUNT adds (qty=1, zero pending)
    const directGeneral: Array<[string, string, string, number]> = [
      ["Soap bar", "grocery-G18", "en-IN", 3500],
      ["Add soap", "grocery-G18", "en-IN", 3500],
      ["Salt packet", "grocery-G12", "en-IN", 2500],
      ["Detergent packet", "grocery-G20", "en-IN", 5000],
      ["साबुन", "grocery-G18", "hi-IN", 3500],
      ["एक साबुन", "grocery-G18", "hi-IN", 3500],
      ["Good Day 20 rupees", "grocery-G02", "en-IN", 2000],
      ["Good Day ten rupees", "grocery-G01", "en-IN", 1000],
      ["Maggi fourteen rupees", "grocery-G04", "en-IN", 1400],
      ["Parle-G five rupees", "grocery-G09", "en-IN", 500],
    ];
    for (const [utterance, variantId, locale, expectedMinor] of directGeneral) {
      const c = svc.create("grocery");
      const r = runVoice(db, "grocery", c.id, 0, utterance, locale);
      expect(r.outcomes[0]?.status, utterance).toBe("applied");
      expect(r.cart.pending, utterance).toHaveLength(0);
      expect(r.cart.items[0]?.variant_id, utterance).toBe(variantId);
      expect(r.cart.items[0]?.qty_base, utterance).toBe(1);
      expect(r.cart.totalMinor, utterance).toBe(expectedMinor);
    }

    // Bare "Good Day" defaults qty 1 and asks variant; "Two Good Day" retains qty 2
    const gdOne = runVoice(db, "grocery", svc.create("grocery").id, 0, "Good Day");
    expect(gdOne.outcomes[0]?.status).toBe("ambiguous");
    expect(pendingQuantity(gdOne)).toMatchObject({ numerator: 1, denominator: 1, unit: "packet" });
    expect(gdOne.feedback).toBe("Which Good Day variant? ₹10, ₹20 or ₹50?");

    const gdTwo = runVoice(db, "grocery", svc.create("grocery").id, 0, "Two Good Day");
    expect(gdTwo.outcomes[0]?.status).toBe("ambiguous");
    expect(pendingQuantity(gdTwo)).toMatchObject({ numerator: 2, denominator: 1, unit: "packet" });

    // Sugar & Milk (MASS/VOLUME) still clarify quantity and complete on reply
    const sugarCart = svc.create("grocery");
    const sugarAsk = runVoice(db, "grocery", sugarCart.id, 0, "Sugar");
    expect(sugarAsk.outcomes[0]).toMatchObject({ status: "ambiguous", reasonCode: "MISSING_QUANTITY" });
    const sugarDone = runVoice(db, "grocery", sugarCart.id, sugarAsk.cartVersion, "1 kg");
    expect(sugarDone.outcomes[0]?.status).toBe("applied");
    expect(sugarDone.cart.items[0]?.qty_base).toBe(1000);
    expect(sugarDone.cart.totalMinor).toBe(4500);

    const milkCart = svc.create("grocery");
    const milkAsk = runVoice(db, "grocery", milkCart.id, 0, "Milk");
    expect(milkAsk.outcomes[0]).toMatchObject({ status: "ambiguous", reasonCode: "MISSING_QUANTITY" });
    const milkDone = runVoice(db, "grocery", milkCart.id, milkAsk.cartVersion, "1 litre");
    expect(milkDone.outcomes[0]?.status).toBe("applied");
    expect(milkDone.cart.items[0]?.qty_base).toBe(1000);
    expect(milkDone.cart.totalMinor).toBe(6000);

    // Sweet Shop direct COUNT adds (qty=1, zero pending) + universal trailing packaging unit fallback ("रसमलाई का डब्बा")
    const directSweets: Array<[string, string, string]> = [
      ["Samosa", "sweets-S03", "en-IN"],
      ["Kachori", "sweets-S15", "en-IN"],
      ["Gulab Jamun", "sweets-S05", "en-IN"],
      ["Rasmalai box", "sweets-S04", "en-IN"],
      ["Gift Box small", "sweets-S20", "en-IN"],
      ["समोसा", "sweets-S03", "hi-IN"],
      ["समोसा डाल दो", "sweets-S03", "hi-IN"],
      ["रसमलाई का डब्बा", "sweets-S04", "hi-IN"],
    ];
    for (const [utterance, variantId, locale] of directSweets) {
      const c = svc.create("sweets");
      const r = runVoice(db, "sweets", c.id, 0, utterance, locale);
      expect(r.outcomes[0]?.status, utterance).toBe("applied");
      expect(r.cart.pending, utterance).toHaveLength(0);
      expect(r.cart.items[0]?.variant_id, utterance).toBe(variantId);
      expect(r.cart.items[0]?.qty_base, utterance).toBe(1);
    }

    // Sweet Shop Kaju Katli (MASS) & Lassi (VOLUME) retain quantity clarifications
    const kajuCart = svc.create("sweets");
    const kajuAsk = runVoice(db, "sweets", kajuCart.id, 0, "Kaju Katli");
    expect(kajuAsk.outcomes[0]).toMatchObject({ status: "ambiguous", reasonCode: "MISSING_QUANTITY" });
    const kajuDone = runVoice(db, "sweets", kajuCart.id, kajuAsk.cartVersion, "500 gram");
    expect(kajuDone.outcomes[0]?.status).toBe("applied");
    expect(kajuDone.cart.items[0]?.qty_base).toBe(500);
    expect(kajuDone.cart.totalMinor).toBe(50000);

    const lassiCart = svc.create("sweets");
    const lassiAsk = runVoice(db, "sweets", lassiCart.id, 0, "Lassi");
    expect(lassiAsk.outcomes[0]).toMatchObject({ status: "ambiguous", reasonCode: "MISSING_QUANTITY" });
    const lassiDone = runVoice(db, "sweets", lassiCart.id, lassiAsk.cartVersion, "500 ml");
    expect(lassiDone.outcomes[0]?.status).toBe("applied");
    expect(lassiDone.cart.items[0]?.qty_base).toBe(500);
  });

  it("applies defaults universally across all active COUNT SKUs, continuous SKUs, and custom merchant products without SKU hardcoding", () => {
    const db = freshDb();
    const svc = cartService(db);
    const catSvc = catalogueService(db);
    const repo = repository(db);

    for (const storeId of ["grocery", "sweets"] as const) {
      const entries = repo.catalogue(storeId);
      const countEntries = entries.filter((e) => e.dimension === "COUNT");
      expect(countEntries.length).toBeGreaterThan(0);

      for (const entry of countEntries) {
        const cart = svc.create(storeId);
        const res = runVoice(db, storeId, cart.id, 0, entry.label);
        expect(res.outcomes[0]?.status, `${storeId}:${entry.sku}:${entry.label}`).toBe("applied");
        expect(res.cart.pending, `${storeId}:${entry.sku}`).toHaveLength(0);
        expect(res.cart.items[0]?.variant_id, `${storeId}:${entry.sku}`).toBe(entry.variantId);
        expect(res.cart.items[0]?.qty_base, `${storeId}:${entry.sku}`).toBe(1);
      }

      const massEntry = entries.find((e) => e.dimension === "MASS");
      if (massEntry) {
        const res = runVoice(db, storeId, svc.create(storeId).id, 0, massEntry.label);
        expect(res.outcomes[0]).toMatchObject({ status: "ambiguous", reasonCode: "MISSING_QUANTITY" });
      }
      const volEntries = entries.filter((e) => e.dimension === "VOLUME");
      for (const volEntry of volEntries) {
        const spokenVol = volEntry.label.replace(/\s*\([^)]*\)/g, "").trim();
        const res = runVoice(db, storeId, svc.create(storeId).id, 0, spokenVol);
        expect(res.outcomes[0], `${storeId}:${volEntry.sku}:${spokenVol}`).toMatchObject({
          status: "ambiguous",
          reasonCode: "MISSING_QUANTITY",
        });
      }
    }

    // Custom COUNT product (displayUnit "box" + Hindi packaging fallback)
    const herbalTea = catSvc.create("grocery", {
      productName: "Herbal Tea",
      category: "Beverages",
      sku: "C-TEA-1",
      label: "Herbal Tea box",
      barcode: null,
      dimension: "COUNT",
      displayUnit: "box",
      priceBasisQty: 1,
      rateMinor: 12000,
      openingQty: 25,
      lowStockQty: 5,
      attributes: {},
      aliases: ["herbal tea", "हर्बल चाय"],
    });
    const jc1 = runVoice(db, "grocery", svc.create("grocery").id, 0, "Herbal Tea");
    expect(jc1.outcomes[0]?.status).toBe("applied");
    expect(jc1.cart.items[0]?.variant_id).toBe(herbalTea.variantId);
    expect(jc1.cart.items[0]?.qty_base).toBe(1);
    expect(jc1.cart.totalMinor).toBe(12000);

    const jc2 = runVoice(db, "grocery", svc.create("grocery").id, 0, "हर्बल चाय का डब्बा", "hi-IN");
    expect(jc2.outcomes[0]?.status).toBe("applied");
    expect(jc2.cart.items[0]?.variant_id).toBe(herbalTea.variantId);
    expect(jc2.cart.items[0]?.qty_base).toBe(1);

    // Custom LENGTH product -> asks quantity clarification and completes on meter reply
    const ribbon = catSvc.create("grocery", {
      productName: "Silk Ribbon",
      category: "Craft",
      sku: "C-RIBBON-1",
      label: "Silk Ribbon",
      barcode: null,
      dimension: "LENGTH",
      displayUnit: "m",
      priceBasisQty: 100,
      rateMinor: 2500,
      openingQty: 1000,
      lowStockQty: 100,
      attributes: {},
      aliases: ["silk ribbon"],
    });
    const ribbonCart = svc.create("grocery");
    const rAsk = runVoice(db, "grocery", ribbonCart.id, 0, "Silk Ribbon");
    expect(rAsk.outcomes[0]).toMatchObject({ status: "ambiguous", reasonCode: "MISSING_QUANTITY" });
    const rDone = runVoice(db, "grocery", ribbonCart.id, rAsk.cartVersion, "2 m");
    expect(rDone.outcomes[0]?.status).toBe("applied");
    expect(rDone.cart.items[0]?.variant_id).toBe(ribbon.variantId);
    expect(rDone.cart.items[0]?.qty_base).toBe(200);

    // Custom multi-variant COUNT family shares productId -> defaults qty 1 and asks prices cleanly
    const filter40 = catSvc.create("grocery", {
      productName: "Filter Coffee Pack",
      category: "Beverages",
      sku: "C-COF-40",
      label: "Filter Coffee ₹40",
      barcode: null,
      dimension: "COUNT",
      displayUnit: "packet",
      priceBasisQty: 1,
      rateMinor: 4000,
      openingQty: 20,
      lowStockQty: 5,
      attributes: { price_point_minor: 4000 },
      aliases: ["filter coffee pack"],
    });
    const filter80 = catSvc.create("grocery", {
      productId: filter40.productId,
      category: "Beverages",
      sku: "C-COF-80",
      label: "Filter Coffee ₹80",
      barcode: null,
      dimension: "COUNT",
      displayUnit: "packet",
      priceBasisQty: 1,
      rateMinor: 8000,
      openingQty: 20,
      lowStockQty: 5,
      attributes: { price_point_minor: 8000 },
      aliases: ["filter coffee pack"],
    });
    const cfCart = svc.create("grocery");
    const cfAsk = runVoice(db, "grocery", cfCart.id, 0, "Filter Coffee Pack");
    expect(cfAsk.outcomes[0]?.status).toBe("ambiguous");
    expect(pendingQuantity(cfAsk)).toMatchObject({ numerator: 1, denominator: 1, unit: "packet" });
    expect(cfAsk.feedback).toBe("Which Filter Coffee Pack variant? ₹40 or ₹80?");
    const cfDone = runVoice(db, "grocery", cfCart.id, cfAsk.cartVersion, "Eighty rupees");
    expect(cfDone.outcomes[0]?.status).toBe("applied");
    expect(cfDone.cart.items[0]?.variant_id).toBe(filter80.variantId);
    expect(cfDone.cart.totalMinor).toBe(8000);
  });

  it("enforces conversational safety guards and disables 1.2s coalescing hold for bare COUNT items", () => {
    const db = freshDb();
    const svc = cartService(db);
    const repo = repository(db);
    const groceryCat = repo.catalogue("grocery");
    const sweetsCat = repo.catalogue("sweets");

    const nonAddingUtterances: Array<[string, "grocery" | "sweets"]> = [
      ["What is the price of Soap bar?", "grocery"],
      ["Do you have Soap bar?", "grocery"],
      ["Don't add Soap bar.", "grocery"],
      ["If someone asks for Soap bar.", "grocery"],
      ["Remove Soap bar.", "grocery"],
      ["How many samosas are in the cart?", "sweets"],
      ["I don't want Soap bar.", "grocery"],
      ["Hello how is the weather today", "grocery"],
    ];

    for (const [text, storeId] of nonAddingUtterances) {
      const cart = svc.create(storeId);
      const res = runVoice(db, storeId, cart.id, 0, text);
      expect(res.cart.items, text).toHaveLength(0);
      expect(res.cart.pending, text).toHaveLength(0);
      expect(res.cart.totalMinor, text).toBe(0);
    }

    // Bare COUNT dispatches immediately; bare MASS/VOLUME keeps split-utterance coalescing window
    expect(isLikelyIncompleteFragment("Soap bar", groceryCat, false)).toBe(false);
    expect(isLikelyIncompleteFragment("Good Day", groceryCat, false)).toBe(false);
    expect(isLikelyIncompleteFragment("Salt packet", groceryCat, false)).toBe(false);
    expect(isLikelyIncompleteFragment("साबुन", groceryCat, false)).toBe(false);
    expect(isLikelyIncompleteFragment("Samosa", sweetsCat, false)).toBe(false);
    expect(isLikelyIncompleteFragment("समोसा", sweetsCat, false)).toBe(false);

    expect(isLikelyIncompleteFragment("Kaju Katli", sweetsCat, false)).toBe(true);
    expect(isLikelyIncompleteFragment("Sugar", groceryCat, false)).toBe(true);
    expect(isLikelyIncompleteFragment("Milk", groceryCat, false)).toBe(true);
    expect(isLikelyIncompleteFragment("Lassi", sweetsCat, false)).toBe(true);

    // Checkout context never treats a bare COUNT product mention as a checkout mutation
    expect(
      parseCheckoutVoiceCommand("Soap bar", { activeSettlement: "CASH", hasValidQuote: true }),
    ).toEqual({ kind: "NO_ACTION" });
  });
});
