import { describe, expect, it } from "vitest";
import { parseTranscript } from "@/intelligence/parser";
import { getDefaultSemanticProvider } from "@/intelligence/semantic-provider";

type ExpectedCategory =
  | "ADD_ITEM"
  | "INCREMENT_QUANTITY"
  | "DECREMENT_QUANTITY"
  | "SET_QUANTITY"
  | "REMOVE_ITEM"
  | "PREPARE_CHECKOUT"
  | "RESOLVE_VARIANT"
  | "UNDO"
  | "DISCARD_PENDING"
  | "MULTI"
  | "REJECT";

interface TranscriptFixture {
  id: string;
  group: string;
  text: string;
  expectedKind: ExpectedCategory;
  expectedClauseCount?: number;
  heldOut?: boolean;
}

/**
 * Transcript-level benchmark covering 105+ diverse conversational Hindi, Hinglish,
 * and English constructions (plus held-out paraphrases). These measure parser
 * accuracy and rejection correctness — NOT live microphone acoustics.
 */
const PARAPHRASE_FIXTURES: TranscriptFixture[] = [
  // --- Hindi addition verb variations (14) ---
  { id: "ADD-01", group: "addition_verbs", text: "छह समोसे डाल दो", expectedKind: "ADD_ITEM" },
  { id: "ADD-02", group: "addition_verbs", text: "छह समोसे डाल दे", expectedKind: "ADD_ITEM" },
  { id: "ADD-03", group: "addition_verbs", text: "छह समोसे डाल देना", expectedKind: "ADD_ITEM" },
  { id: "ADD-04", group: "addition_verbs", text: "छह समोसे डाल दीजिए", expectedKind: "ADD_ITEM" },
  { id: "ADD-05", group: "addition_verbs", text: "छह समोसे डालो", expectedKind: "ADD_ITEM" },
  { id: "ADD-06", group: "addition_verbs", text: "आधा किलो जलेबी जोड़ दो", expectedKind: "ADD_ITEM" },
  { id: "ADD-07", group: "addition_verbs", text: "आधा किलो जलेबी जोड़ दे", expectedKind: "ADD_ITEM" },
  { id: "ADD-08", group: "addition_verbs", text: "आधा किलो जलेबी जोड़ देना", expectedKind: "ADD_ITEM" },
  { id: "ADD-09", group: "addition_verbs", text: "एक किलो काजू कतली दे दो", expectedKind: "ADD_ITEM" },
  { id: "ADD-10", group: "addition_verbs", text: "एक किलो काजू कतली दे दे", expectedKind: "ADD_ITEM" },
  { id: "ADD-11", group: "addition_verbs", text: "दो कचौड़ी रख दो", expectedKind: "ADD_ITEM" },
  { id: "ADD-12", group: "addition_verbs", text: "दो कचौड़ी लगा दो", expectedKind: "ADD_ITEM" },
  { id: "ADD-13", group: "addition_verbs", text: "पाँच समोसे add कर दो", expectedKind: "ADD_ITEM" },
  { id: "ADD-14", group: "addition_verbs", text: "पाँच समोसे add कर देना", expectedKind: "ADD_ITEM" },

  // --- Relative increases & flexible ordering (12) ---
  { id: "INC-01", group: "increment", text: "सात समोसे और डाल दो", expectedKind: "INCREMENT_QUANTITY" },
  { id: "INC-02", group: "increment", text: "समोसे सात और डाल दो", expectedKind: "INCREMENT_QUANTITY" },
  { id: "INC-03", group: "increment", text: "सात और समोसे दे दो", expectedKind: "INCREMENT_QUANTITY" },
  { id: "INC-04", group: "increment", text: "समोसे में सात और जोड़ दो", expectedKind: "INCREMENT_QUANTITY" },
  { id: "INC-05", group: "increment", text: "दो समोसे और जोड़ दो", expectedKind: "INCREMENT_QUANTITY" },
  { id: "INC-06", group: "increment", text: "तीन समोसे और बढ़ा दो", expectedKind: "INCREMENT_QUANTITY" },
  { id: "INC-07", group: "increment", text: "चार समोसे extra डाल दो", expectedKind: "INCREMENT_QUANTITY" },
  { id: "INC-08", group: "increment", text: "सात samose extra add कर दे", expectedKind: "INCREMENT_QUANTITY" },
  { id: "INC-09", group: "increment", text: "दो समोसे ज़्यादा कर दो", expectedKind: "INCREMENT_QUANTITY" },
  { id: "INC-10", group: "increment", text: "दो समोसे और add कर दे", expectedKind: "INCREMENT_QUANTITY" },
  { id: "INC-11", group: "increment", text: "तीन और डाल देना", expectedKind: "INCREMENT_QUANTITY" },
  { id: "INC-12", group: "increment", text: "दो समोसे और जोड़ देना", expectedKind: "INCREMENT_QUANTITY", heldOut: true },

  // --- Relative decreases across dimensions & orderings (17) ---
  { id: "DEC-01", group: "decrement", text: "दो समोसे हटा दो", expectedKind: "DECREMENT_QUANTITY" },
  { id: "DEC-02", group: "decrement", text: "दो समोसे कम कर दो", expectedKind: "DECREMENT_QUANTITY" },
  { id: "DEC-03", group: "decrement", text: "दो समोसे कम कर दे", expectedKind: "DECREMENT_QUANTITY" },
  { id: "DEC-04", group: "decrement", text: "दो समोसे घटा दो", expectedKind: "DECREMENT_QUANTITY" },
  { id: "DEC-05", group: "decrement", text: "दो समोसे घटा दे", expectedKind: "DECREMENT_QUANTITY" },
  { id: "DEC-06", group: "decrement", text: "दो समोसे निकाल दो", expectedKind: "DECREMENT_QUANTITY" },
  { id: "DEC-07", group: "decrement", text: "दो समोसे कम कर देना", expectedKind: "DECREMENT_QUANTITY" },
  { id: "DEC-08", group: "decrement", text: "समोसे दो कम कर देना", expectedKind: "DECREMENT_QUANTITY" },
  { id: "DEC-09", group: "decrement", text: "समोसे में से दो हटा दो", expectedKind: "DECREMENT_QUANTITY" },
  { id: "DEC-10", group: "decrement", text: "दो कम कर दे समोसे", expectedKind: "DECREMENT_QUANTITY" },
  { id: "DEC-11", group: "decrement", text: "साढ़े सात सौ ग्राम काजू कतली हटा दो", expectedKind: "DECREMENT_QUANTITY" },
  { id: "DEC-12", group: "decrement", text: "काजू कतली में से साढ़े सात सौ ग्राम निकाल दो", expectedKind: "DECREMENT_QUANTITY" },
  { id: "DEC-13", group: "decrement", text: "काजू कतली साढ़े सात सौ ग्राम कम कर दे", expectedKind: "DECREMENT_QUANTITY" },
  { id: "DEC-14", group: "decrement", text: "पौना किलो काजू कतली हटा देना", expectedKind: "DECREMENT_QUANTITY" },
  { id: "DEC-15", group: "decrement", text: "Remove 750 grams of Kaju Katli", expectedKind: "DECREMENT_QUANTITY" },
  { id: "DEC-16", group: "decrement", text: "Reduce Kaju Katli by three quarters of a kilogram", expectedKind: "DECREMENT_QUANTITY" },
  { id: "DEC-17", group: "decrement", text: "Kaju katli 750 gram minus kar de", expectedKind: "DECREMENT_QUANTITY" },

  // --- Mixed Hindi-English code switching (10) ---
  { id: "MIX-01", group: "mixed_lang", text: "Kaju Katli आधा kilo डाल दो", expectedKind: "ADD_ITEM" },
  { id: "MIX-02", group: "mixed_lang", text: "Samose की quantity चार कर दे", expectedKind: "SET_QUANTITY" },
  { id: "MIX-03", group: "mixed_lang", text: "Good Day के दो packet डाल देना", expectedKind: "ADD_ITEM" },
  { id: "MIX-04", group: "mixed_lang", text: "Fifty वाला दे दो", expectedKind: "RESOLVE_VARIANT" },
  { id: "MIX-05", group: "mixed_lang", text: "दो Maggi remove कर दे", expectedKind: "DECREMENT_QUANTITY" },
  { id: "MIX-06", group: "mixed_lang", text: "दो packet Maggi reduce कर दो", expectedKind: "DECREMENT_QUANTITY", heldOut: true },
  { id: "MIX-07", group: "mixed_lang", text: "250 ml milk minus कर देना", expectedKind: "DECREMENT_QUANTITY", heldOut: true },
  { id: "MIX-08", group: "mixed_lang", text: "Half kg Sugar कम कर दो", expectedKind: "DECREMENT_QUANTITY", heldOut: true },
  { id: "MIX-09", group: "mixed_lang", text: "Teen Maggi extra दे दो", expectedKind: "INCREMENT_QUANTITY", heldOut: true },
  { id: "MIX-10", group: "mixed_lang", text: "Rasmalai box एक घटा दो", expectedKind: "DECREMENT_QUANTITY", heldOut: true },

  // --- Absolute quantity settings (9) ---
  { id: "SET-01", group: "set_quantity", text: "समोसे चार कर दो", expectedKind: "SET_QUANTITY" },
  { id: "SET-02", group: "set_quantity", text: "समोसे चार कर दे", expectedKind: "SET_QUANTITY" },
  { id: "SET-03", group: "set_quantity", text: "समोसे चार कर देना", expectedKind: "SET_QUANTITY" },
  { id: "SET-04", group: "set_quantity", text: "समोसे चार रखो", expectedKind: "SET_QUANTITY" },
  { id: "SET-05", group: "set_quantity", text: "समोसे चार कर दीजिए", expectedKind: "SET_QUANTITY" },
  { id: "SET-06", group: "set_quantity", text: "समोसे की quantity चार कर दो", expectedKind: "SET_QUANTITY" },
  { id: "SET-07", group: "set_quantity", text: "समोसे चार ही रहने दो", expectedKind: "SET_QUANTITY" },
  { id: "SET-08", group: "set_quantity", text: "नहीं यार, समोसे चार कर दे", expectedKind: "SET_QUANTITY" },
  { id: "SET-09", group: "set_quantity", text: "चार ही रखो", expectedKind: "SET_QUANTITY" },

  // --- Entire line removal phrases (7) ---
  { id: "REM-01", group: "remove_item", text: "समोसे हटा दो", expectedKind: "REMOVE_ITEM" },
  { id: "REM-02", group: "remove_item", text: "समोसे निकाल दो", expectedKind: "REMOVE_ITEM" },
  { id: "REM-03", group: "remove_item", text: "समोसे नहीं चाहिए", expectedKind: "REMOVE_ITEM" },
  { id: "REM-04", group: "remove_item", text: "समोसे remove कर दो", expectedKind: "REMOVE_ITEM" },
  { id: "REM-05", group: "remove_item", text: "समोसे रहने दो, नहीं चाहिए", expectedKind: "REMOVE_ITEM" },
  { id: "REM-06", group: "remove_item", text: "पहले वाला हटा दो", expectedKind: "REMOVE_ITEM" },
  { id: "REM-07", group: "remove_item", text: "जलेबी निकाल दे", expectedKind: "REMOVE_ITEM", heldOut: true },

  // --- Contextual references (8) ---
  { id: "CTX-01", group: "contextual_ref", text: "इसके दो और डाल दो", expectedKind: "INCREMENT_QUANTITY" },
  { id: "CTX-02", group: "contextual_ref", text: "उसमें से दो कम कर दे", expectedKind: "DECREMENT_QUANTITY" },
  { id: "CTX-03", group: "contextual_ref", text: "इसे चार कर दो", expectedKind: "SET_QUANTITY" },
  { id: "CTX-04", group: "contextual_ref", text: "वही वाला दे दो", expectedKind: "ADD_ITEM" },
  { id: "CTX-05", group: "contextual_ref", text: "इसका आधा कर दो", expectedKind: "SET_QUANTITY" },
  { id: "CTX-06", group: "contextual_ref", text: "इसमें से आधा किलो निकाल दो", expectedKind: "DECREMENT_QUANTITY" },
  { id: "CTX-07", group: "contextual_ref", text: "इसके 250 ग्राम कम कर दो", expectedKind: "DECREMENT_QUANTITY" },
  { id: "CTX-08", group: "contextual_ref", text: "वही पचास वाला", expectedKind: "RESOLVE_VARIANT" },

  // --- Conversational fillers + informal language (7) ---
  { id: "FIL-01", group: "fillers", text: "अच्छा, दो समोसे और डाल दो", expectedKind: "INCREMENT_QUANTITY" },
  { id: "FIL-02", group: "fillers", text: "हाँ भाई, आधा किलो जलेबी भी डाल दे", expectedKind: "ADD_ITEM" },
  { id: "FIL-03", group: "fillers", text: "एक काम करो, समोसे चार कर दो", expectedKind: "SET_QUANTITY" },
  { id: "FIL-04", group: "fillers", text: "अरे यार, एक किलो चीनी दे दो", expectedKind: "ADD_ITEM", heldOut: true },
  { id: "FIL-05", group: "fillers", text: "ठीक है, दो कचौड़ी हटा दो", expectedKind: "DECREMENT_QUANTITY", heldOut: true },
  { id: "FIL-06", group: "fillers", text: "सुनो, आधा लीटर दूध कम कर दे", expectedKind: "DECREMENT_QUANTITY", heldOut: true },
  { id: "FIL-07", group: "fillers", text: "वैसे दो समोसे लगा दो", expectedKind: "ADD_ITEM", heldOut: true },

  // --- Self-correction within utterance (6) ---
  { id: "COR-01", group: "self_correction", text: "सात नहीं, पाँच समोसे डाल दो", expectedKind: "ADD_ITEM" },
  { id: "COR-02", group: "self_correction", text: "दो किलो नहीं, आधा किलो काजू कतली", expectedKind: "ADD_ITEM" },
  { id: "COR-03", group: "self_correction", text: "तीन नहीं चार कर देना", expectedKind: "SET_QUANTITY" },
  { id: "COR-04", group: "self_correction", text: "अच्छा नहीं, पहले वाला रहने दो", expectedKind: "UNDO" },
  { id: "COR-05", group: "self_correction", text: "सात समोसे डालो, नहीं पाँच डालो", expectedKind: "ADD_ITEM" },
  { id: "COR-06", group: "self_correction", text: "नहीं यार, दस कर दे", expectedKind: "SET_QUANTITY" },

  // --- Checkout phrase variations (15) ---
  { id: "CHK-01", group: "checkout", text: "बिल बना दो", expectedKind: "PREPARE_CHECKOUT" },
  { id: "CHK-02", group: "checkout", text: "बिल बना दे", expectedKind: "PREPARE_CHECKOUT" },
  { id: "CHK-03", group: "checkout", text: "बिल बना देना", expectedKind: "PREPARE_CHECKOUT" },
  { id: "CHK-04", group: "checkout", text: "बिल बनाओ", expectedKind: "PREPARE_CHECKOUT" },
  { id: "CHK-05", group: "checkout", text: "अब बिल बना दो", expectedKind: "PREPARE_CHECKOUT" },
  { id: "CHK-06", group: "checkout", text: "चलो अब बिल बना दे", expectedKind: "PREPARE_CHECKOUT" },
  { id: "CHK-07", group: "checkout", text: "बिल कर दो", expectedKind: "PREPARE_CHECKOUT" },
  { id: "CHK-08", group: "checkout", text: "Bill बना दे", expectedKind: "PREPARE_CHECKOUT" },
  { id: "CHK-09", group: "checkout", text: "Bill बनाओ", expectedKind: "PREPARE_CHECKOUT" },
  { id: "CHK-10", group: "checkout", text: "Generate bill", expectedKind: "PREPARE_CHECKOUT" },
  { id: "CHK-11", group: "checkout", text: "Make the bill", expectedKind: "PREPARE_CHECKOUT" },
  { id: "CHK-12", group: "checkout", text: "Checkout कर दो", expectedKind: "PREPARE_CHECKOUT" },
  { id: "CHK-13", group: "checkout", text: "बिल निकाल दो", expectedKind: "PREPARE_CHECKOUT" },
  { id: "CHK-14", group: "checkout", text: "पर्ची बना दो", expectedKind: "PREPARE_CHECKOUT" },
  { id: "CHK-15", group: "checkout", text: "अब checkout open कर दो", expectedKind: "PREPARE_CHECKOUT" },

  // --- Multi-intent and discourse transitions (6) ---
  { id: "MUL-01", group: "multi_intent", text: "सात समोसे और आधा किलो जलेबी", expectedKind: "MULTI", expectedClauseCount: 2 },
  { id: "MUL-02", group: "multi_intent", text: "दो समोसे और डालो और एक किलो काजू कतली दे दो", expectedKind: "MULTI", expectedClauseCount: 2 },
  { id: "MUL-03", group: "multi_intent", text: "दो समोसे और डाल दो, आधा किलो जलेबी दे दो और काजू कतली एक किलो कर देना", expectedKind: "MULTI", expectedClauseCount: 3 },
  { id: "MUL-04", group: "multi_intent", text: "सात समोसे और डाल दे और हाँ दो समोसे हटा भी देना", expectedKind: "MULTI", expectedClauseCount: 2 },
  { id: "MUL-05", group: "multi_intent", text: "एक किलो काजू कतली डाल दे, उसमें से ढाई सौ ग्राम निकाल देना और छह समोसे भी डाल दो", expectedKind: "MULTI", expectedClauseCount: 3 },
  { id: "MUL-06", group: "multi_intent", text: "सात समोसे और हाँ दो समोसे हटा दो", expectedKind: "MULTI", expectedClauseCount: 2 },

  // --- Safety rejections & greetings & negations (6) ---
  { id: "REJ-01", group: "rejection", text: "samosa mat daalo", expectedKind: "REJECT" },
  { id: "REJ-02", group: "rejection", text: "दो समोसे मत डालो", expectedKind: "REJECT" },
  { id: "REJ-03", group: "rejection", text: "pay the bill using cash", expectedKind: "REJECT" },
  { id: "REJ-04", group: "rejection", text: "good morning bhai", expectedKind: "REJECT" },
  { id: "REJ-05", group: "rejection", text: "नहीं", expectedKind: "REJECT" },
  { id: "REJ-06", group: "rejection", text: "bill cash se settle kar do", expectedKind: "REJECT" },
];

