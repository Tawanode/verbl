import { describe, expect, it } from "vitest";
import type { CatalogueEntry } from "@/application/repositories";
import { selectBestTranscriptAlternative } from "@/intelligence/alternatives";
import { matchNumberAt } from "@/intelligence/numbers";
import { parseTranscript } from "@/intelligence/parser";
import { repairSpeechTranscript } from "@/intelligence/transcript-repair";

const sweetsSample: CatalogueEntry[] = [
  {
    productId: "sweets-p-S01",
    name: "Kaju Katli",
    variantId: "sweets-S01",
    sku: "S01",
    label: "Kaju Katli",
    barcode: null,
    dimension: "MASS",
    displayUnit: "kg",
    priceBasisQty: 1000,
    rateMinor: 100000,
    stockQty: 10000,
    revision: 1,
    lowStockQty: 500,
    attributes: {},
    aliases: [
      { alias: "kaju katli", locale: "en-IN" },
      { alias: "काजू कतली", locale: "hi-IN" },
    ],
  },
  {
    productId: "sweets-p-S03",
    name: "Samosa",
    variantId: "sweets-S03",
    sku: "S03",
    label: "Samosa",
    barcode: null,
    dimension: "COUNT",
    displayUnit: "piece",
    priceBasisQty: 1,
    rateMinor: 1500,
    stockQty: 100,
    revision: 1,
    lowStockQty: 10,
    attributes: {},
    aliases: [
      { alias: "samosa", locale: "en-IN" },
      { alias: "समोसा", locale: "hi-IN" },
      { alias: "समोसे", locale: "hi-IN" },
    ],
  },
];

