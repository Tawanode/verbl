import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CatalogueEntry } from "@/application/repositories";
import { lineTotal } from "@/domain/commerce";
import { cartService } from "@/infrastructure/db/cart-service";
import { catalogueService } from "@/infrastructure/db/catalogue-service";
import { closeDatabase, database } from "@/infrastructure/db/connection.mts";
import { repository } from "@/infrastructure/db/repository";
import { parseCheckoutVoiceCommand } from "@/intelligence/checkout-commands";
import { executeVoiceOrTextCommand } from "@/intelligence/command-service";

let tempDir: string | null = null;

function freshDb() {
  if (tempDir) {
    closeDatabase();
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
  tempDir = mkdtempSync(join(tmpdir(), "verbl-implicit-"));
  vi.stubEnv("DATABASE_PATH", join(tempDir, "store.db"));
  return database();
}

function execVoice(
  db: ReturnType<typeof database>,
  storeId: string,
  cartId: string,
  expectedVersion: number,
  text: string,
  locale = "hi-IN",
) {
  return executeVoiceOrTextCommand(db, storeId, cartId, {
    commandId: randomUUID(),
    source: "voice",
    expectedVersion,
    text,
    locale,
  });
}

function getOrderUnits(entry: CatalogueEntry): {
  baseUnit: string;
  qty: number;
  baseQty: number;
  repeatQty: number;
  repeatBase: number;
  setQty: number;
  setBase: number;
  hiUnit: string;
  enUnit: string;
  hgUnit: string;
} {
  if (entry.dimension === "MASS") {
    return {
      baseUnit: "g",
      qty: 1,
      baseQty: 1000,
      repeatQty: 500,
      repeatBase: 500,
      setQty: 2,
      setBase: 2000,
      hiUnit: "किलो",
      enUnit: "kg",
      hgUnit: "kilo",
    };
  }
  if (entry.dimension === "VOLUME") {
    return {
      baseUnit: "mL",
      qty: 500,
      baseQty: 500,
      repeatQty: 500,
      repeatBase: 500,
      setQty: 2,
      setBase: 2000,
      hiUnit: "मिली",
      enUnit: "ml",
      hgUnit: "ml",
    };
  }
  if (entry.dimension === "LENGTH") {
    return {
      baseUnit: "cm",
      qty: 2,
      baseQty: 200,
      repeatQty: 1,
      repeatBase: 100,
      setQty: 5,
      setBase: 500,
      hiUnit: "मीटर",
      enUnit: "m",
      hgUnit: "metre",
    };
  }
  const unit = entry.displayUnit || "piece";
  if (unit === "packet") {
    return {
      baseUnit: "packet",
      qty: 2,
      baseQty: 2,
      repeatQty: 1,
      repeatBase: 1,
      setQty: 4,
      setBase: 4,
      hiUnit: "पैकेट",
      enUnit: "packets",
      hgUnit: "packet",
    };
  }
  if (unit === "box") {
    return {
      baseUnit: "box",
      qty: 1,
      baseQty: 1,
      repeatQty: 2,
      repeatBase: 2,
      setQty: 4,
      setBase: 4,
      hiUnit: "डब्बा",
      enUnit: "box",
      hgUnit: "box",
    };
  }
  return {
    baseUnit: unit,
    qty: 2,
    baseQty: 2,
    repeatQty: 1,
    repeatBase: 1,
    setQty: 5,
    setBase: 5,
    hiUnit: "पीस",
    enUnit: "pieces",
    hgUnit: "piece",
  };
}

function getDynamicProductTerms(entry: CatalogueEntry, allEntries: readonly CatalogueEntry[]) {
  const familyCount = allEntries.filter((e) => e.productId === entry.productId).length;
  const pricePointPaise =
    typeof entry.attributes.price_point_minor === "number"
      ? entry.attributes.price_point_minor
      : undefined;
  const priceRupees = pricePointPaise !== undefined ? Math.round(pricePointPaise / 100) : undefined;
  const cleanLabelBase = entry.label.replace(/\s*\([^)]*\)/g, "").replace(/\s*₹\s*\d+/g, "").trim();

  const hindiAlias =
    entry.aliases.find((a) => /[\u0900-\u097F]/u.test(a.alias) && !/\d|₹/.test(a.alias))?.alias ??
    cleanLabelBase;
  const englishAlias =
    entry.aliases.find(
      (a) => /^[A-Za-z][A-Za-z0-9\s-]*$/.test(a.alias) && !/\d|₹/.test(a.alias),
    )?.alias ?? cleanLabelBase;
  const hinglishAlias = cleanLabelBase;

  const needQualifier = familyCount > 1 && priceRupees !== undefined;
  return {
    hindiName: needQualifier ? `${hindiAlias} ${priceRupees} रुपये वाली` : hindiAlias,
    englishName: needQualifier ? `${englishAlias} ${priceRupees} rupee` : englishAlias,
    hinglishName: needQualifier ? `${hinglishAlias} ${priceRupees} wala` : hinglishAlias,
  };
}

afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
});

describe("Universal implicit order recognition across profiles", () => {
  it("preserves store isolation while recognizing '1 किलो काजू कतली' cleanly in Sweet Shop", () => {
    const db = freshDb();
    const svc = cartService(db);

    const sweetsCart = svc.create("sweets");
    const sweetsRes = execVoice(db, "sweets", sweetsCart.id, 0, "1 किलो काजू कतली", "hi-IN");
    expect(sweetsRes.outcomes[0]).toMatchObject({ intent: "ADD_ITEM", status: "applied" });
    expect(sweetsRes.cart.items[0]?.qty_base).toBe(1000);
    expect(sweetsRes.cart.totalMinor).toBe(100000);

    const groceryCartHi = svc.create("grocery");
    const groceryHi = execVoice(db, "grocery", groceryCartHi.id, 0, "1 किलो काजू कतली", "hi-IN");
    expect(groceryHi.outcomes[0]).toMatchObject({
      intent: "ADD_ITEM",
      status: "ambiguous",
      reasonCode: "UNKNOWN_PRODUCT",
    });
    expect(groceryHi.cart.items).toHaveLength(0);
    expect(groceryHi.cart.totalMinor).toBe(0);
    expect(groceryHi.feedback).toBe("काजू कतली इस स्टोर के कैटलॉग में उपलब्ध नहीं है।");

    const groceryCartEn = svc.create("grocery");
    const groceryEn = execVoice(db, "grocery", groceryCartEn.id, 0, "1 kg Kaju Katli", "en-IN");
    expect(groceryEn.outcomes[0]).toMatchObject({
      intent: "ADD_ITEM",
      status: "ambiguous",
      reasonCode: "UNKNOWN_PRODUCT",
    });
    expect(groceryEn.cart.items).toHaveLength(0);
    expect(groceryEn.feedback).toBe("Kaju Katli is not available in the General store catalogue.");
  });

  it("supports all verb-free ordering templates, appending, and explicit modifications", () => {
    const db = freshDb();
    const svc = cartService(db);

    const sweetTemplates: [string, string, number][] = [
      ["एक किलो काजू कतली", "hi-IN", 100000],
      ["काजू कतली एक किलो", "hi-IN", 100000],
      ["1 kg Kaju Katli", "en-IN", 100000],
      ["One kilogram of Kaju Katli", "en-IN", 100000],
      ["Kaju Katli one kilo", "en-IN", 100000],
      ["चार समोसे", "hi-IN", 6000],
      ["Two samosas", "en-IN", 3000],
      ["आधा किलो मिल्क केक", "hi-IN", 27500],
      ["सवा सात सौ ग्राम जलेबी", "hi-IN", 21750],
      ["दो डब्बे रसमलाई", "hi-IN", 24000],
      ["आधा लीटर लस्सी", "hi-IN", 5000],
    ];
    for (const [phrase, locale, expectedTotal] of sweetTemplates) {
      const c = svc.create("sweets");
      const r = execVoice(db, "sweets", c.id, 0, phrase, locale);
      expect(r.outcomes[0]?.status, phrase).toBe("applied");
      expect(r.cart.totalMinor, phrase).toBe(expectedTotal);
    }

    const groceryTemplates: [string, string, number][] = [
      ["दो किलो बासमती चावल", "hi-IN", 24000],
      ["तीन पैकेट मैगी 14 रुपये वाली", "hi-IN", 4200],
      ["दो गुड डे दस वाले", "hi-IN", 2000],
      ["Three packets of Maggi worth 14 rupees each", "en-IN", 4200],
    ];
    for (const [phrase, locale, expectedTotal] of groceryTemplates) {
      const c = svc.create("grocery");
      const r = execVoice(db, "grocery", c.id, 0, phrase, locale);
      expect(r.outcomes[0]?.status, phrase).toBe("applied");
      expect(r.cart.totalMinor, phrase).toBe(expectedTotal);
    }

    // Repeated implicit orders append; explicit transforms/removals/undo preserve exact semantics
    const cart = svc.create("sweets");
    let v = 0;
    const step = (text: string, locale = "hi-IN") => {
      const res = execVoice(db, "sweets", cart.id, v, text, locale);
      v = res.cartVersion;
      return res;
    };

    expect(step("एक किलो काजू कतली").cart.items[0]?.qty_base).toBe(1000);
    const appended = step("आधा किलो काजू कतली");
    expect(appended.cart.items[0]?.qty_base).toBe(1500);
    expect(appended.cart.totalMinor).toBe(150000);

    expect(step("Make it half", "en-IN").cart.items[0]?.qty_base).toBe(750);
    expect(step("Make it 2 kg", "en-IN").cart.items[0]?.qty_base).toBe(2000);
    expect(step("Remove 500 grams", "en-IN").cart.items[0]?.qty_base).toBe(1500);
    expect(step("Remove Kaju Katli", "en-IN").cart.items).toHaveLength(0);
    expect(step("Undo", "en-IN").cart.items[0]?.qty_base).toBe(1500);
  });

  it("handles multi-product verb-free utterances without conjunctions and respects variant ambiguity", () => {
    const db = freshDb();
    const svc = cartService(db);

    const sweetCart = svc.create("sweets");
    const sweetMulti = execVoice(
      db,
      "sweets",
      sweetCart.id,
      0,
      "एक किलो काजू कतली आधा किलो मिल्क केक चार समोसे एक डब्बा रसमलाई",
    );
    expect(sweetMulti.cart.items).toHaveLength(4);
    expect(sweetMulti.cart.totalMinor).toBe(145500);

    const groceryMultiCart = svc.create("grocery");
    const groceryMulti = execVoice(
      db,
      "grocery",
      groceryMultiCart.id,
      0,
      "दो गुड डे दस वाले एक किलो बासमती चावल तीन मैगी चौदह वाली",
    );
    expect(groceryMulti.cart.items).toHaveLength(3);
    expect(groceryMulti.cart.totalMinor).toBe(18200);

    const groceryMixCart = svc.create("grocery");
    const groceryMix = execVoice(
      db,
      "grocery",
      groceryMixCart.id,
      0,
      "एक किलो चीनी आधा किलो आटा तीन साबुन",
    );
    expect(groceryMix.cart.items).toHaveLength(3);
    expect(groceryMix.cart.totalMinor).toBe(17000);

    // Unqualified multi-variant request still prompts clarification
    const ambigCart = svc.create("grocery");
    const ambig = execVoice(db, "grocery", ambigCart.id, 0, "दो गुड डे");
    expect(ambig.outcomes[0]).toMatchObject({
      intent: "ADD_ITEM",
      status: "ambiguous",
      reasonCode: "AMBIGUOUS_SKU",
    });
    expect(ambig.cart.items).toHaveLength(0);
  });

  it("preserves conversation safety against price queries, negations, conditionals, greetings, and checkout context", () => {
    const db = freshDb();
    const svc = cartService(db);
    const cart = svc.create("sweets");

    const priceEn = execVoice(
      db,
      "sweets",
      cart.id,
      0,
      "What is the price of one kilo Kaju Katli?",
      "en-IN",
    );
    expect(priceEn.outcomes[0]).toMatchObject({ intent: "QUERY_CART", status: "applied" });
    expect(priceEn.feedback).toContain("₹1,000.00 / 1 kg");
    expect(priceEn.cart.items).toHaveLength(0);

    const priceHi = execVoice(
      db,
      "sweets",
      cart.id,
      priceEn.cartVersion,
      "एक किलो काजू कतली कितने की है?",
      "hi-IN",
    );
    expect(priceHi.outcomes[0]).toMatchObject({ intent: "QUERY_CART", status: "applied" });
    expect(priceHi.feedback).toContain("₹1,000.00 / 1 kg");
    expect(priceHi.cart.items).toHaveLength(0);

    let version = priceHi.cartVersion;
    for (const unsafePhrase of [
      "एक किलो काजू कतली मत डालना",
      "Do not add two samosas",
      "अगर ग्राहक एक किलो काजू कतली मांगे",
      "If customer asks for two samosas",
      "नमस्ते",
      "Good morning",
    ]) {
      const r = execVoice(db, "sweets", cart.id, version, unsafePhrase, "en-IN");
      version = r.cartVersion;
      expect(r.outcomes[0]?.status, unsafePhrase).toBe("rejected");
      expect(r.cart.items, unsafePhrase).toHaveLength(0);
      expect(r.cart.pending, unsafePhrase).toHaveLength(0);
    }

    // During checkout review, implicit item additions must be blocked rather than mutating the cart
    expect(parseCheckoutVoiceCommand("एक किलो काजू कतली", { hasValidQuote: true })).toEqual({
      kind: "CART_MUTATION_IN_CHECKOUT",
    });
    expect(parseCheckoutVoiceCommand("1 kg Kaju Katli", { hasValidQuote: true })).toEqual({
      kind: "CART_MUTATION_IN_CHECKOUT",
    });
  });

  it("verifies verb-free Hindi, English (qty-first & product-first), Hinglish, append, modify, and remove for every SKU in both stores", () => {
    const db = freshDb();
    const repo = repository(db);
    const svc = cartService(db);

    for (const storeId of ["sweets", "grocery"] as const) {
      const cat = repo.catalogue(storeId);
      expect(cat).toHaveLength(20);

      for (const entry of cat) {
        const units = getOrderUnits(entry);
        const { hindiName, englishName, hinglishName } = getDynamicProductTerms(entry, cat);
        const unitEn = entry.dimension === "COUNT" && units.baseUnit === "piece" ? "" : ` ${units.enUnit}`;
        const unitHi = entry.dimension === "COUNT" && units.baseUnit === "piece" ? "" : ` ${units.hiUnit}`;
        const unitHg = entry.dimension === "COUNT" && units.baseUnit === "piece" ? "" : ` ${units.hgUnit}`;
        const repeatUnitEn =
          entry.dimension === "MASS"
            ? "g"
            : entry.dimension === "VOLUME"
              ? "ml"
              : entry.dimension === "LENGTH"
                ? "m"
                : units.enUnit;

        // 1. Verb-free Hindi + repeated append + set + remove (in a single cart lifecycle)
        const cartHi = svc.create(storeId);
        let r = execVoice(db, storeId, cartHi.id, 0, `${units.qty}${unitHi} ${hindiName}`, "hi-IN");
        expect(r.outcomes[0]?.status, `${storeId}:${entry.sku}:HI`).toBe("applied");
        expect(r.cart.items[0]?.variant_id).toBe(entry.variantId);
        expect(r.cart.items[0]?.qty_base).toBe(units.baseQty);
        expect(r.cart.totalMinor).toBe(lineTotal(units.baseQty, entry.rateMinor, entry.priceBasisQty));

        // Repeat addition appends instead of overwriting
        r = execVoice(
          db,
          storeId,
          cartHi.id,
          r.cartVersion,
          `${units.repeatQty} ${repeatUnitEn} ${englishName}`,
          "en-IN",
        );
        expect(r.outcomes[0]?.status, `${storeId}:${entry.sku}:APPEND`).toBe("applied");
        const expectedAppended = units.baseQty + units.repeatBase;
        expect(r.cart.items[0]?.qty_base).toBe(expectedAppended);
        expect(r.cart.totalMinor).toBe(lineTotal(expectedAppended, entry.rateMinor, entry.priceBasisQty));

        // Explicit set & removal
        const setCmd =
          entry.dimension === "MASS"
            ? `${englishName} ${units.setQty} kg kar do`
            : entry.dimension === "VOLUME"
              ? `${englishName} ${units.setQty} L kar do`
              : entry.dimension === "LENGTH"
                ? `${englishName} ${units.setQty} m kar do`
                : `${englishName} ${units.setQty} ${units.hgUnit} kar do`;
        r = execVoice(db, storeId, cartHi.id, r.cartVersion, setCmd, "hi-IN");
        expect(r.outcomes[0]?.status, `${storeId}:${entry.sku}:SET`).toBe("applied");
        expect(r.cart.items[0]?.qty_base).toBe(units.setBase);
        expect(r.cart.totalMinor).toBe(lineTotal(units.setBase, entry.rateMinor, entry.priceBasisQty));

        r = execVoice(db, storeId, cartHi.id, r.cartVersion, `Remove ${englishName}`, "en-IN");
        expect(r.outcomes[0]?.status, `${storeId}:${entry.sku}:REMOVE`).toBe("applied");
        expect(r.cart.items).toHaveLength(0);

        // 2. Verb-free English qty-first & product-first
        const cartEnQtyFirst = svc.create(storeId);
        const resEn1 = execVoice(
          db,
          storeId,
          cartEnQtyFirst.id,
          0,
          `${units.qty}${unitEn} ${englishName}`,
          "en-IN",
        );
        expect(resEn1.outcomes[0]?.status, `${storeId}:${entry.sku}:EN-QTY-FIRST`).toBe("applied");
        expect(resEn1.cart.items[0]?.variant_id).toBe(entry.variantId);
        expect(resEn1.cart.totalMinor).toBe(lineTotal(units.baseQty, entry.rateMinor, entry.priceBasisQty));

        const cartEnProdFirst = svc.create(storeId);
        const resEn2 = execVoice(
          db,
          storeId,
          cartEnProdFirst.id,
          0,
          `${englishName} ${units.qty}${unitEn}`,
          "en-IN",
        );
        expect(resEn2.outcomes[0]?.status, `${storeId}:${entry.sku}:EN-PROD-FIRST`).toBe("applied");
        expect(resEn2.cart.items[0]?.variant_id).toBe(entry.variantId);

        // 3. Verb-free Hinglish
        const cartHg = svc.create(storeId);
        const resHg = execVoice(
          db,
          storeId,
          cartHg.id,
          0,
          `${units.qty}${unitHg} ${hinglishName}`,
          "hi-IN",
        );
        expect(resHg.outcomes[0]?.status, `${storeId}:${entry.sku}:HINGLISH`).toBe("applied");
        expect(resHg.cart.items[0]?.variant_id).toBe(entry.variantId);
      }
    }
  });

  it("supports custom merchant-created products (MASS & LENGTH) dynamically without parser changes", () => {
    const db = freshDb();
    const catSvc = catalogueService(db);
    const svc = cartService(db);

    // Custom LENGTH product in grocery
    const ribbon = catSvc.create("grocery", {
      productName: "Satin Ribbon",
      category: "Packaging",
      sku: "C-RIBBON",
      label: "Satin Ribbon",
      barcode: null,
      dimension: "LENGTH",
      displayUnit: "m",
      priceBasisQty: 100,
      rateMinor: 2500, // ₹25 per 100 cm (1 m)
      openingQty: 5000,
      lowStockQty: 500,
      attributes: {},
      aliases: ["साटिन रिबन", "satin ribbon"],
    });

    // Custom MASS product in sweets
    const peda = catSvc.create("sweets", {
      productName: "Kesar Peda Special",
      category: "Sweets",
      sku: "C-KPS",
      label: "Kesar Peda Special",
      barcode: null,
      dimension: "MASS",
      displayUnit: "kg",
      priceBasisQty: 1000,
      rateMinor: 60000, // ₹600 per kg
      openingQty: 5000,
      lowStockQty: 500,
      attributes: {},
      aliases: ["केसर पेड़ा स्पेशल", "kesar peda special"],
    });

    // LENGTH custom product across HI / EN qty-first / EN prod-first / append / set / remove
    const cLen = svc.create("grocery");
    let r = execVoice(db, "grocery", cLen.id, 0, "2 मीटर साटिन रिबन", "hi-IN");
    expect(r.outcomes[0]?.status).toBe("applied");
    expect(r.cart.items[0]?.variant_id).toBe(ribbon.variantId);
    expect(r.cart.items[0]?.qty_base).toBe(200);
    expect(r.cart.totalMinor).toBe(5000);

    r = execVoice(db, "grocery", cLen.id, r.cartVersion, "Satin Ribbon 1 m", "en-IN");
    expect(r.cart.items[0]?.qty_base).toBe(300);
    expect(r.cart.totalMinor).toBe(7500);

    r = execVoice(db, "grocery", cLen.id, r.cartVersion, "Make Satin Ribbon 5 metres", "en-IN");
    expect(r.cart.items[0]?.qty_base).toBe(500);
    expect(r.cart.totalMinor).toBe(12500);

    r = execVoice(db, "grocery", cLen.id, r.cartVersion, "Remove Satin Ribbon", "en-IN");
    expect(r.cart.items).toHaveLength(0);

    // MASS custom product
    const cMass = svc.create("sweets");
    let rm = execVoice(db, "sweets", cMass.id, 0, "आधा किलो केसर पेड़ा स्पेशल", "hi-IN");
    expect(rm.cart.items[0]?.variant_id).toBe(peda.variantId);
    expect(rm.cart.items[0]?.qty_base).toBe(500);
    expect(rm.cart.totalMinor).toBe(30000);

    rm = execVoice(db, "sweets", cMass.id, rm.cartVersion, "Kesar Peda Special 500 g", "en-IN");
    expect(rm.cart.items[0]?.qty_base).toBe(1000);
    expect(rm.cart.totalMinor).toBe(60000);
  });
});
