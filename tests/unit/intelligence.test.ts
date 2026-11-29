import { describe, expect, it } from "vitest";
import type { CatalogueEntry } from "@/application/repositories";
import { matchCatalogue } from "@/intelligence/catalogue-matcher";
import { normalizeCommand, normalizeText } from "@/intelligence/normalizer";
import { matchNumberAt } from "@/intelligence/numbers";
import { parseTranscript } from "@/intelligence/parser";
import { parseUnitToken, unitDimension } from "@/intelligence/units";

function entry(partial: Partial<CatalogueEntry> & Pick<CatalogueEntry, "variantId" | "sku" | "name" | "label">): CatalogueEntry {
  return {
    productId: "prod-" + partial.sku,
    barcode: null,
    dimension: "COUNT",
    displayUnit: "piece",
    priceBasisQty: 1,
    rateMinor: 1000,
    stockQty: 50,
    revision: 1,
    lowStockQty: 0,
    attributes: {},
    aliases: [],
    ...partial,
  };
}

const sampleCatalogue: CatalogueEntry[] = [
  entry({
    variantId: "sweets-S01",
    sku: "S01",
    name: "Kaju Katli",
    label: "Kaju Katli",
    dimension: "MASS",
    displayUnit: "kg",
    priceBasisQty: 1000,
    rateMinor: 100000,
    aliases: [{ alias: "काजू कतली", locale: "hi-IN" }],
  }),
  entry({
    variantId: "sweets-S03",
    sku: "S03",
    name: "Samosa",
    label: "Samosa",
    dimension: "COUNT",
    displayUnit: "piece",
    rateMinor: 1500,
    aliases: [{ alias: "samose", locale: "hi-IN" }, { alias: "समोसा", locale: "hi-IN" }],
  }),
  entry({
    variantId: "sweets-S20",
    sku: "S20",
    name: "Gift Box small",
    label: "Gift Box small",
    dimension: "COUNT",
    displayUnit: "piece",
    rateMinor: 50000,
    attributes: { size: "small" },
  }),
  entry({
    variantId: "grocery-G01",
    sku: "G01",
    name: "Good Day",
    label: "Good Day ₹10",
    displayUnit: "packet",
    attributes: { price_point_minor: 1000 },
    aliases: [{ alias: "Good Day", locale: "en-IN" }],
  }),
  entry({
    variantId: "grocery-G02",
    sku: "G02",
    name: "Good Day",
    label: "Good Day ₹20",
    displayUnit: "packet",
    attributes: { price_point_minor: 2000 },
    aliases: [{ alias: "Good Day", locale: "en-IN" }],
  }),
  entry({
    variantId: "grocery-G03",
    sku: "G03",
    name: "Good Day",
    label: "Good Day ₹50",
    displayUnit: "packet",
    attributes: { price_point_minor: 5000 },
    aliases: [{ alias: "Good Day", locale: "en-IN" }],
  }),
  entry({
    variantId: "grocery-G20",
    sku: "G20",
    name: "Detergent packet",
    label: "Detergent packet",
    displayUnit: "packet",
    rateMinor: 5000,
  }),
];

