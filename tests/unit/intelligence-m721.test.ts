import { describe, expect, it } from "vitest";
import type { CatalogueEntry } from "@/application/repositories";
import { matchCatalogue } from "@/intelligence/catalogue-matcher";
import { normalizeCommand, normalizeText } from "@/intelligence/normalizer";
import { matchNumberAt } from "@/intelligence/numbers";
import { parseTranscript } from "@/intelligence/parser";
import { parseUnitToken } from "@/intelligence/units";

function entry(
  partial: Omit<Partial<CatalogueEntry>, "aliases"> &
    Pick<CatalogueEntry, "variantId" | "sku" | "name" | "label"> & {
      aliases?: string[];
    },
): CatalogueEntry {
  const { aliases = [], ...rest } = partial;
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
    ...rest,
    aliases: aliases.map((alias) => ({
      alias,
      locale: /[\u0900-\u097f]/u.test(alias) ? "hi-IN" : "en-IN",
    })),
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
    aliases: ["kaju barfi", "काजू कतली", "काजू बर्फी"],
  }),
  entry({
    variantId: "sweets-S02",
    sku: "S02",
    name: "Motichoor Laddu",
    label: "Motichoor Laddu",
    dimension: "MASS",
    displayUnit: "kg",
    priceBasisQty: 1000,
    rateMinor: 40000,
    aliases: ["motichur laddu", "मोतीचूर लड्डू", "मोतीचुर लड्डू"],
  }),
  entry({
    variantId: "sweets-S03",
    sku: "S03",
    name: "Samosa",
    label: "Samosa",
    dimension: "COUNT",
    displayUnit: "piece",
    rateMinor: 1500,
    aliases: ["samose", "समोसा", "समोसे"],
  }),
  entry({
    variantId: "sweets-S04",
    sku: "S04",
    name: "Rasmalai",
    label: "Rasmalai box",
    dimension: "COUNT",
    displayUnit: "box",
    rateMinor: 18000,
    aliases: ["rasmalai", "rasmalai dabba", "रसमलाई", "रसमलाई डब्बा"],
  }),
  entry({
    variantId: "grocery-G01",
    sku: "G01",
    productId: "grocery-good-day",
    name: "Good Day",
    label: "Good Day Rs 10",
    displayUnit: "packet",
    rateMinor: 1000,
    attributes: { pricePoint: "10" },
    aliases: ["गुड डे", "good day 10"],
  }),
  entry({
    variantId: "grocery-G03",
    sku: "G03",
    productId: "grocery-good-day",
    name: "Good Day",
    label: "Good Day Rs 50",
    displayUnit: "packet",
    rateMinor: 5000,
    attributes: { pricePoint: "50" },
    aliases: ["गुड डे बड़ा", "good day 50"],
  }),
  entry({
    variantId: "grocery-G06",
    sku: "G06",
    name: "Basmati Rice",
    label: "Basmati Rice",
    dimension: "MASS",
    displayUnit: "kg",
    priceBasisQty: 1000,
    rateMinor: 12000,
    aliases: ["rice", "chawal", "चावल", "बासमती चावल"],
  }),
  entry({
    variantId: "grocery-G17",
    sku: "G17",
    name: "Bread",
    label: "Bread loaf",
    dimension: "COUNT",
    displayUnit: "packet",
    rateMinor: 4000,
    aliases: ["bread", "ब्रेड"],
  }),
  entry({
    variantId: "grocery-G19",
    sku: "G19",
    name: "Milk",
    label: "Milk (loose demo)",
    dimension: "VOLUME",
    displayUnit: "L",
    priceBasisQty: 1000,
    rateMinor: 6000,
    aliases: ["milk", "doodh", "दूध"],
  }),
];