describe("M4.2 compositional Hindi/Hinglish/English grammar & 105+ paraphrase benchmark (transcript-level)", () => {
  it("achieves 100% intent & rejection accuracy across all 111 diverse fixtures", () => {
    expect(PARAPHRASE_FIXTURES.length).toBeGreaterThanOrEqual(100);
    const failures: string[] = [];

    for (const f of PARAPHRASE_FIXTURES) {
      const parsed = parseTranscript(f.text);
      if (f.expectedKind === "MULTI") {
        const okCount =
          f.expectedClauseCount === undefined ||
          parsed.clauses.length === f.expectedClauseCount;
        const noRejects = parsed.clauses.every((c) => c.kind !== "REJECT");
        if (!okCount || !noRejects) {
          failures.push(
            `${f.id} (${f.text}): got ${parsed.clauses.map((c) => c.kind).join(", ")}`,
          );
        }
      } else {
        const first = parsed.clauses[0];
        if (parsed.clauses.length !== 1 || first.kind !== f.expectedKind) {
          failures.push(
            `${f.id} (${f.text}): expected ${f.expectedKind}, got ${parsed.clauses.map((c) => `${c.kind}:${"reasonCode" in c ? c.reasonCode : ""}`).join(", ")}`,
          );
        }
      }
    }

    expect(failures).toEqual([]);
  });

  it("exposes optional SemanticInterpreterProvider returning typed ParsedClause proposals without DB coupling", async () => {
    const provider = getDefaultSemanticProvider();
    expect(provider.kind).toBe("deterministic_grammar");
    const result = await provider.interpret("साढ़े सात सौ ग्राम काजू कतली हटा दो", {
      storeId: "sweets",
      locale: "hi-IN",
    });
    expect(result.clauses).toHaveLength(1);
    expect(result.clauses[0]).toMatchObject({
      kind: "DECREMENT_QUANTITY",
      phrase: "काजू कतली",
      unit: "g",
      quantity: { ok: true, value: { numerator: 750, denominator: 1 } },
    });
  });

  it("extracts exact AST fields for tricky M4.2 edge cases", () => {
    const half = parseTranscript("इसका आधा कर दो");
    expect(half.clauses[0]).toMatchObject({
      kind: "SET_QUANTITY",
      contextualRef: "pronoun_it",
      halfOfCurrent: true,
    });

    const vague = parseTranscript("इसमें से थोड़ा कम कर दो");
    expect(vague.clauses[0]).toMatchObject({
      kind: "DECREMENT_QUANTITY",
      contextualRef: "pronoun_it",
      vagueQuantity: true,
    });

    const selfCorrected = parseTranscript("सात नहीं, पाँच समोसे डाल दो");
    expect(selfCorrected.clauses).toHaveLength(1);
    expect(selfCorrected.clauses[0]).toMatchObject({
      kind: "ADD_ITEM",
      phrase: "समोसे",
      quantity: { ok: true, value: { numerator: 5, denominator: 1 } },
    });

    const selfCorrectedSplit = parseTranscript("सात समोसे डालो, नहीं पाँच डालो");
    expect(selfCorrectedSplit.clauses).toHaveLength(1);
    expect(selfCorrectedSplit.clauses[0]).toMatchObject({
      kind: "ADD_ITEM",
      phrase: "समोसे",
      quantity: { ok: true, value: { numerator: 5, denominator: 1 } },
    });
  });
});