describe("M3 pure NLP normalization, numbers, units, parser and matcher", () => {
  it("normalizes Devanagari digits, case, whitespace and preserves hyphens/decimals", () => {
    expect(normalizeText("  Add २.५ kg Parle-G,  ₹50 wale! ")).toBe("add 2.5 kg parle-g , ₹ 50 wale");
    expect(normalizeCommand("two detergent packets").tokens.map((t) => t.text)).toEqual([
      "two",
      "detergent",
      "packets",
    ]);
  });

  it("interprets English, Hindi, Hinglish numbers and fractions without guessing unsupported compounds", () => {
    const cases: [string[], number, number][] = [
      [["ek"], 1, 1],
      [["paav"], 1, 4],
      [["adha"], 1, 2],
      [["pauna"], 3, 4],
      [["sava"], 5, 4],
      [["dedh"], 3, 2],
      [["dhai"], 5, 2],
      [["one", "and", "a", "half"], 3, 2],
      [["one", "and", "a", "quarter"], 5, 4],
      [["three", "quarters"], 3, 4],
      [["0.75"], 3, 4],
      [["twenty-eight"], 28, 1],
      [["अट्ठाईस"], 28, 1],
    ];
    for (const [tokens, num, den] of cases) {
      const m = matchNumberAt(tokens, 0);
      expect(m?.result).toEqual({ ok: true, value: { numerator: num, denominator: den }, raw: tokens.join(" ") });
    }

    expect(matchNumberAt(["sawa", "teen"], 0)?.result).toEqual({
      ok: true,
      value: { numerator: 13, denominator: 4 },
      raw: "sawa teen",
    });

    const m41NumberCases: Array<[string[], number, number]> = [
      [["साढ़े", "सात", "सौ"], 750, 1],
      [["सात", "सौ", "पचास"], 750, 1],
      [["डेढ़", "सौ"], 150, 1],
      [["ढाई", "सौ"], 250, 1],
      [["सवा", "सौ"], 125, 1],
      [["साढ़े", "तीन", "सौ"], 350, 1],
      [["पौने", "पाँच", "सौ"], 475, 1],
      [["सवा"], 5, 4],
      [["पौने", "दो"], 7, 4],
      [["साढ़े", "तीन"], 7, 2],
      [["डेढ़"], 3, 2],
      [["ढाई"], 5, 2],
      [["पौना"], 3, 4],
      [["sawa", "do"], 9, 4],
      [["paune", "do"], 7, 4],
      [["paune", "teen"], 11, 4],
      [["sadhe", "teen"], 7, 2],
      [["dedh", "sau"], 150, 1],
      [["dhai", "sau"], 250, 1],
      [["sadhe", "saat", "sau"], 750, 1],
      [["saat", "sau", "pachas"], 750, 1],
    ];
    for (const [tokens, numerator, denominator] of m41NumberCases) {
      expect(matchNumberAt(tokens, 0)?.result).toEqual({
        ok: true,
        value: { numerator, denominator },
        raw: tokens.join(" "),
      });
    }
    expect(matchNumberAt(["डेढ़", "हजार"], 0)?.result).toEqual({
      ok: true,
      value: { numerator: 1500, denominator: 1 },
      raw: "डेढ़ हजार",
    });
    expect(matchNumberAt(["sadhe", "ek"], 0)?.result.ok).toBe(false);
    expect(matchNumberAt(["paune", "ek"], 0)?.result.ok).toBe(false);
    expect(matchNumberAt(["-2"], 0)?.result).toEqual({
      ok: false,
      reasonCode: "INVALID_QUANTITY",
      raw: "-2",
    });
    expect(matchNumberAt(["zero"], 0)?.result).toEqual({
      ok: false,
      reasonCode: "INVALID_QUANTITY",
      raw: "zero",
    });
  });

  it("extracts documented units across all four measurement dimensions", () => {
    expect(parseUnitToken("kilograms")).toBe("kg");
    expect(parseUnitToken("किलो")).toBe("kg");
    expect(parseUnitToken("millilitres")).toBe("mL");
    expect(parseUnitToken("लीटर")).toBe("L");
    expect(parseUnitToken("metres")).toBe("m");
    expect(parseUnitToken("मीटर")).toBe("m");
    expect(parseUnitToken("पीस")).toBe("piece");
    expect(unitDimension("cm")).toBe("LENGTH");
    expect(unitDimension("L")).toBe("VOLUME");
  });

  it("segments multi-item and multi-intent utterances without splitting protected phrases", () => {
    const multi = parseTranscript("one and a half litres lassi aur 250 gram kaju katli");
    expect(multi.tooManyClauses).toBe(false);
    expect(multi.clauses).toHaveLength(2);
    expect(multi.clauses[0]).toMatchObject({ kind: "ADD_ITEM", phrase: "lassi", unit: "L" });
    expect(multi.clauses[1]).toMatchObject({ kind: "ADD_ITEM", phrase: "kaju katli", unit: "g" });

    const mixed = parseTranscript("do samose aur daal do aur jalebi hatao");
    expect(mixed.clauses).toHaveLength(2);
    expect(mixed.clauses[0]).toMatchObject({ kind: "INCREMENT_QUANTITY", phrase: "samose" });
    expect(mixed.clauses[1]).toMatchObject({ kind: "REMOVE_ITEM", phrase: "jalebi" });

    const edit = parseTranscript("Maggi teen nahi chaar kar do");
    expect(edit.clauses).toHaveLength(1);
    expect(edit.clauses[0]).toMatchObject({
      kind: "SET_QUANTITY",
      phrase: "maggi",
      oldQuantity: { ok: true, value: { numerator: 3, denominator: 1 } },
      quantity: { ok: true, value: { numerator: 4, denominator: 1 } },
    });
  });

  it("enforces catalogue matching precedence, explicit qualifiers and fuzzy confirmation", () => {
    expect(matchCatalogue("G03", sampleCatalogue)).toMatchObject({
      kind: "EXACT",
      entry: { variantId: "grocery-G03" },
    });
    expect(matchCatalogue("Good Day", sampleCatalogue)).toMatchObject({
      kind: "AMBIGUOUS",
      candidates: [{ sku: "G01" }, { sku: "G02" }, { sku: "G03" }],
    });
    expect(matchCatalogue("Good Day", sampleCatalogue, { pricePoint: "20" })).toMatchObject({
      kind: "EXACT",
      entry: { variantId: "grocery-G02" },
    });
    expect(matchCatalogue("Good Day", sampleCatalogue, { pricePoint: "99" })).toEqual({
      kind: "NO_MATCHING_VARIANT",
    });
    expect(matchCatalogue("Gift Box", sampleCatalogue, { attributes: { size: "small" } })).toMatchObject({
      kind: "FUZZY",
      candidates: [{ variantId: "sweets-S20" }],
    });
    expect(matchCatalogue("Gift Box small", sampleCatalogue, { attributes: { size: "small" } })).toMatchObject({
      kind: "EXACT",
      entry: { variantId: "sweets-S20" },
    });
    expect(matchCatalogue("kaju katlee", sampleCatalogue)).toMatchObject({
      kind: "FUZZY",
      candidates: [{ variantId: "sweets-S01" }],
    });
    expect(matchCatalogue("moon pebble", sampleCatalogue)).toEqual({ kind: "UNKNOWN" });
  });

  it("rejects inputs exceeding 500 characters or 12 clauses", () => {
    expect(parseTranscript("a".repeat(501)).clauses[0]).toMatchObject({
      kind: "REJECT",
      reasonCode: "INVALID_REQUEST",
    });
    const thirteen = Array.from({ length: 13 }, (_, i) => `${i + 1} samose`).join(", ");
    expect(parseTranscript(thirteen).tooManyClauses).toBe(true);
  });

  it("handles paraphrased variations and measures pure parser latency", () => {
    const utterances = [
      "bhaiya please add 250 grams kaju katli",
      "give me three packets good day 20 wale",
      "change samosa to 5",
      "set kaju katli to 500 gram",
      "delete samosa",
      "prepare checkout please",
      "do aur daal do",
    ];
    const started = performance.now();
    const parsed = utterances.map((u) => parseTranscript(u));
    const elapsedMs = performance.now() - started;

    expect(parsed[0].clauses[0]).toMatchObject({ kind: "ADD_ITEM", phrase: "kaju katli", unit: "g" });
    expect(parsed[1].clauses[0]).toMatchObject({ kind: "ADD_ITEM", phrase: "good day", unit: "packet", selector: { pricePoint: "20" } });
    expect(parsed[2].clauses[0]).toMatchObject({ kind: "SET_QUANTITY", phrase: "samosa" });
    expect(parsed[3].clauses[0]).toMatchObject({ kind: "SET_QUANTITY", phrase: "kaju katli", unit: "g" });
    expect(parsed[4].clauses[0]).toMatchObject({ kind: "REMOVE_ITEM", phrase: "samosa" });
    expect(parsed[5].clauses[0]).toMatchObject({ kind: "PREPARE_CHECKOUT" });
    expect(parsed[6].clauses[0]).toMatchObject({ kind: "INCREMENT_QUANTITY", phrase: "" });
    expect(elapsedMs).toBeLessThan(1000);
  });

  it("handles M4.1 cross-script products, leading corrections, and short variant replies", () => {
    const devanagariExact = matchCatalogue("काजू की कतली", sampleCatalogue);
    expect(devanagariExact).toMatchObject({ kind: "EXACT", entry: { variantId: "sweets-S01" } });

    const jalebiDevanagari = matchCatalogue("जलेबी", [
      ...sampleCatalogue,
      {
        productId: "sweets-p-S06",
        name: "Jalebi",
        variantId: "sweets-S06",
        sku: "S06",
        label: "Standard",
        barcode: null,
        dimension: "weight",
        displayUnit: "g",
        priceBasisQty: 100,
        rateMinor: 3000,
        stockQty: 4000,
        revision: 1,
        lowStockQty: 500,
        attributes: {},
        aliases: [
          { alias: "जलेबी", locale: "hi-IN" },
          { alias: "गरमा गरम जलेबी", locale: "hi-IN" },
          { alias: "jalebi", locale: "en-IN" },
        ],
      },
    ]);
    expect(jalebiDevanagari).toMatchObject({ kind: "EXACT", entry: { variantId: "sweets-S06" } });

    const leadingCorrection = parseTranscript("नहीं, समोसे चार कर दो");
    expect(leadingCorrection.clauses).toHaveLength(1);
    expect(leadingCorrection.clauses[0]).toMatchObject({
      kind: "SET_QUANTITY",
      phrase: "समोसे",
      quantity: { ok: true, value: { numerator: 4, denominator: 1 } },
    });

    const fillerStripped = parseTranscript("साढ़े सात सौ ग्राम काजू कतली दीजिए");
    expect(fillerStripped.clauses[0]).toMatchObject({
      kind: "ADD_ITEM",
      phrase: "काजू कतली",
      unit: "g",
      quantity: { ok: true, value: { numerator: 750, denominator: 1 } },
    });

    for (const shortReply of [
      "pachas wala",
      "pachaas wala",
      "pacchas wala",
      "pachass wala",
      "पचास वाला",
      "पचास वाले",
      "50 wala",
      "50 वाला",
      "fifty wala",
      "fifty rupees",
      "the fifty one",
      "fifty",
      "पचास",
      "पचास का",
    ]) {
      const parsedReply = parseTranscript(shortReply);
      expect(parsedReply.clauses[0]).toMatchObject({
        kind: "RESOLVE_VARIANT",
        selector: { pricePoint: "50" },
      });
    }
  });
});