describe("M7.2.1 cross-script English/Hinglish normalization and unit support", () => {
  it("recognizes Devanagari-transcribed English numbers and composite quantities", () => {
    const cases: [string[], number, number][] = [
      [["वन"], 1, 1],
      [["टू"], 2, 1],
      [["थ्री"], 3, 1],
      [["फोर"], 4, 1],
      [["फाइव"], 5, 1],
      [["सिक्स"], 6, 1],
      [["सेवन"], 7, 1],
      [["एट"], 8, 1],
      [["नाइन"], 9, 1],
      [["टेन"], 10, 1],
      [["फिफ्टी"], 50, 1],
      [["टू", "हंड्रेड", "फिफ्टी"], 250, 1],
      [["हाफ"], 1, 2],
      [["हाफ़"], 1, 2],
      [["क्वार्टर"], 1, 4],
      [["वन", "एंड", "अ", "हाफ"], 3, 2],
    ];
    for (const [tokens, numerator, denominator] of cases) {
      expect(matchNumberAt(tokens, 0)?.result, tokens.join(" ")).toEqual({
        ok: true,
        value: { numerator, denominator },
        raw: tokens.join(" "),
      });
    }
  });

  it("recognizes Devanagari English and packaging unit tokens", () => {
    expect(parseUnitToken("पैकेट")).toBe("packet");
    expect(parseUnitToken("पैक")).toBe("packet");
    expect(parseUnitToken("पैक्स")).toBe("packet");
    expect(parseUnitToken("पीस")).toBe("piece");
    expect(parseUnitToken("ग्रामस")).toBe("g");
    expect(parseUnitToken("किलों")).toBe("kg");
    expect(parseUnitToken("लीटर्स")).toBe("L");
    expect(parseUnitToken("डब्बा")).toBe("box");
    expect(parseUnitToken("डब्बे")).toBe("box");
    expect(parseUnitToken("डिब्बे")).toBe("box");
    expect(parseUnitToken("बोतल")).toBe("piece");
    expect(parseUnitToken("bottles")).toBe("piece");
  });

  it("strips trailing sentence periods while preserving numeric decimals", () => {
    expect(normalizeText("Milk ke 3 packet add karo.")).toBe("milk ke 3 packet add karo");
    expect(normalizeText("तीन पैकेट मिल्क डाल दो।")).toBe("तीन पैकेट मिल्क डाल दो");
    expect(normalizeCommand("तीन पैकेट मिल्क डाल दो।").normalized).toBe("तीन पैकेट मिल्क डाल दो");
    expect(normalizeText("0.75 kg Kaju Katli.")).toBe("0.75 kg kaju katli");
    expect(normalizeText("Please add 2.5 litres तेल!")).toBe("please add 2.5 litres तेल");
    expect(normalizeText("add ₹20.50 soap.")).toBe("add ₹ 20.50 soap");
  });

  it("parses all required English, Hindi, and cross-script Devanagari Milk word orders", () => {
    const inputs: [string, string][] = [
      ["Add milk three packets", "milk"],
      ["Add three packets of milk", "milk"],
      ["Add milk 3 packets", "milk"],
      ["Milk three packets", "milk"],
      ["एड मिल्क थ्री पैकेट", "मिल्क"],
      ["थ्री पैकेट मिल्क", "मिल्क"],
      ["तीन पैकेट मिल्क डाल दो", "मिल्क"],
      ["तीन पैकेट मिल्क डाल दो।", "मिल्क"],
      ["Milk ke 3 packet add karo", "milk"],
      ["Milk ke 3 packet add karo.", "milk"],
      ["मिल्क 3 पैकेट", "मिल्क"],
    ];
    for (const [utterance, expectedPhrase] of inputs) {
      const parsed = parseTranscript(utterance, { catalogue: sampleCatalogue });
      expect(parsed.clauses, utterance).toHaveLength(1);
      expect(parsed.clauses[0], utterance).toMatchObject({
        kind: "ADD_ITEM",
        phrase: expectedPhrase,
        unit: "packet",
        quantity: { ok: true, value: { numerator: 3, denominator: 1 } },
      });
    }

    const looseLitres = parseTranscript("एड मिल्क थ्री लीटर", { catalogue: sampleCatalogue });
    expect(looseLitres.clauses[0]).toMatchObject({
      kind: "ADD_ITEM",
      phrase: "मिल्क",
      unit: "L",
      quantity: { ok: true, value: { numerator: 3, denominator: 1 } },
    });
  });

  it("parses Devanagari-transcribed English edit, undo, receipt, and reset commands", () => {
    expect(parseTranscript("रिमूव समोसे").clauses[0]).toMatchObject({
      kind: "REMOVE_ITEM",
      phrase: "समोसे",
    });
    expect(parseTranscript("रिमूव टू समोसे").clauses[0]).toMatchObject({
      kind: "DECREMENT_QUANTITY",
      phrase: "समोसे",
      quantity: { ok: true, value: { numerator: 2, denominator: 1 } },
    });
    expect(parseTranscript("इन्क्रीज समोसे बाई थ्री").clauses[0]).toMatchObject({
      kind: "INCREMENT_QUANTITY",
      phrase: "समोसे",
      quantity: { ok: true, value: { numerator: 3, denominator: 1 } },
    });
    expect(parseTranscript("डिक्रीज समोसे बाई टू").clauses[0]).toMatchObject({
      kind: "DECREMENT_QUANTITY",
      phrase: "समोसे",
      quantity: { ok: true, value: { numerator: 2, denominator: 1 } },
    });
    expect(parseTranscript("चेंज समोसे टू फाइव").clauses[0]).toMatchObject({
      kind: "SET_QUANTITY",
      phrase: "समोसे",
      quantity: { ok: true, value: { numerator: 5, denominator: 1 } },
    });
    expect(parseTranscript("काजू कतली हाफ कर दो").clauses[0]).toMatchObject({
      kind: "SET_QUANTITY",
      phrase: "काजू कतली",
      halfOfCurrent: true,
      scaleMultiplier: { numerator: 1, denominator: 2 },
    });
    expect(parseTranscript("लास्ट एक्शन अनडू करो").clauses[0]).toMatchObject({ kind: "UNDO" });
    expect(parseTranscript("प्रिंट रिसीट").clauses[0]).toMatchObject({ kind: "PRINT_INVOICE" });
    expect(parseTranscript("टोटल बताओ").clauses[0]).toMatchObject({ kind: "QUERY_CART" });
    expect(parseTranscript("न्यू बिल शुरू करो").clauses[0]).toMatchObject({ kind: "START_NEW_BILL" });
  });

  it("matches conservative English plurals and Devanagari English grocery terms without bypassing typo guards", () => {
    expect(matchCatalogue("samosas", sampleCatalogue)).toMatchObject({
      kind: "EXACT",
      entry: { sku: "S03" },
    });
    expect(matchCatalogue("kaju katly", sampleCatalogue)).toMatchObject({
      kind: "FUZZY",
      candidates: [{ sku: "S01" }],
    });
    expect(matchCatalogue("राइस", sampleCatalogue)).toMatchObject({
      kind: "EXACT",
      entry: { sku: "G06" },
    });
    expect(matchCatalogue("ब्रेड", sampleCatalogue)).toMatchObject({
      kind: "EXACT",
      entry: { sku: "G17" },
    });
    expect(matchCatalogue("मिल्क", sampleCatalogue)).toMatchObject({
      kind: "EXACT",
      entry: { sku: "G19" },
    });
  });
});