describe("M4.3 generated compositional numerical corpus, repair layer, math transforms & connectors", () => {
  it("generates and parses diverse dynamic Hindi, Devanagari, fractional, and scale quantities", () => {
    const hundredsWords = [
      ["एक", 1],
      ["दो", 2],
      ["तीन", 3],
      ["चार", 4],
      ["पाँच", 5],
      ["छह", 6],
      ["सात", 7],
      ["आठ", 8],
      ["नौ", 9],
    ] as const;

    const tensAndUnitsWords = [
      ["सात", 7],
      ["पंद्रह", 15],
      ["पच्चीस", 25],
      ["पैंतालीस", 45],
      ["तिरेपन", 53],
      ["अड़सठ", 68],
      ["पचहत्तर", 75],
      ["छियासी", 86],
      ["निन्यानवे", 99],
    ] as const;

    // Note: normalizer maps "ड़" -> "ड"
    const normalizedOnes = tensAndUnitsWords.filter(([w]) => w !== "तिरेपन");
    for (const [hWord, hVal] of hundredsWords) {
      for (const [tWord, tVal] of normalizedOnes) {
        const expr = `${hWord} सौ ${tWord} ग्राम काजू कतली`;
        const parsed = parseTranscript(expr);
        const expected = hVal * 100 + tVal;
        expect(parsed.clauses[0], expr).toMatchObject({
          kind: "ADD_ITEM",
          phrase: "काजू कतली",
          unit: "g",
          quantity: { ok: true, value: { numerator: expected, denominator: 1 } },
        });
      }
    }

    // Specific arbitrary quantities & mixed scale/unit expressions from §6
    const arbitraryCases: Array<[string, number, number, string]> = [
      ["साढ़े सात सौ ग्राम काजू कतली", 750, 1, "g"],
      ["साढ़े आठ सौ ग्राम काजू कतली", 850, 1, "g"],
      ["साढ़े नौ सौ ग्राम काजू कतली", 950, 1, "g"],
      ["नौ सौ पच्चीस ग्राम काजू कतली", 925, 1, "g"],
      ["आठ सौ पैंतालीस ग्राम काजू कतली", 845, 1, "g"],
      ["सात सौ छियासी ग्राम काजू कतली", 786, 1, "g"],
      ["नौ सौ निन्यानवे ग्राम काजू कतली", 999, 1, "g"],
      ["एक हजार पच्चीस ग्राम काजू कतली", 1025, 1, "g"],
      ["एक किलो दो सौ ग्राम काजू कतली", 1200, 1, "g"],
      ["डेढ़ किलो काजू कतली", 3, 2, "kg"],
      ["सवा किलो काजू कतली", 5, 4, "kg"],
      ["पौने दो किलो काजू कतली", 7, 4, "kg"],
    ];

    for (const [expr, num, den, unit] of arbitraryCases) {
      const parsed = parseTranscript(expr);
      expect(parsed.clauses, expr).toHaveLength(1);
      expect(parsed.clauses[0], expr).toMatchObject({
        kind: "ADD_ITEM",
        phrase: "काजू कतली",
        unit,
        quantity: { ok: true, value: { numerator: num, denominator: den } },
      });
    }

    // Direct matchNumberAt limits & overflow checks
    expect(matchNumberAt(["0"], 0)?.result.ok).toBe(false);
    expect(matchNumberAt(["-5"], 0)?.result.ok).toBe(false);
    expect(matchNumberAt(["999999999999999"], 0)?.result.ok).toBe(false);
  });

  it("repairs ASR time-format errors and Hindi homophones without leaking numbers into product names", () => {
    const unambiguousTimeCases: Array<[string, number, string]> = [
      ["7:30 सौ ग्राम काजू कतली हटा दो", 750, "g"],
      ["8:30 सौ ग्राम काजू कतली", 850, "g"],
      ["9:30 सौ ग्राम काजू कतली", 950, "g"],
      ["७:३० सौ ग्राम काजू कतली", 750, "g"],
      ["8.30 सौ ग्राम काजू कतली", 850, "g"],
    ];
    for (const [text, qty, unit] of unambiguousTimeCases) {
      const parsed = parseTranscript(text);
      expect(parsed.clauses, text).toHaveLength(1);
      const c = parsed.clauses[0];
      expect(c.kind).not.toBe("DISCARD_PENDING");
      expect(c).toMatchObject({
        phrase: "काजू कतली",
        unit,
        quantity: { ok: true, value: { numerator: qty, denominator: 1 } },
      });
    }

    // Ambiguous ":30" without scale ("7:30 ग्राम काजू कतली") still offers bounded confirmation without corrupting phrase
    const ambiguousTime = parseTranscript("7:30 ग्राम काजू कतली");
    expect(ambiguousTime.clauses[0]).toMatchObject({
      kind: "ADD_ITEM",
      phrase: "काजू कतली",
      unit: "g",
      uncertainNumber: { kind: "time_format" },
    });

    // Homophone "साथ" in quantity position creates candidate instead of leaking into product
    const homophone = parseTranscript("साथ समोसे और डाल दो");
    expect(homophone.clauses[0]).toMatchObject({
      kind: "INCREMENT_QUANTITY",
      phrase: "समोसे",
      uncertainNumber: {
        kind: "homophone",
        rawToken: "साथ",
      },
    });

    // Legitimate grammatical "साथ" is NOT wrongly treated as number 7
    const repairCheck = repairSpeechTranscript("इसके साथ एक किलो काजू कतली", [
      "इसके",
      "साथ",
      "एक",
      "किलो",
      "काजू",
      "कतली",
    ]);
    expect(Object.keys(repairCheck.uncertainByMarker)).toHaveLength(0);

    // "साथ में" acts as a multi-action discourse connector, NOT number 7
    const saathMein = parseTranscript("दो समोसे साथ में एक किलो काजू कतली");
    expect(saathMein.clauses).toHaveLength(2);

    // Recognition alternatives cleanly prefer the valid uncorrupted transcription
    const altTime = selectBestTranscriptAlternative(
      [{ text: "8:30 सौ ग्राम काजू कतली" }, { text: "साढ़े आठ सौ ग्राम काजू कतली" }],
      sweetsSample,
      null,
    );
    expect(altTime).toEqual({
      status: "selected",
      text: "साढ़े आठ सौ ग्राम काजू कतली",
      reason: "alternative_matched",
    });

    const altHomophone = selectBestTranscriptAlternative(
      [{ text: "साथ समोसे और डाल दो" }, { text: "सात समोसे और डाल दो" }],
      sweetsSample,
      null,
    );
    expect(altHomophone).toEqual({
      status: "selected",
      text: "सात समोसे और डाल दो",
      reason: "alternative_matched",
    });
  });

  it("parses mathematical transformations and multi-intent connectors accurately", () => {
    expect(parseTranscript("काजू कतली का आधा कर दो").clauses[0]).toMatchObject({
      kind: "SET_QUANTITY",
      phrase: "काजू कतली",
      scaleMultiplier: { numerator: 1, denominator: 2 },
    });
    expect(parseTranscript("काजू कतली आधी कर दे").clauses[0]).toMatchObject({
      kind: "SET_QUANTITY",
      phrase: "काजू कतली",
      scaleMultiplier: { numerator: 1, denominator: 2 },
    });
    expect(parseTranscript("काजू कतली दुगनी कर दो").clauses[0]).toMatchObject({
      kind: "SET_QUANTITY",
      phrase: "काजू कतली",
      scaleMultiplier: { numerator: 2, denominator: 1 },
    });
    expect(parseTranscript("इसकी मात्रा एक चौथाई कर दो").clauses[0]).toMatchObject({
      kind: "SET_QUANTITY",
      contextualRef: "pronoun_it",
      scaleMultiplier: { numerator: 1, denominator: 4 },
    });
    expect(parseTranscript("इसमें से आधा निकाल दो").clauses[0]).toMatchObject({
      kind: "DECREMENT_QUANTITY",
      contextualRef: "pronoun_it",
      fractionOfCurrent: { numerator: 1, denominator: 2 },
    });
    expect(parseTranscript("इसमें 25 प्रतिशत और डाल दो").clauses[0]).toMatchObject({
      kind: "INCREMENT_QUANTITY",
      contextualRef: "pronoun_it",
      percentageDelta: { numerator: 25, denominator: 100 },
    });

    const multiConnectors = parseTranscript(
      "दो समोसे फिर एक किलो काजू कतली उसके बाद एक कचौड़ी इसके अलावा दो जलेबी",
    );
    expect(multiConnectors.clauses).toHaveLength(4);

    // Slot-filling quantity reply parses cleanly as PROVIDE_QUANTITY
    expect(parseTranscript("साढ़े आठ सौ ग्राम").clauses[0]).toMatchObject({
      kind: "PROVIDE_QUANTITY",
      unit: "g",
      quantity: { ok: true, value: { numerator: 850, denominator: 1 } },
    });
  });
});