describe("M7.2.1 multi-product natural segmentation without punctuation or conjunctions", () => {
  it("segments all 8 regression multi-item and box fixtures cleanly", () => {
    const c1 = parseTranscript(
      "1 किलो काजू कतली 2 किलो मोतीचूर लड्डू तीन समोसे और एक डब्बा रसमलाई",
      { catalogue: sampleCatalogue },
    );
    expect(c1.clauses).toHaveLength(4);
    expect(c1.clauses[0]).toMatchObject({ kind: "ADD_ITEM", phrase: "काजू कतली", unit: "kg" });
    expect(c1.clauses[1]).toMatchObject({ kind: "ADD_ITEM", phrase: "मोतीचूर लड्डू", unit: "kg" });
    expect(c1.clauses[2]).toMatchObject({ kind: "ADD_ITEM", phrase: "समोसे", quantity: { value: { numerator: 3 } } });
    expect(c1.clauses[3]).toMatchObject({ kind: "ADD_ITEM", phrase: "रसमलाई", unit: "box" });

    const c2 = parseTranscript(
      "चार समोसे आधा किलो काजू कतली दो डब्बे रसमलाई",
      { catalogue: sampleCatalogue },
    );
    expect(c2.clauses).toHaveLength(3);
    expect(c2.clauses[0]).toMatchObject({ phrase: "समोसे", quantity: { value: { numerator: 4 } } });
    expect(c2.clauses[1]).toMatchObject({ phrase: "काजू कतली", unit: "kg", quantity: { value: { numerator: 1, denominator: 2 } } });
    expect(c2.clauses[2]).toMatchObject({ phrase: "रसमलाई", unit: "box", quantity: { value: { numerator: 2 } } });

    const c3 = parseTranscript("Add one kilogram of Kaju Katli and three samosas", {
      catalogue: sampleCatalogue,
    });
    expect(c3.clauses).toHaveLength(2);
    expect(c3.clauses[0]).toMatchObject({ phrase: "kaju katli", unit: "kg" });
    expect(c3.clauses[1]).toMatchObject({ phrase: "samosas", quantity: { value: { numerator: 3 } } });

    const c4 = parseTranscript("750 gram kaju katli 4 samose 1 rasmalai box", {
      catalogue: sampleCatalogue,
    });
    expect(c4.clauses).toHaveLength(3);
    expect(c4.clauses[0]).toMatchObject({ phrase: "kaju katli", unit: "g", quantity: { value: { numerator: 750 } } });
    expect(c4.clauses[1]).toMatchObject({ phrase: "samose", quantity: { value: { numerator: 4 } } });
    expect(c4.clauses[2]).toMatchObject({ phrase: "rasmalai", unit: "box", quantity: { value: { numerator: 1 } } });

    const c5 = parseTranscript(
      "सवा सात सौ ग्राम काजू कतली पौने आठ सौ ग्राम मोतीचूर लड्डू तीन समोसे",
      { catalogue: sampleCatalogue },
    );
    expect(c5.clauses).toHaveLength(3);
    expect(c5.clauses[0]).toMatchObject({ phrase: "काजू कतली", unit: "g", quantity: { value: { numerator: 725 } } });
    expect(c5.clauses[1]).toMatchObject({ phrase: "मोतीचूर लड्डू", unit: "g", quantity: { value: { numerator: 775 } } });
    expect(c5.clauses[2]).toMatchObject({ phrase: "समोसे", quantity: { value: { numerator: 3 } } });

    const c6 = parseTranscript(
      "Add one kilogram of Kaju Katli two kilograms of Motichoor Laddu three samosas and one box of Rasmalai",
      { catalogue: sampleCatalogue },
    );
    expect(c6.clauses).toHaveLength(4);
    expect(c6.clauses.map((c) => (c.kind === "ADD_ITEM" ? c.phrase : ""))).toEqual([
      "kaju katli",
      "motichoor laddu",
      "samosas",
      "rasmalai",
    ]);

    const c7 = parseTranscript("Kaju Katli 1 kg Samosa 3 pieces Rasmalai 1 box", {
      catalogue: sampleCatalogue,
    });
    expect(c7.clauses).toHaveLength(3);
    expect(c7.clauses[0]).toMatchObject({ phrase: "kaju katli", unit: "kg" });
    expect(c7.clauses[1]).toMatchObject({ phrase: "samosa", unit: "piece", quantity: { value: { numerator: 3 } } });
    expect(c7.clauses[2]).toMatchObject({ phrase: "rasmalai", unit: "box", quantity: { value: { numerator: 1 } } });

    const c8Original = parseTranscript("एड वन किलो काजू कतली थ्री समोसे और वन बॉक्स रसमलाई", {
      catalogue: sampleCatalogue,
    });
    expect(c8Original.clauses).toHaveLength(3);
    expect(c8Original.clauses[0]).toMatchObject({
      kind: "ADD_ITEM",
      phrase: "काजू कतली",
      unit: "kg",
      quantity: { ok: true, value: { numerator: 1, denominator: 1 } },
    });
    expect(c8Original.clauses[1]).toMatchObject({
      kind: "ADD_ITEM",
      phrase: "समोसे",
      quantity: { ok: true, value: { numerator: 3, denominator: 1 } },
    });
    expect(c8Original.clauses[2]).toMatchObject({
      kind: "ADD_ITEM",
      phrase: "रसमलाई",
      unit: "box",
      quantity: { ok: true, value: { numerator: 1, denominator: 1 } },
    });

    for (const singleBox of ["एक डब्बा रसमलाई", "One box of Rasmalai", "Rasmalai one box"]) {
      const boxParsed = parseTranscript(singleBox, { catalogue: sampleCatalogue });
      expect(boxParsed.clauses, singleBox).toHaveLength(1);
      expect(boxParsed.clauses[0], singleBox).toMatchObject({
        kind: "ADD_ITEM",
        phrase: expect.stringMatching(/रसमलाई|rasmalai/),
        unit: "box",
        quantity: { ok: true, value: { numerator: 1, denominator: 1 } },
      });
    }
  });

  it("preserves single-item Hindi trailing verbs, price selectors, negations, and non-billing speech", () => {
    const trailingSingle = parseTranscript("एक किलो काजू कतली डाल दो", {
      catalogue: sampleCatalogue,
    });
    expect(trailingSingle.clauses).toHaveLength(1);
    expect(trailingSingle.clauses[0]).toMatchObject({
      kind: "ADD_ITEM",
      phrase: "काजू कतली",
      unit: "kg",
      quantity: { ok: true, value: { numerator: 1, denominator: 1 } },
    });

    const priceSelector = parseTranscript("दो गुड डे पचास वाले", {
      catalogue: sampleCatalogue,
    });
    expect(priceSelector.clauses).toHaveLength(1);
    expect(priceSelector.clauses[0]).toMatchObject({
      kind: "ADD_ITEM",
      phrase: "गुड डे",
      selector: { pricePoint: "50" },
      quantity: { ok: true, value: { numerator: 2, denominator: 1 } },
    });

    const negated = parseTranscript("do not add two samose", {
      catalogue: sampleCatalogue,
    });
    expect(negated.clauses).toHaveLength(1);
    expect(negated.clauses[0].kind).not.toBe("ADD_ITEM");

    const normalizedGreeting = normalizeCommand("good morning");
    expect(normalizedGreeting.normalized).toBe("good morning");
    expect(parseTranscript("good morning", { catalogue: sampleCatalogue }).clauses[0]).toMatchObject({
      kind: "REJECT",
      reasonCode: "NO_ACTION",
    });
    expect(parseTranscript("how are you", { catalogue: sampleCatalogue }).clauses[0]).toMatchObject({
      kind: "ADD_ITEM",
      hasOrderCue: false,
    });
  });
});
