import {
  MAX_COMMAND_CHARS,
  MAX_COMMAND_CLAUSES,
  type ContextualRefKind,
  type ParsedClause,
  type ParsedNumberResult,
  type ScaleRatio,
  type TargetSelector,
  type UncertainNumberSpec,
} from "./contracts";
import { normalizeCommand, stripEdgeCourtesy, type NormalizedToken } from "./normalizer";
import { isNumberToken, matchNumberAt, parseNumericLiteral, rationalToIntegerIfWhole } from "./numbers";
import {
  isFractionalModifierStem,
  repairSpeechTranscript,
  type UncertainNumberProposal,
} from "./transcript-repair";
import { parseUnitToken, unitDimension } from "./units";

const SINGLE_CLAUSE_JOINERS = new Set(["and", "aur", "और", "फिर", "phir", "then", "also"]);

const TWO_WORD_CLAUSE_JOINERS: [string, string][] = [
  ["इसके", "अलावा"],
  ["iske", "alawa"],
  ["इसके", "बाद"],
  ["उसके", "बाद"],
  ["uske", "baad"],
  ["साथ", "में"],
  ["साथ", "मे"],
  ["saath", "mein"],
  ["saath", "me"],
  ["साथ", "ही"],
  ["saath", "hi"],
];

const HARMLESS_FILLERS = new Set([
  "अच्छा",
  "accha",
  "achha",
  "हाँ",
  "हां",
  "haan",
  "han",
  "ठीक",
  "चलो",
  "chalo",
  "चलिए",
  "chaliye",
  "अरे",
  "are",
  "arey",
  "यार",
  "yaar",
  "सुनो",
  "suno",
  "वैसे",
  "waise",
  "अब",
  "ab",
  "बस",
  "bas",
  "hey",
  "well",
  "now",
  "so",
  "ok",
  "okay",
  "also",
  "please",
  "pls",
  "plz",
  "kindly",
  "bhai",
  "bhaiya",
  "ji",
  "sir",
  "madam",
  "zara",
  "jara",
  "kripya",
  "krpya",
  "भाई",
  "भैया",
  "जी",
  "कृपया",
  "ज़रा",
  "जरा",
]);

const MULTI_WORD_FILLERS: string[][] = [
  ["एक", "काम", "करो"],
  ["एक", "काम", "कर"],
  ["ek", "kaam", "karo"],
  ["ऐसा", "करो"],
  ["aisa", "karo"],
  ["ठीक", "है"],
  ["theek", "hai"],
  ["thik", "hai"],
  ["थोड़ा", "रुको"],
  ["थोडा", "रुको"],
  ["thoda", "ruko"],
  ["अरे", "यार"],
  ["are", "yaar"],
];

const ADD_PREVERB_STEMS = new Set([
  "डाल",
  "डालो",
  "डालिए",
  "जोड़",
  "जोड",
  "जोड़ो",
  "जोडो",
  "दे",
  "देना",
  "दें",
  "दीजिए",
  "दीजिये",
  "दो",
  "बना",
  "बनाओ",
  "बनाइए",
  "बनाइये",
  "बढ़ा",
  "बढा",
  "बढ़ाओ",
  "बढाओ",
  "रख",
  "रखो",
  "लगा",
  "लगाओ",
  "add",
  "more",
  "extra",
  "daal",
  "dal",
  "dalo",
  "daalo",
  "jod",
  "jodo",
  "bana",
  "banao",
  "banaiye",
  "de",
  "dena",
  "dijiye",
  "dejiye",
  "badha",
  "badhao",
  "rakh",
  "laga",
]);

const LEADING_ADD_VERBS = new Set([
  "add",
  "daalo",
  "dalo",
  "put",
  "give",
  "dena",
  "डालो",
  "दीजिए",
]);

const PRICE_POINT_SUFFIXES = new Set([
  "wala",
  "wale",
  "wali",
  "walaa",
  "ka",
  "ke",
  "ki",
  "rs",
  "rupee",
  "rupees",
  "rupaye",
  "वाला",
  "वाले",
  "वाली",
  "का",
  "के",
  "की",
]);

const CURRENCY_UNITS = new Set(["rs", "rupee", "rupees", "rupaye", "inr", "₹"]);

const PERCENT_TOKENS = new Set([
  "%",
  "percent",
  "percentage",
  "pct",
  "प्रतिशत",
  "फीसदी",
  "फ़ीसदी",
  "फीसद",
  "फ़ीसद",
]);

const ADDITIVE_MODIFIERS = new Set([
  "aur",
  "और",
  "extra",
  "अतिरिक्त",
  "ज़्यादा",
  "ज्यादा",
  "zyada",
  "jyada",
  "more",
  "plus",
]);

const VAGUE_QTY_WORDS = new Set([
  "थोड़ा",
  "थोडा",
  "थोड़ी",
  "थोडी",
  "थोड़े",
  "थोडे",
  "thoda",
  "thodi",
  "thode",
  "कुछ",
  "kuch",
  "some",
  "little",
]);

const HALF_WORDS = new Set(["आधा", "आधी", "आधे", "आथा", "आदा", "आथी", "आदी", "aadha", "adha", "aadhi", "half"]);
const DOUBLE_WORDS = new Set(["दुगना", "दुगनी", "दुगने", "दोगुना", "दोगुनी", "दोगुने", "दुगुना", "dugna", "dugni", "doguna", "double", "twice", "2x"]);
const TRIPLE_WORDS = new Set(["तिगुना", "तिगुनी", "तिगुने", "tiguna", "tiguni", "triple", "thrice", "3x"]);
const QUADRUPLE_WORDS = new Set(["चौगुना", "चौगुनी", "chauguna", "4x"]);

const PRONOUN_IT_REFS = new Set([
  "इस",
  "इसे",
  "इसको",
  "इसका",
  "इसकी",
  "इसके",
  "इसमें",
  "इन्हें",
  "उस",
  "उसे",
  "उसको",
  "उसका",
  "उसकी",
  "उसके",
  "उसमें",
  "is",
  "ise",
  "isko",
  "iska",
  "iski",
  "iske",
  "isme",
  "ismein",
  "inhe",
  "us",
  "use",
  "usko",
  "uska",
  "uski",
  "uske",
  "usme",
  "usmein",
  "it",
  "this",
  "that",
]);

const SAME_LAST_REFS = new Set(["वही", "wahi", "vahi", "same"]);
const ORDINAL_FIRST_REFS = new Set(["पहला", "पहले", "pehla", "pehle", "pahla", "first"]);

const CASE_CONNECTORS = new Set([
  "of",
  "by",
  "to",
  "ka",
  "ke",
  "ki",
  "se",
  "mein",
  "me",
  "का",
  "के",
  "की",
  "से",
  "में",
  "quantity",
  "क्वांटिटी",
  "मात्रा",
  "matra",
]);

const CHECKOUT_NOUNS = new Set([
  "bill",
  "बिल",
  "checkout",
  "चेकआउट",
  "receipt",
  "parchi",
  "पर्ची",
  "invoice",
]);

const CHECKOUT_ALLOWED_WORDS = new Set([
  ...CHECKOUT_NOUNS,
  "bana",
  "banao",
  "banaiye",
  "banade",
  "banado",
  "kar",
  "karo",
  "kardo",
  "karde",
  "nikal",
  "nikalo",
  "generate",
  "make",
  "prepare",
  "create",
  "open",
  "review",
  "la",
  "lao",
  "do",
  "de",
  "dena",
  "dijiye",
  "the",
  "a",
  "my",
  "बना",
  "बनाओ",
  "बनाइए",
  "कर",
  "करो",
  "निकाल",
  "निकालो",
  "तैयार",
  "खोल",
  "खोलो",
  "लाओ",
  "दो",
  "दे",
  "दें",
  "देना",
  "देदें",
  "दीजिए",
  "दीजिये",
  "बनाइये",
  "निकालिए",
  "निकालिये",
  "खोलिए",
  "खोलिये",
  "चाहिए",
  "chahiye",
  "अब",
  "चलो",
]);

const OUT_OF_SCOPE_PHRASES = [
  /^(pay|complete|confirm|settle|finish|collect|record)\b.*\b(bill|payment|cash|upi|digital|credit|sale|invoice|repayment)\b/,
  /\b(using|via|by)\s+(cash|upi|digital|card|credit)\b/,
  /\b(payment|pay|paid|cash|upi|card|settle)\b.*\b(bill|बिल|checkout)\b/,
];

const GREETING_PATTERNS = [
  /^(hi|hello|hey|namaste|good morning|good afternoon|good evening|thanks|thank you|dhanyawad|ok|okay)\b/,
];

const REPAIR_MARKER_RE = /^__verbl_repair_(\d+)__$/;

const UNIT_FACTOR_TO_BASE: Record<string, { dim: string; baseUnit: string; factor: bigint }> = {
  g: { dim: "MASS", baseUnit: "g", factor: 1n },
  kg: { dim: "MASS", baseUnit: "g", factor: 1000n },
  mL: { dim: "VOLUME", baseUnit: "mL", factor: 1n },
  L: { dim: "VOLUME", baseUnit: "mL", factor: 1000n },
  cm: { dim: "LENGTH", baseUnit: "cm", factor: 1n },
  m: { dim: "LENGTH", baseUnit: "cm", factor: 100n },
};

function gcdBig(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x === 0n ? 1n : x;
}

type VerbAction = "ADD" | "INCREMENT" | "DECREMENT" | "SET" | "REMOVE";

interface VerbMatch {
  action: VerbAction;
  start: number;
  end: number;
}

const AUXILIARY_SET = new Set([
  "do",
  "de",
  "dena",
  "dijiye",
  "dejiye",
  "kar",
  "karo",
  "kardo",
  "karde",
  "lo",
  "le",
  "lena",
  "lijiye",
  "rakh",
  "rakho",
  "दो",
  "दे",
  "दें",
  "देना",
  "दीजिए",
  "दीजिये",
  "कर",
  "करो",
  "लो",
  "ले",
  "लें",
  "लेना",
  "लीजिए",
  "लीजिये",
  "रख",
  "रखो",
  "रखिए",
]);

const MALFORMED_INCREMENT_STEMS = new Set([
  "डाड़",
  "डाड",
  "डार",
  "डालू",
  "डालगु",
  "डालगू",
  "डालगा",
  "डालगो",
]);

const GARBLED_ADD_AUX = new Set([
  "रोगा",
  "रोग",
  "गा",
  "गु",
  "गू",
  "गो",
  "देगा",
  "दूंगा",
  "दूँगा",
  "लोगा",
]);

function isAddStem(w: string): boolean {
  return (
    w === "डाल" ||
    w === "डालो" ||
    w === "डालिए" ||
    w === "डालिये" ||
    w === "जोड़" ||
    w === "जोड" ||
    w === "जोड़ो" ||
    w === "जोडो" ||
    w === "बना" ||
    w === "बनाओ" ||
    w === "बनाइए" ||
    w === "बनाइये" ||
    w === "लगा" ||
    w === "लगाओ" ||
    w === "रख" ||
    w === "daal" ||
    w === "dal" ||
    w === "dalo" ||
    w === "daalo" ||
    w === "jod" ||
    w === "jodo" ||
    w === "bana" ||
    w === "banao" ||
    w === "banaiye" ||
    w === "laga" ||
    w === "lagao" ||
    w === "add"
  );
}

function isGiveStem(w: string): boolean {
  return (
    w === "दे" ||
    w === "de" ||
    w === "देना" ||
    w === "दें" ||
    w === "दीजिए" ||
    w === "दीजिये" ||
    w === "dijiye" ||
    w === "dejiye"
  );
}

function isIncreaseStem(w: string): boolean {
  return (
    w === "बढ़ा" ||
    w === "बढा" ||
    w === "बढ़ाओ" ||
    w === "बढाओ" ||
    w === "badha" ||
    w === "badhao" ||
    w === "increase"
  );
}

function isDecreaseStem(w: string): boolean {
  return (
    w === "कम" ||
    w === "घटा" ||
    w === "घटाओ" ||
    w === "माइनस" ||
    w === "kam" ||
    w === "ghata" ||
    w === "ghatao" ||
    w === "minus" ||
    w === "reduce" ||
    w === "decrease" ||
    w === "subtract"
  );
}

function isRemoveStem(w: string): boolean {
  return (
    w === "हटा" ||
    w === "हटाओ" ||
    w === "निकाल" ||
    w === "निकालो" ||
    w === "निकाओ" ||
    w === "निकाळ" ||
    w === "hata" ||
    w === "hatao" ||
    w === "nikal" ||
    w === "nikaal" ||
    w === "nikalo" ||
    w === "remove" ||
    w === "delete"
  );
}

function isSetAuxiliary(w: string): boolean {
  return (
    w === "कर" ||
    w === "करो" ||
    w === "kar" ||
    w === "karo" ||
    w === "kardo" ||
    w === "karde" ||
    w === "रखो" ||
    w === "rakho" ||
    w === "रखिए"
  );
}

function isProtectedJoiner(tokens: readonly NormalizedToken[], joinerIndex: number): boolean {
  const prev = tokens[joinerIndex - 1]?.text;
  const next = tokens[joinerIndex + 1]?.text;
  const next2 = tokens[joinerIndex + 2]?.text;
  if (
    (prev === "one" || prev === "two") &&
    (next === "a" ? next2 === "half" || next2 === "quarter" : next === "half" || next === "quarter")
  ) {
    return true;
  }
  if (prev === "hundred" || prev === "thousand") {
    if (next && isNumberToken(next)) return true;
  }
  return false;
}

function isAdjacentCompatibleMetricPair(
  tokens: readonly NormalizedToken[],
  joinerIndex: number,
): boolean {
  const prev = tokens[joinerIndex - 1]?.text;
  const next = tokens[joinerIndex + 1]?.text;
  if (!prev || !next) return false;
  const u1 = parseUnitToken(prev);
  if (!u1 || unitDimension(u1) === "COUNT") return false;
  const u1Dim = unitDimension(u1);
  // Look ahead for "<num> <unit2>" where dimension matches u1Dim
  for (let k = joinerIndex + 1; k < Math.min(tokens.length, joinerIndex + 6); k += 1) {
    const u2 = parseUnitToken(tokens[k].text);
    if (u2 && unitDimension(u2) === u1Dim && u2 !== u1) {
      return true;
    }
  }
  return false;
}

function isDiscourseJoiner(tokens: readonly NormalizedToken[], index: number): number {
  const w = tokens[index]?.text;
  const wNext = tokens[index + 1]?.text;

  // Check two-token connectors ("इसके अलावा", "उसके बाद", "साथ में", "साथ ही")
  if (wNext) {
    for (const [a, b] of TWO_WORD_CLAUSE_JOINERS) {
      if (w === a && wNext === b) {
        return 2;
      }
    }
  }

  if (!w || !SINGLE_CLAUSE_JOINERS.has(w)) return 0;

  if (w === "फिर" || w === "phir" || w === "then" || w === "also") {
    return 1;
  }

  if (isProtectedJoiner(tokens, index)) return 0;

  const prev = tokens[index - 1]?.text;
  const next = tokens[index + 1]?.text;
  const next2 = tokens[index + 2]?.text;

  // "और हाँ ..." -> explicit discourse pivot
  if (next === "हाँ" || next === "हां" || next === "haan" || next === "han") {
    return 1;
  }

  if (isAdjacentCompatibleMetricPair(tokens, index)) {
    return 0;
  }

  if (index === 0) return 0;

  if (
    next &&
    MALFORMED_INCREMENT_STEMS.has(next) &&
    (next2 === undefined ||
      next2 === "," ||
      next2 === ";" ||
      SINGLE_CLAUSE_JOINERS.has(next2) ||
      GARBLED_ADD_AUX.has(next2))
  ) {
    return 0;
  }
  if (next && ADD_PREVERB_STEMS.has(next)) {
    const isDoAsNumeral =
      next === "दो" &&
      Boolean(next2) &&
      next2 !== "," &&
      next2 !== ";" &&
      !SINGLE_CLAUSE_JOINERS.has(next2) &&
      !HARMLESS_FILLERS.has(next2);
    if (!isDoAsNumeral) {
      return 0;
    }
  }
  if ((next === "भी" || next === "bhi") && next2 && ADD_PREVERB_STEMS.has(next2)) {
    return 0;
  }

  // Keep attached in "<qty> aur <prod> <verb>" when prev isn't an aux "do"/"दो"
  const prev2 = tokens[index - 2]?.text;
  const prevIsAuxVerb =
    (prev === "do" || prev === "दो") &&
    Boolean(
      prev2 &&
      (isAddStem(prev2) ||
        isGiveStem(prev2) ||
        isIncreaseStem(prev2) ||
        isDecreaseStem(prev2) ||
        isRemoveStem(prev2) ||
        isSetAuxiliary(prev2)),
    );
  if (prev && !prevIsAuxVerb && (isNumberToken(prev) || REPAIR_MARKER_RE.test(prev))) {
    let hasAnotherQtyOrBoundary = false;
    for (let k = index + 1; k < tokens.length; k += 1) {
      const tk = tokens[k].text;
      if (tk === "," || tk === ";" || SINGLE_CLAUSE_JOINERS.has(tk)) break;
      const beforeTk = tokens[k - 1]?.text;
      const tkIsAuxVerb =
        (tk === "do" || tk === "दो") &&
        Boolean(
          beforeTk &&
          (isAddStem(beforeTk) ||
            isGiveStem(beforeTk) ||
            isIncreaseStem(beforeTk) ||
            isDecreaseStem(beforeTk) ||
            isRemoveStem(beforeTk) ||
            isSetAuxiliary(beforeTk)),
        );
      if (!tkIsAuxVerb && isNumberToken(tk)) {
        hasAnotherQtyOrBoundary = true;
        break;
      }
    }
    if (!hasAnotherQtyOrBoundary) {
      return 0;
    }
  }

  return 1;
}

function stripLeadingFillers(words: readonly string[]): string[] {
  let result = [...words];
  let changed = true;
  while (changed && result.length > 0) {
    changed = false;
    for (const seq of MULTI_WORD_FILLERS) {
      if (result.length >= seq.length && seq.every((tok, idx) => result[idx] === tok)) {
        result = result.slice(seq.length);
        changed = true;
        break;
      }
    }
    if (!changed && HARMLESS_FILLERS.has(result[0])) {
      result.shift();
      changed = true;
    }
  }
  return result;
}

function stripAllBoundaryFillers(words: readonly string[]): string[] {
  const result = stripLeadingFillers(words);
  while (result.length > 0 && HARMLESS_FILLERS.has(result[result.length - 1])) {
    result.pop();
  }
  return result;
}

function isPureSelfCorrectionAbandonedPrefix(tokens: readonly NormalizedToken[]): boolean {
  const words = stripAllBoundaryFillers(tokens.map((t) => t.text));
  if (words.length === 0) return false;
  const last = words[words.length - 1];
  if (last !== "नहीं" && last !== "nahi" && last !== "no") return false;
  const before = words.slice(0, -1);
  if (before.length === 0) return true;
  const spans = findQuantityUnitSpans(before);
  if (spans.length === 1 && spans[0].start === 0 && spans[0].end === before.length) {
    return true;
  }
  return false;
}

function stripEdgeCourtesyPreservingVerb(tokens: readonly NormalizedToken[]): NormalizedToken[] {
  const stripped = stripEdgeCourtesy(tokens);
  if (
    tokens.length >= 2 &&
    stripped.length === tokens.length - 1 &&
    (tokens[tokens.length - 1].text === "दीजिए" ||
      tokens[tokens.length - 1].text === "दीजिये" ||
      tokens[tokens.length - 1].text === "लीजिए" ||
      tokens[tokens.length - 1].text === "लीजिये" ||
      tokens[tokens.length - 1].text === "dijiye")
  ) {
    const stem = tokens[tokens.length - 2].text;
    if (
      isAddStem(stem) ||
      isGiveStem(stem) ||
      isIncreaseStem(stem) ||
      isDecreaseStem(stem) ||
      isRemoveStem(stem) ||
      isSetAuxiliary(stem)
    ) {
      return [...tokens];
    }
  }
  return stripped;
}

function mergeSelfCorrections(rawClauses: NormalizedToken[][]): NormalizedToken[][] {
  const merged: NormalizedToken[][] = [];

  for (let i = 0; i < rawClauses.length; i += 1) {
    const cur = rawClauses[i];
    const next = rawClauses[i + 1];

    if (next && isPureSelfCorrectionAbandonedPrefix(cur)) {
      continue;
    }

    if (next) {
      const nextJoin = stripAllBoundaryFillers(next.map((t) => t.text)).join(" ");
      if (nextJoin === "नहीं चाहिए" || nextJoin === "nahi chahiye" || nextJoin === "nahi chaiye") {
        merged.push([...cur, ...next]);
        i += 1;
        continue;
      }

      const curWords = stripAllBoundaryFillers(cur.map((t) => t.text));
      const nextWords = next.map((t) => t.text);
      if (
        curWords.length >= 2 &&
        (curWords[curWords.length - 1] === "नहीं" || curWords[curWords.length - 1] === "nahi")
      ) {
        const curBeforeNahi = curWords.slice(0, -1);
        const curSpans = findQuantityUnitSpans(curBeforeNahi);
        const nextCleaned = stripAllBoundaryFillers(nextWords);
        const nextSpans = findQuantityUnitSpans(nextCleaned);
        if (curSpans.length === 1 && nextSpans.length === 1) {
          const curNonQty = curBeforeNahi
            .slice(0, curSpans[0].start)
            .concat(curBeforeNahi.slice(curSpans[0].end));
          const nextNonQty = nextCleaned
            .slice(0, nextSpans[0].start)
            .concat(nextCleaned.slice(nextSpans[0].end))
            .filter((w) => !ADD_PREVERB_STEMS.has(w) && !AUXILIARY_SET.has(w));
          if (curNonQty.length > 0 && nextNonQty.length === 0) {
            const spliced: NormalizedToken[] = [
              ...next,
              ...curNonQty.map((w) => ({ text: w, original: w, start: 0, end: 0 })),
            ];
            rawClauses[i + 1] = spliced;
            continue;
          }
        }
      }

      const nextRawWords = next.map((t) => t.text);
      if (
        nextRawWords.length >= 2 &&
        (nextRawWords[0] === "नहीं" || nextRawWords[0] === "nahi" || nextRawWords[0] === "no")
      ) {
        const nextAfterNahi = stripLeadingFillers(nextRawWords.slice(1));
        const nextSpans = findQuantityUnitSpans(nextAfterNahi);
        const nextNonQtyNoVerbs = nextAfterNahi
          .slice(0, nextSpans[0]?.start ?? 0)
          .concat(nextSpans[0] ? nextAfterNahi.slice(nextSpans[0].end) : nextAfterNahi)
          .filter(
            (w) =>
              !ADD_PREVERB_STEMS.has(w) &&
              !AUXILIARY_SET.has(w) &&
              !isDecreaseStem(w) &&
              !isRemoveStem(w),
          );

        const curCleaned = stripAllBoundaryFillers(cur.map((t) => t.text));
        const curSpans = findQuantityUnitSpans(curCleaned);
        if (curSpans.length === 1 && nextSpans.length === 1 && nextNonQtyNoVerbs.length === 0) {
          const curProductTokens = curCleaned
            .slice(0, curSpans[0].start)
            .concat(curCleaned.slice(curSpans[0].end))
            .filter(
              (w) =>
                !ADD_PREVERB_STEMS.has(w) &&
                !AUXILIARY_SET.has(w) &&
                !isDecreaseStem(w) &&
                !isRemoveStem(w) &&
                !CASE_CONNECTORS.has(w),
            );
          if (curProductTokens.length > 0) {
            const combined = [...nextAfterNahi, ...curProductTokens];
            rawClauses[i + 1] = combined.map((w) => ({ text: w, original: w, start: 0, end: 0 }));
            continue;
          }
        }
      }
    }

    merged.push(cur);
  }

  return merged;
}

function splitUnseparatedExactRepeat(clause: NormalizedToken[]): NormalizedToken[][] {
  const words = clause.map((t) => t.text);
  if (words.length >= 6 && words.length % 2 === 0) {
    const half = words.length / 2;
    const first = words.slice(0, half);
    const second = words.slice(half);
    if (first.every((w, idx) => w === second[idx]) && findQuantityUnitSpans(first).length === 1) {
      return [clause.slice(0, half), clause.slice(half)];
    }
  }
  return [clause];
}

export function segmentClauses(tokens: readonly NormalizedToken[]): NormalizedToken[][] {
  const rawClauses: NormalizedToken[][] = [];
  let current: NormalizedToken[] = [];
  let i = 0;

  while (i < tokens.length) {
    const token = tokens[i];
    if (token.text === "," || token.text === ";") {
      if (current.length) {
        rawClauses.push(...splitUnseparatedExactRepeat(current));
        current = [];
      }
      i += 1;
      continue;
    }

    const joinerSkip = isDiscourseJoiner(tokens, i);
    if (joinerSkip > 0) {
      if (current.length) {
        rawClauses.push(...splitUnseparatedExactRepeat(current));
        current = [];
      }
      i += joinerSkip;
      continue;
    }

    current.push(token);
    i += 1;
  }

  if (current.length) {
    rawClauses.push(...splitUnseparatedExactRepeat(current));
  }

  const corrected = mergeSelfCorrections(rawClauses);
  const substantive = corrected.filter(
    (clause) => stripAllBoundaryFillers(stripEdgeCourtesyPreservingVerb(clause).map((t) => t.text)).length > 0,
  );
  return substantive.length > 0 ? substantive : corrected;
}

function extractQualifiers(words: string[]): {
  remaining: string[];
  selector: TargetSelector;
  spokenPriceMinor?: number;
} {
  const remaining: string[] = [];
  const selector: TargetSelector = {};
  let spokenPriceMinor: number | undefined;
  let i = 0;

  while (i < words.length) {
    const w = words[i];
    const next = words[i + 1];

    if (w === "at" && i + 1 < words.length) {
      if (next === "₹" && i + 2 < words.length) {
        const num = matchNumberAt(words, i + 2);
        if (num && num.result.ok) {
          const whole = rationalToIntegerIfWhole(num.result.value);
          if (whole !== undefined) spokenPriceMinor = whole * 100;
          i += 2 + num.consumed;
          continue;
        }
      }
      const num = matchNumberAt(words, i + 1);
      if (num) {
        const afterNum = words[i + 1 + num.consumed];
        if (afterNum && CURRENCY_UNITS.has(afterNum)) {
          if (num.result.ok) {
            const whole = rationalToIntegerIfWhole(num.result.value);
            if (whole !== undefined) spokenPriceMinor = whole * 100;
          } else if (num.result.raw === "0" || num.result.raw === "zero" || num.result.raw === "shunya") {
            spokenPriceMinor = 0;
          }
          i += 1 + num.consumed + 1;
          continue;
        }
      }
    }

    if (w === "the" && i + 2 < words.length) {
      const oneIdx = words.indexOf("one", i + 2);
      if (oneIdx !== -1 && oneIdx === words.length - 1) {
        const subWords = words.slice(i + 1, oneIdx);
        const prefixNum = matchNumberAt(subWords, 0);
        if (prefixNum && prefixNum.consumed === subWords.length && prefixNum.result.ok) {
          const whole = rationalToIntegerIfWhole(prefixNum.result.value);
          if (whole !== undefined) {
            selector.pricePoint = String(whole);
            i = oneIdx + 1;
            continue;
          }
        }
      }
      const num = matchNumberAt(words, i + 1);
      if (num && num.result.ok && words[i + 1 + num.consumed] === "one") {
        const whole = rationalToIntegerIfWhole(num.result.value);
        if (whole !== undefined) {
          selector.pricePoint = String(whole);
          i += 1 + num.consumed + 1;
          continue;
        }
      }
    }

    if (w === "₹" && i + 1 < words.length) {
      const num = matchNumberAt(words, i + 1);
      if (num && num.result.ok) {
        const whole = rationalToIntegerIfWhole(num.result.value);
        if (whole !== undefined) {
          selector.pricePoint = String(whole);
          if (words[i + 1 + num.consumed] && PRICE_POINT_SUFFIXES.has(words[i + 1 + num.consumed])) {
            i += 1 + num.consumed + 1;
          } else {
            i += 1 + num.consumed;
          }
          continue;
        }
      }
    }

    const num = matchNumberAt(words, i);
    if (num && num.result.ok) {
      const afterIdx = i + num.consumed;
      const after = words[afterIdx];
      if (after && PRICE_POINT_SUFFIXES.has(after)) {
        const whole = rationalToIntegerIfWhole(num.result.value);
        if (whole !== undefined) {
          selector.pricePoint = String(whole);
          i = afterIdx + 1;
          if (after === "rs" && words[i] && PRICE_POINT_SUFFIXES.has(words[i])) {
            i += 1;
          }
          continue;
        }
      }
    }

    if (w === "rs" && i + 1 < words.length) {
      const priceNum = matchNumberAt(words, i + 1);
      if (priceNum && priceNum.result.ok) {
        const whole = rationalToIntegerIfWhole(priceNum.result.value);
        if (whole !== undefined) {
          selector.pricePoint = String(whole);
          i += 1 + priceNum.consumed;
          if (words[i] && PRICE_POINT_SUFFIXES.has(words[i])) i += 1;
          continue;
        }
      }
    }

    if (w === "small" || w === "chhota" || w === "छोटा") {
      selector.attributes = { ...selector.attributes, size: "small" };
      remaining.push(w);
      i += 1;
      continue;
    }

    remaining.push(w);
    i += 1;
  }

  return { remaining, selector, spokenPriceMinor };
}

function hasSelector(selector: TargetSelector): boolean {
  return Boolean(
    selector.pricePoint ||
    selector.sku ||
    (selector.attributes && Object.keys(selector.attributes).length > 0),
  );
}

interface QtyUnitSpan {
  start: number;
  end: number;
  quantity: ParsedNumberResult;
  unit?: string;
}

function combineCompatibleMetricSpans(
  rawSpans: QtyUnitSpan[],
  words: readonly string[],
): QtyUnitSpan[] {
  const merged: QtyUnitSpan[] = [];
  for (let i = 0; i < rawSpans.length; i += 1) {
    const cur = rawSpans[i];
    const next = rawSpans[i + 1];
    if (
      next &&
      cur.quantity.ok &&
      next.quantity.ok &&
      cur.unit &&
      next.unit &&
      cur.unit !== next.unit
    ) {
      const infoA = UNIT_FACTOR_TO_BASE[cur.unit];
      const infoB = UNIT_FACTOR_TO_BASE[next.unit];
      const between = words.slice(cur.end, next.start);
      const cleanBetween =
        between.length === 0 ||
        (between.length === 1 && (between[0] === "और" || between[0] === "aur" || between[0] === "and"));
      if (infoA && infoB && infoA.dim === infoB.dim && cleanBetween) {
        const numA = BigInt(cur.quantity.value.numerator) * infoA.factor;
        const denA = BigInt(cur.quantity.value.denominator);
        const numB = BigInt(next.quantity.value.numerator) * infoB.factor;
        const denB = BigInt(next.quantity.value.denominator);
        const sumNum = numA * denB + numB * denA;
        const sumDen = denA * denB;
        const g = gcdBig(sumNum, sumDen);
        merged.push({
          start: cur.start,
          end: next.end,
          quantity: {
            ok: true,
            value: {
              numerator: Number(sumNum / g),
              denominator: Number(sumDen / g),
            },
            raw: `${cur.quantity.raw} ${cur.unit} ${next.quantity.raw} ${next.unit}`,
          },
          unit: infoA.baseUnit,
        });
        i += 1;
        continue;
      }
    }
    merged.push(cur);
  }
  return merged;
}

function findQuantityUnitSpans(words: readonly string[]): QtyUnitSpan[] {
  const spans: QtyUnitSpan[] = [];
  let i = 0;
  while (i < words.length) {
    const num = matchNumberAt(words, i);
    if (num) {
      let end = i + num.consumed;
      let maybeUnit = end < words.length ? parseUnitToken(words[end]) : undefined;
      if (maybeUnit) {
        end += 1;
      } else if (
        end + 2 < words.length &&
        words[end] === "of" &&
        (words[end + 1] === "a" || words[end + 1] === "an")
      ) {
        const u = parseUnitToken(words[end + 2]);
        if (u) {
          maybeUnit = u;
          end += 3;
        }
      } else if (end + 1 < words.length && words[end] === "a") {
        const u = parseUnitToken(words[end + 1]);
        if (u) {
          maybeUnit = u;
          end += 2;
        }
      }
      spans.push({ start: i, end, quantity: num.result, unit: maybeUnit });
      i = end;
      continue;
    }
    i += 1;
  }
  return combineCompatibleMetricSpans(spans, words);
}

function matchVerbChunkAt(words: readonly string[], idx: number): VerbMatch | null {
  const w0 = words[idx];
  if (!w0) return null;

  if (w0 === "ही" || w0 === "hi") {
    if (words[idx + 1] === "रखो" || words[idx + 1] === "rakho" || words[idx + 1] === "रखिए") {
      return { action: "SET", start: idx, end: idx + 2 };
    }
    if (
      (words[idx + 1] === "रहने" || words[idx + 1] === "rehne") &&
      (words[idx + 2] === "दो" || words[idx + 2] === "do" || words[idx + 2] === "दे")
    ) {
      return { action: "SET", start: idx, end: idx + 3 };
    }
  }

  let stemAction: VerbAction | null = null;
  const prevWord = idx > 0 ? words[idx - 1] : undefined;
  const afterAddCue = prevWord === "और" || prevWord === "aur";
  if (
    afterAddCue &&
    MALFORMED_INCREMENT_STEMS.has(w0) &&
    (idx + 1 === words.length || GARBLED_ADD_AUX.has(words[idx + 1] ?? ""))
  ) {
    const end = idx + 1 + (GARBLED_ADD_AUX.has(words[idx + 1] ?? "") ? 1 : 0);
    return { action: "INCREMENT", start: idx, end };
  }
  if (isDecreaseStem(w0)) stemAction = "DECREMENT";
  else if (isRemoveStem(w0)) stemAction = "REMOVE";
  else if (isIncreaseStem(w0)) stemAction = "INCREMENT";
  else if (isAddStem(w0)) stemAction = "ADD";
  else if (isGiveStem(w0)) stemAction = "ADD";
  else if (isSetAuxiliary(w0)) stemAction = "SET";

  if (!stemAction) return null;

  let end = idx + 1;
  if (words[end] === "भी" || words[end] === "bhi") end += 1;
  if (words[end] && AUXILIARY_SET.has(words[end])) end += 1;
  else if (
    stemAction === "ADD" &&
    words[end] &&
    GARBLED_ADD_AUX.has(words[end]) &&
    (afterAddCue || end + 1 === words.length)
  ) {
    end += 1;
  }
  if (words[end] === "भी" || words[end] === "bhi") end += 1;
  if (words[end] && AUXILIARY_SET.has(words[end])) end += 1;

  const isStandaloneVerb =
    w0.endsWith("ओ") ||
    w0.endsWith("ो") ||
    w0.endsWith("इए") ||
    w0.endsWith("िए") ||
    w0.endsWith("o") ||
    w0.endsWith("ए") ||
    w0 === "remove" ||
    w0 === "delete" ||
    w0 === "reduce" ||
    w0 === "decrease" ||
    w0 === "subtract" ||
    w0 === "add" ||
    w0 === "देना" ||
    w0 === "दीजिए" ||
    w0 === "दीजिये" ||
    w0 === "कीजिए" ||
    w0 === "dijiye" ||
    w0 === "dejiye" ||
    w0 === "kardo" ||
    w0 === "karde" ||
    w0 === "rakho";

  if (end === idx + 1 && !isStandaloneVerb && stemAction === "SET") {
    return null;
  }
  if (end === idx + 1 && (w0 === "कम" || w0 === "kam")) {
    return null;
  }

  return { action: stemAction, start: idx, end };
}

function scanTrailingOrInlineVerb(words: string[]): {
  verb: VerbAction | null;
  tokens: string[];
  hadAdditiveBeforeVerb: boolean;
} {
  let bestMatch: VerbMatch | null = null;
  for (let i = 0; i < words.length; i += 1) {
    const m = matchVerbChunkAt(words, i);
    if (m) {
      if (m.end === words.length) {
        bestMatch = m;
        break;
      }
      if (!bestMatch || m.end - m.start >= bestMatch.end - bestMatch.start) {
        bestMatch = m;
      }
    }
  }

  if (!bestMatch) {
    return { verb: null, tokens: [...words], hadAdditiveBeforeVerb: false };
  }

  let start = bestMatch.start;
  let hadAdditive = bestMatch.action === "INCREMENT";

  if (
    start > 0 &&
    (words[start - 1] === "और" || words[start - 1] === "aur") &&
    (bestMatch.action === "ADD" || bestMatch.action === "INCREMENT")
  ) {
    hadAdditive = true;
    start -= 1;
  }

  const remaining = words.slice(0, start).concat(words.slice(bestMatch.end));
  return { verb: bestMatch.action, tokens: remaining, hadAdditiveBeforeVerb: hadAdditive };
}

function extractMathAndContextualModifiers(rawWords: readonly string[]): {
  cleaned: string[];
  contextualRef?: ContextualRefKind;
  hasAdditiveModifier: boolean;
  vagueQuantity: boolean;
  scaleMultiplier?: ScaleRatio;
  percentageDelta?: ScaleRatio;
} {
  const cleaned: string[] = [];
  let contextualRef: ContextualRefKind | undefined;
  let hasAdditiveModifier = false;
  let vagueQuantity = false;
  let scaleMultiplier: ScaleRatio | undefined;
  let percentageDelta: ScaleRatio | undefined;

  for (let i = 0; i < rawWords.length; i += 1) {
    const w = rawWords[i];
    const next = rawWords[i + 1];

    // Check percentage token pair ("25 प्रतिशत", "25 %", "25 percent")
    const numLiteral = parseNumericLiteral(w);
    if (numLiteral?.ok && next && PERCENT_TOKENS.has(next)) {
      const whole = rationalToIntegerIfWhole(numLiteral.value);
      if (whole !== undefined && whole > 0 && whole <= 1000) {
        percentageDelta = { numerator: whole, denominator: 100 };
        i += 1;
        continue;
      }
    }

    if (VAGUE_QTY_WORDS.has(w)) {
      vagueQuantity = true;
      continue;
    }

    if (ORDINAL_FIRST_REFS.has(w) && (next === "वाला" || next === "वाले" || next === "wala" || next === "one")) {
      contextualRef = "ordinal_first";
      i += 1;
      continue;
    }

    if (SAME_LAST_REFS.has(w)) {
      contextualRef = "same_last";
      if (next === "वाला" || next === "वाले" || next === "wala") {
        i += 1;
      }
      continue;
    }

    if (PRONOUN_IT_REFS.has(w)) {
      if (w === "is" && next && !CASE_CONNECTORS.has(next) && !isNumberToken(next) && !ADDITIVE_MODIFIERS.has(next)) {
        cleaned.push(w);
        continue;
      }
      contextualRef = contextualRef ?? "pronoun_it";
      continue;
    }

    if (ADDITIVE_MODIFIERS.has(w)) {
      hasAdditiveModifier = true;
      continue;
    }

    // Multiplicative/fractional target modifiers when NOT paired with a measurement unit
    if ((w === "एक" || w === "one") && (next === "चौथाई" || next === "chauthai" || next === "quarter" || next === "fourth")) {
      const after = rawWords[i + 2];
      if (!after || !parseUnitToken(after)) {
        scaleMultiplier = { numerator: 1, denominator: 4 };
        i += 1;
        continue;
      }
    }
    if ((w === "तीन" || w === "three") && (next === "चौथाई" || next === "chauthai" || next === "quarters")) {
      const after = rawWords[i + 2];
      if (!after || !parseUnitToken(after)) {
        scaleMultiplier = { numerator: 3, denominator: 4 };
        i += 1;
        continue;
      }
    }
    const unitLookahead =
      next === "a" || next === "an"
        ? rawWords[i + 2]
        : next === "of" && (rawWords[i + 2] === "a" || rawWords[i + 2] === "an")
          ? rawWords[i + 3]
          : next;
    if (HALF_WORDS.has(w) && (!unitLookahead || !parseUnitToken(unitLookahead))) {
      scaleMultiplier = { numerator: 1, denominator: 2 };
      continue;
    }
    if (DOUBLE_WORDS.has(w)) {
      scaleMultiplier = { numerator: 2, denominator: 1 };
      continue;
    }
    if (TRIPLE_WORDS.has(w)) {
      scaleMultiplier = { numerator: 3, denominator: 1 };
      continue;
    }
    if (QUADRUPLE_WORDS.has(w) || ((w === "चार" || w === "four") && (next === "गुना" || next === "guna" || next === "times"))) {
      scaleMultiplier = { numerator: 4, denominator: 1 };
      if (next === "गुना" || next === "guna" || next === "times") i += 1;
      continue;
    }

    if (w === "भी" || w === "bhi" || CASE_CONNECTORS.has(w)) {
      continue;
    }

    cleaned.push(w);
  }

  return {
    cleaned,
    contextualRef,
    hasAdditiveModifier,
    vagueQuantity,
    scaleMultiplier,
    percentageDelta,
  };
}

function isCheckoutClause(words: readonly string[]): boolean {
  if (OUT_OF_SCOPE_PHRASES.some((p) => p.test(words.join(" ")))) return false;
  const hasCheckoutNoun = words.some((w) => CHECKOUT_NOUNS.has(w));
  if (!hasCheckoutNoun) return false;
  return words.every((w) => CHECKOUT_ALLOWED_WORDS.has(w) || HARMLESS_FILLERS.has(w));
}

const EXTRA_GRAMMATICAL_TOKENS = new Set([
  "करदो",
  "करदे",
  "करदेना",
  "करदीजिए",
  "करदीजिये",
  "डालदो",
  "डालदे",
  "डालदेना",
  "हटादो",
  "हटादे",
  "हटादेना",
  "निकालदो",
  "निकालदे",
  "निकालदेना",
  "बनादो",
  "बनादे",
  "बनादेना",
  "जोड़दो",
  "घटादो",
  "कमकरदो",
  "आधाकरदो",
  "बढ़ादो",
  "करिए",
  "कीजिए",
  "किजिए",
  "चाहिए",
  "हो",
  "है",
  "हैं",
  "था",
  "थी",
  "नहीं",
  "मत",
  "क्या",
  "कैसे",
  "कितना",
  "कितनी",
  "कितने",
  "भी",
  "ही",
  "तो",
  "रहने",
  "छोड़",
  "छोड",
  "छोड़ो",
  "kardena",
  "daaldo",
  "daldo",
  "hatado",
  "hatade",
  "hatadena",
  "nikaldo",
  "banadena",
  "joddo",
  "ghatado",
  "badhado",
  "rehne",
  "chhod",
  "chahiye",
  "chaiye",
  "nahi",
  "mat",
  "bhi",
  "hi",
  "to",
  "kya",
  "kitna",
  "kitni",
  "kitne",
  "hai",
  "hain",
  "ho",
  "set",
  "change",
  "make",
  "give",
  "put",
  "get",
  "bring",
]);

function isGrammaticalToken(w: string): boolean {
  return (
    HARMLESS_FILLERS.has(w) ||
    SINGLE_CLAUSE_JOINERS.has(w) ||
    PRONOUN_IT_REFS.has(w) ||
    SAME_LAST_REFS.has(w) ||
    ORDINAL_FIRST_REFS.has(w) ||
    CASE_CONNECTORS.has(w) ||
    ADDITIVE_MODIFIERS.has(w) ||
    VAGUE_QTY_WORDS.has(w) ||
    HALF_WORDS.has(w) ||
    DOUBLE_WORDS.has(w) ||
    TRIPLE_WORDS.has(w) ||
    QUADRUPLE_WORDS.has(w) ||
    PRICE_POINT_SUFFIXES.has(w) ||
    AUXILIARY_SET.has(w) ||
    CHECKOUT_ALLOWED_WORDS.has(w) ||
    ADD_PREVERB_STEMS.has(w) ||
    LEADING_ADD_VERBS.has(w) ||
    EXTRA_GRAMMATICAL_TOKENS.has(w) ||
    isAddStem(w) ||
    isGiveStem(w) ||
    isIncreaseStem(w) ||
    isDecreaseStem(w) ||
    isRemoveStem(w) ||
    isSetAuxiliary(w)
  );
}

/**
 * Returns true if the entire phrase consists purely of Hindi/Hinglish/English grammatical words
 * (verbs, auxiliaries, fillers, pronouns, connectors, checkout words, math modifiers) with zero product tokens.
 */
export function isNonProductGrammaticalPhrase(phrase: string): boolean {
  const words = phrase
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return true;
  return words.every((w) => isGrammaticalToken(w));
}

function buildUncertainNumberSpec(
  proposal: UncertainNumberProposal,
  unit?: string,
): UncertainNumberSpec {
  const displayUnit =
    unit === "g"
      ? "ग्राम"
      : unit === "kg"
        ? "किलो"
        : unit === "L"
          ? "लीटर"
          : unit === "mL"
            ? "ml"
            : unit === "cm"
              ? "cm"
              : unit === "m"
                ? "m"
                : "";
  return {
    kind: proposal.kind,
    rawToken: proposal.rawToken,
    candidates: proposal.candidates.map((c) => ({
      label: displayUnit ? `${c.quantity} ${displayUnit}` : c.label,
      quantity: c.quantity,
      ...(unit ? { unit } : {}),
    })),
  };
}

function parseSingleClause(
  clauseIndex: number,
  rawTokens: readonly NormalizedToken[],
  uncertainByMarker: Record<string, UncertainNumberProposal>,
): ParsedClause {
  const words = stripAllBoundaryFillers(
    stripEdgeCourtesyPreservingVerb(rawTokens).map((t) => t.text),
  );
  const joined = words.join(" ");

  if (!words.length) {
    return { kind: "REJECT", clauseIndex, raw: joined, intent: "NO_ACTION", reasonCode: "NO_ACTION" };
  }

  if (
    GREETING_PATTERNS.some((p) => p.test(joined)) &&
    !words.some((w) => isNumberToken(w) || Boolean(parseUnitToken(w)) || REPAIR_MARKER_RE.test(w))
  ) {
    return { kind: "REJECT", clauseIndex, raw: joined, intent: "NO_ACTION", reasonCode: "NO_ACTION" };
  }

  if (OUT_OF_SCOPE_PHRASES.some((pattern) => pattern.test(joined))) {
    return { kind: "REJECT", clauseIndex, raw: joined, intent: "UNSUPPORTED", reasonCode: "UNSUPPORTED_CLAUSE" };
  }

  // Reject genuine clock times ("at 7:30", "7:30 pm", "7:30 बजे") without inventing quantities or unknown products
  if (words.some((w) => /^\d{1,2}:\d{2}$/.test(w))) {
    return { kind: "REJECT", clauseIndex, raw: joined, intent: "NO_ACTION", reasonCode: "UNSUPPORTED_CLAUSE" };
  }

  // Standalone UNDO
  if (
    joined === "undo" ||
    joined === "undo that" ||
    joined === "undo last" ||
    joined === "undo last action" ||
    joined === "undo the last action" ||
    joined === "undo previous" ||
    joined === "undo previous action" ||
    joined === "revert last" ||
    joined === "pichla hatao" ||
    joined === "पिछला हटाओ" ||
    joined === "पिछला काम वापस कर दो" ||
    joined === "पिछला काम वापस करो" ||
    joined === "पिछला वापस कर दो" ||
    joined === "पिछला वापस करो" ||
    joined === "जो अभी किया उसे वापस करो" ||
    joined === "जो अभी किया वह वापस करो" ||
    joined === "जो अभी किया वापस करो" ||
    joined === "last action undo करो" ||
    joined === "last action undo कर दो" ||
    joined === "last action undo" ||
    joined === "last undo" ||
    joined === "pichla undo" ||
    joined === "पिछला undo" ||
    joined === "pichhla wapas karo" ||
    joined === "पिछला वापस करदो" ||
    joined === "last hatao" ||
    joined === "pichhla hatao" ||
    joined === "नहीं पहले वाला रहने दो" ||
    joined === "पहले वाला रहने दो" ||
    joined === "पहला वाला रहने दो" ||
    joined === "pehla wala rehne do"
  ) {
    return { kind: "UNDO", clauseIndex, raw: joined };
  }

  // Strictly read-only current-cart billing queries (never business analytics or account balances)
  const analyticsOrAccountBlock =
    /\b(sales|revenue|profit|margin|summary|overview|inventory|stock|report|customers?|balance|outstanding|ledger|udhar|udhaar|bakaya|today|month|week)\b|\b(उधार|बकाया|ग्राहक|स्टॉक|बिक्री|मुनाफा)\b/.test(
      joined,
    );
  if (!analyticsOrAccountBlock) {
    const cleanQ = joined.replace(/[?!।.]+$/g, "").trim();
    const isTotalQuery =
      /^(what is (the )?(current |my )?(bill )?total|how much is (the |my )?(bill|total)|current total|bill total|total please|kitne paise hue|kitna paisa hua|bill kitna hua|total kitna hua|total kitna hai|कितने पैसे हुए|कुल बिल कितना है|कुल बिल कितना हुआ|बिल कितना हुआ|बिल कितना है|टोटल कितना है|टोटल कितना हुआ|कुल कितना हुआ|कितना हुआ)$/.test(
        cleanQ,
      );
    if (isTotalQuery) {
      return { kind: "QUERY_CART", clauseIndex, raw: joined, queryType: "total" };
    }

    const isCountQuery =
      /^(how many (different )?items (are )?(in )?(the |this )?(cart|bill)|number of items in (the |this )?(cart|bill)|bill me kitne item hai|cart me kitne item hai|बिल में कितने आइटम( हैं| है)?|कार्ट में कितने आइटम( हैं| है)?|कितने आइटम हैं)$/.test(
        cleanQ,
      );
    if (isCountQuery) {
      return { kind: "QUERY_CART", clauseIndex, raw: joined, queryType: "item_count" };
    }

    const isItemQtyQuery =
      /^(how (many|much) .+ in (the |this |my )?(cart|bill))$/.test(cleanQ) ||
      /^(बिल|कार्ट|bill|cart)\s+(में|me|mein)\s+(कितने|कितनी|कितना|kitne|kitni|kitna)\s+.+(\s+(हैं|है|hai|hain))?$/.test(
        cleanQ,
      ) ||
      /^(बिल|कार्ट|bill|cart)\s+(में|me|mein)\s+.+\s+(कितने|कितनी|कितना|kitne|kitni|kitna)(\s+(हैं|है|hai|hain))?$/.test(
        cleanQ,
      ) ||
      /^.+\s+(कितने|कितनी|कितना|kitne|kitni|kitna)\s+(हैं|है|hai|hain)(\s+(बिल|कार्ट|bill|cart)\s+(में|me|mein))?$/.test(
        cleanQ,
      );
    if (isItemQtyQuery) {
      const stripQWords = new Set([
        "how", "many", "much", "is", "are", "there", "in", "the", "this", "my", "cart", "bill",
        "बिल", "कार्ट", "में", "कितने", "कितनी", "कितना", "हैं", "है", "me", "mein", "kitne", "kitni", "kitna", "hai", "hain",
      ]);
      const qTokens = cleanQ.split(/\s+/).filter((t) => t && !stripQWords.has(t));
      const { remaining, selector } = extractQualifiers(qTokens);
      const phrase = remaining.join(" ").trim();
      if (phrase) {
        return {
          kind: "QUERY_CART",
          clauseIndex,
          raw: joined,
          queryType: "item_quantity",
          phrase,
          selector: hasSelector(selector) ? selector : undefined,
        };
      }
    }
  }

  // Strictly scoped PRINT_INVOICE (must evaluate BEFORE PREPARE_CHECKOUT)
  const cleanAction = joined.replace(/[?!।.]+$/g, "").trim();
  if (
    /^(print(?:\s+(?:the|this|my))?(?:\s+(?:last|previous))?\s+(?:bill|receipt|invoice)|(?:(?:last|previous)\s+)?(?:bill|receipt|invoice)\s+print(?:\s+(?:kar do|karo|kardo|कर दो|करो))?|(?:(?:पिछला|पिछली)\s+)?(?:बिल|रसीद|इनवॉइस)\s*प्रिंट(?:\s*(?:कर दो|करो|करदे|कर दे|कीजिए|करें))?)$/.test(
      cleanAction,
    )
  ) {
    const isLast = /\b(last|previous)\b|पिछला|पिछली|pichla|pichli/.test(cleanAction);
    return {
      kind: "PRINT_INVOICE",
      clauseIndex,
      raw: joined,
      target: isLast ? "last" : "current",
    };
  }

  // Strictly scoped START_NEW_BILL (must evaluate BEFORE PREPARE_CHECKOUT)
  if (
    /^(start( a)? new bill|new bill|next bill|next customer|start next bill|naya bill( shuru karo| banao)?|agla (bill|grahak)|नया बिल( शुरू करो| शुरू कर दो| बनाओ| बना दो)?|अगला बिल( शुरू करो| बनाओ| बना दो)?|अगला ग्राहक)$/.test(
      cleanAction,
    )
  ) {
    return {
      kind: "START_NEW_BILL",
      clauseIndex,
      raw: joined,
    };
  }

  // Strictly scoped DISCARD_PENDING — NEVER triggers on product/quantity removal commands
  if (
    joined === "discard pending" ||
    joined === "discard" ||
    joined === "cancel pending" ||
    joined === "clear pending" ||
    joined === "pending हटाओ" ||
    joined === "pending छोड़ो" ||
    joined === "chhodo" ||
    joined === "छोड़ो" ||
    joined === "छोडो" ||
    joined === "chhod do" ||
    joined === "छोड़ दो" ||
    joined === "छोड दो" ||
    joined === "rehne do" ||
    joined === "रहने दो"
  ) {
    return { kind: "DISCARD_PENDING", clauseIndex, raw: joined };
  }

  // Explicit confirmation of an open fuzzy/target clarification (only resolves single open TARGET pending)
  if (
    joined === "कर दो" ||
    joined === "कर दे" ||
    joined === "कर देना" ||
    joined === "हाँ कर दो" ||
    joined === "हां कर दो" ||
    joined === "हाँ कर दे" ||
    joined === "confirm" ||
    joined === "yes confirm"
  ) {
    return {
      kind: "RESOLVE_VARIANT",
      clauseIndex,
      raw: joined,
      selector: {},
      contextualRef: "confirm_pending",
    };
  }

  // Removal via unwanted phrasing: "समोसे नहीं चाहिए", "समोसे रहने दो, नहीं चाहिए"
  const nahiChahiyeIdx = words.findIndex(
    (w, i) =>
      (w === "नहीं" || w === "nahi") &&
      (words[i + 1] === "चाहिए" || words[i + 1] === "chahiye" || words[i + 1] === "chaiye"),
  );
  if (nahiChahiyeIdx > 0) {
    let targetWords = words.slice(0, nahiChahiyeIdx);
    if (
      targetWords.length >= 2 &&
      (targetWords[targetWords.length - 2] === "रहने" || targetWords[targetWords.length - 2] === "rehne") &&
      (targetWords[targetWords.length - 1] === "दो" || targetWords[targetWords.length - 1] === "do")
    ) {
      targetWords = targetWords.slice(0, -2);
    }
    const afterWords = words.slice(nahiChahiyeIdx + 2);
    const allTarget = targetWords.concat(afterWords).filter((w) => w !== "मुझे" && w !== "mujhe");
    const { remaining, selector } = extractQualifiers(allTarget);
    const { cleaned, contextualRef } = extractMathAndContextualModifiers(remaining);
    const phrase = cleaned.join(" ").trim();
    if (!phrase && !contextualRef) {
      return { kind: "REJECT", clauseIndex, raw: joined, intent: "REMOVE_ITEM", reasonCode: "AMBIGUOUS_TARGET" };
    }
    return {
      kind: "REMOVE_ITEM",
      clauseIndex,
      raw: joined,
      phrase,
      selector: hasSelector(selector) ? selector : undefined,
      contextualRef,
    };
  }

  if (
    (words[0] === "do" && words[1] === "not") ||
    words[0] === "dont" ||
    words[0] === "don't" ||
    words.includes("mat") ||
    words.includes("मत")
  ) {
    return { kind: "REJECT", clauseIndex, raw: joined, intent: "NO_ACTION", reasonCode: "UNSUPPORTED_CLAUSE" };
  }

  if (isCheckoutClause(words)) {
    return { kind: "PREPARE_CHECKOUT", clauseIndex, raw: joined };
  }

  let workingWords = [...words];
  if (workingWords[0] === "नहीं" || workingWords[0] === "nahi" || workingWords[0] === "no") {
    const afterNahi = stripLeadingFillers(workingWords.slice(1));
    if (afterNahi.length === 0) {
      return { kind: "REJECT", clauseIndex, raw: joined, intent: "NO_ACTION", reasonCode: "UNSUPPORTED_CLAUSE" };
    }
    const probVerb = scanTrailingOrInlineVerb(afterNahi).verb;
    const hasNumOrPrice = afterNahi.some(
      (w) => isNumberToken(w) || PRICE_POINT_SUFFIXES.has(w) || REPAIR_MARKER_RE.test(w),
    );
    if (workingWords[0] !== "no" && (probVerb !== null || hasNumOrPrice)) {
      workingWords = afterNahi;
    } else if (workingWords[0] === "no" && probVerb === "SET") {
      workingWords = afterNahi;
    } else {
      return { kind: "REJECT", clauseIndex, raw: joined, intent: "NO_ACTION", reasonCode: "UNSUPPORTED_CLAUSE" };
    }
  }

  if (
    (workingWords[0] === "set" || workingWords[0] === "change" || workingWords[0] === "make") &&
    workingWords.includes("to")
  ) {
    const toIndex = workingWords.indexOf("to");
    const targetWords = workingWords.slice(1, toIndex);
    const qtyWords = workingWords.slice(toIndex + 1);
    const { remaining, selector } = extractQualifiers(targetWords);
    const { cleaned, contextualRef } = extractMathAndContextualModifiers(remaining);
    const spans = findQuantityUnitSpans(qtyWords);
    if (spans.length === 1) {
      return {
        kind: "SET_QUANTITY",
        clauseIndex,
        raw: joined,
        phrase: cleaned.join(" ").trim(),
        quantity: spans[0].quantity,
        unit: spans[0].unit,
        selector: hasSelector(selector) ? selector : undefined,
        contextualRef,
      };
    }
    return { kind: "REJECT", clauseIndex, raw: joined, intent: "SET_QUANTITY", reasonCode: "INVALID_QUANTITY" };
  }

  // Extract repair marker (e.g. from "8:30 सौ ग्राम काजू कतली" or "साथ समोसे और डाल दो")
  let detectedRepair: { proposal: UncertainNumberProposal; unitAfter?: string } | undefined;
  const wordsWithoutMarker: string[] = [];
  for (let i = 0; i < workingWords.length; i += 1) {
    const w = workingWords[i];
    if (REPAIR_MARKER_RE.test(w) && uncertainByMarker[w]) {
      const nextWord = workingWords[i + 1];
      const maybeUnit = nextWord ? parseUnitToken(nextWord) : undefined;
      detectedRepair = {
        proposal: uncertainByMarker[w],
        unitAfter: maybeUnit,
      };
      if (maybeUnit) {
        i += 1; // keep unit cleanly on repair spec without polluting product phrase
      }
      continue;
    }
    wordsWithoutMarker.push(w);
  }
  workingWords = wordsWithoutMarker;

  let detectedVerb: VerbAction | null = null;
  let bodyWords = [...workingWords];
  let hadAdditiveVerb = false;

  const head = workingWords[0];
  if (head === "remove" || head === "delete") {
    detectedVerb = "REMOVE";
    bodyWords = workingWords.slice(1);
  } else if (head === "reduce" || head === "decrease" || head === "subtract" || head === "minus") {
    detectedVerb = "DECREMENT";
    bodyWords = workingWords.slice(1);
  } else if ((head === "give" || head === "get" || head === "bring") && workingWords[1] === "me") {
    detectedVerb = "ADD";
    bodyWords = workingWords.slice(2);
  } else if (head === "i" && (workingWords[1] === "want" || workingWords[1] === "need")) {
    detectedVerb = "ADD";
    bodyWords = workingWords.slice(2);
  } else if (head && LEADING_ADD_VERBS.has(head)) {
    detectedVerb = "ADD";
    bodyWords = workingWords.slice(1);
  } else {
    const tailScan = scanTrailingOrInlineVerb(workingWords);
    detectedVerb = tailScan.verb;
    bodyWords = tailScan.tokens;
    hadAdditiveVerb = tailScan.hadAdditiveBeforeVerb;
  }

  const { remaining, selector, spokenPriceMinor } = extractQualifiers(bodyWords);

  const inClauseNahiIdx = remaining.findIndex((w) => w === "नहीं" || w === "nahi");
  if (inClauseNahiIdx > 0 && detectedVerb === "SET") {
    const beforeNahi = remaining.slice(0, inClauseNahiIdx);
    const afterNahi = remaining.slice(inClauseNahiIdx + 1);
    const beforeSpans = findQuantityUnitSpans(beforeNahi);
    const afterSpans = findQuantityUnitSpans(afterNahi);
    if (beforeSpans.length >= 1 && afterSpans.length >= 1) {
      const oldSpan = beforeSpans[beforeSpans.length - 1];
      const newSpan = afterSpans[0];
      const phraseTokens = beforeNahi.slice(0, oldSpan.start).concat(beforeNahi.slice(oldSpan.end));
      const { cleaned, contextualRef } = extractMathAndContextualModifiers(phraseTokens);
      const cleanPhrase = cleaned.join(" ").trim();
      return {
        kind: "SET_QUANTITY",
        clauseIndex,
        raw: joined,
        phrase: cleanPhrase,
        ...(cleanPhrase ? { oldQuantity: oldSpan.quantity, oldUnit: oldSpan.unit } : {}),
        quantity: newSpan.quantity,
        unit: newSpan.unit,
        selector: hasSelector(selector) ? selector : undefined,
        contextualRef,
      };
    }
  }

  const {
    cleaned,
    contextualRef,
    hasAdditiveModifier,
    vagueQuantity,
    scaleMultiplier,
    percentageDelta,
  } = extractMathAndContextualModifiers(remaining);

  const isAdditive = hadAdditiveVerb || hasAdditiveModifier || detectedVerb === "INCREMENT";

  const spans = findQuantityUnitSpans(cleaned);
  if (spans.length === 0 && cleaned.length === 0 && hasSelector(selector) && !detectedRepair) {
    return {
      kind: "RESOLVE_VARIANT",
      clauseIndex,
      raw: joined,
      selector,
      contextualRef,
    };
  }

  if (spans.length > 1) {
    return { kind: "REJECT", clauseIndex, raw: joined, intent: "ADD_ITEM", reasonCode: "UNSUPPORTED_CLAUSE" };
  }

  let quantity: ParsedNumberResult | undefined;
  let unit: string | undefined = detectedRepair?.unitAfter;
  let phraseWords: string[] = [...cleaned];

  if (spans.length === 1) {
    const span = spans[0];
    quantity = span.quantity;
    unit = span.unit ?? unit;
    let phraseStart = span.start;
    if (phraseStart > 0 && isFractionalModifierStem(cleaned[phraseStart - 1])) {
      const danglingMod = cleaned[phraseStart - 1];
      phraseStart -= 1;
      quantity = {
        ok: false,
        reasonCode: "UNSUPPORTED_NUMBER",
        raw: `${danglingMod} ${span.quantity.raw}`,
      };
    }
    phraseWords = cleaned.slice(0, phraseStart).concat(cleaned.slice(span.end));
    if (!unit && phraseWords.length >= 2) {
      const trailingUnit = parseUnitToken(phraseWords[phraseWords.length - 1]);
      if (trailingUnit) {
        unit = trailingUnit;
        phraseWords = phraseWords.slice(0, -1);
      }
    }
  }

  // Strip unit token if attached as trailing leftover without numeric span
  if (!unit && phraseWords.length >= 2) {
    const trailingUnit = parseUnitToken(phraseWords[phraseWords.length - 1]);
    if (trailingUnit) {
      unit = trailingUnit;
      phraseWords = phraseWords.slice(0, -1);
    }
  }

  const phrase = phraseWords.join(" ").trim();
  const uncertainNumber = detectedRepair
    ? buildUncertainNumberSpec(detectedRepair.proposal, unit)
    : undefined;

  // Math scaling transformations on SET ("आधा कर दो", "दुगनी कर दो", "एक चौथाई कर दो")
  if (detectedVerb === "SET" && scaleMultiplier) {
    return {
      kind: "SET_QUANTITY",
      clauseIndex,
      raw: joined,
      phrase,
      selector: hasSelector(selector) ? selector : undefined,
      contextualRef,
      halfOfCurrent: scaleMultiplier.numerator === 1 && scaleMultiplier.denominator === 2,
      scaleMultiplier,
    };
  }

  // Percentage increment/decrement ("इसमें 25 प्रतिशत और डाल दो", "25% कम कर दो")
  if (percentageDelta) {
    if (detectedVerb === "DECREMENT" || detectedVerb === "REMOVE") {
      return {
        kind: "DECREMENT_QUANTITY",
        clauseIndex,
        raw: joined,
        phrase,
        selector: hasSelector(selector) ? selector : undefined,
        contextualRef,
        percentageDelta,
      };
    }
    return {
      kind: "INCREMENT_QUANTITY",
      clauseIndex,
      raw: joined,
      phrase,
      selector: hasSelector(selector) ? selector : undefined,
      contextualRef,
      percentageDelta,
    };
  }

  // Fractional decrement ("इसमें से आधा निकाल दो")
  if ((detectedVerb === "DECREMENT" || detectedVerb === "REMOVE") && scaleMultiplier && !quantity) {
    return {
      kind: "DECREMENT_QUANTITY",
      clauseIndex,
      raw: joined,
      phrase,
      selector: hasSelector(selector) ? selector : undefined,
      contextualRef,
      fractionOfCurrent: scaleMultiplier,
    };
  }

  // Subtract / Reduce vs Full Line Removal
  if (detectedVerb === "DECREMENT" || detectedVerb === "REMOVE") {
    if (detectedVerb === "REMOVE" && !quantity && !vagueQuantity && !uncertainNumber) {
      if (!phrase && !contextualRef) {
        return { kind: "REJECT", clauseIndex, raw: joined, intent: "REMOVE_ITEM", reasonCode: "AMBIGUOUS_TARGET" };
      }
      return {
        kind: "REMOVE_ITEM",
        clauseIndex,
        raw: joined,
        phrase,
        selector: hasSelector(selector) ? selector : undefined,
        contextualRef,
      };
    }

    if (!phrase && !contextualRef && !vagueQuantity && !quantity && !uncertainNumber) {
      return { kind: "REJECT", clauseIndex, raw: joined, intent: "DECREMENT_QUANTITY", reasonCode: "AMBIGUOUS_TARGET" };
    }
    return {
      kind: "DECREMENT_QUANTITY",
      clauseIndex,
      raw: joined,
      phrase,
      quantity,
      unit,
      selector: hasSelector(selector) ? selector : undefined,
      contextualRef,
      vagueQuantity: vagueQuantity || (!quantity && !uncertainNumber),
      uncertainNumber,
    };
  }

  // INCREMENT_QUANTITY
  if (isAdditive && (quantity || uncertainNumber || detectedVerb === "INCREMENT" || detectedVerb === "ADD" || detectedVerb === "SET")) {
    return {
      kind: "INCREMENT_QUANTITY",
      clauseIndex,
      raw: joined,
      phrase,
      quantity,
      unit,
      selector: hasSelector(selector) ? selector : undefined,
      contextualRef,
      uncertainNumber,
    };
  }

  // SET_QUANTITY
  if (detectedVerb === "SET") {
    if (!quantity && !uncertainNumber) {
      return { kind: "REJECT", clauseIndex, raw: joined, intent: "SET_QUANTITY", reasonCode: "INVALID_QUANTITY" };
    }
    return {
      kind: "SET_QUANTITY",
      clauseIndex,
      raw: joined,
      phrase,
      quantity,
      unit,
      selector: hasSelector(selector) ? selector : undefined,
      contextualRef,
      uncertainNumber,
    };
  }

  if (!phrase && !quantity && contextualRef === "same_last") {
    return {
      kind: "ADD_ITEM",
      clauseIndex,
      raw: joined,
      phrase: "",
      selector: hasSelector(selector) ? selector : undefined,
      contextualRef,
    };
  }

  // Standalone numeric + unit answer ("साढ़े आठ सौ ग्राम", "850 ग्राम") -> PROVIDE_QUANTITY
  if (!phrase && !contextualRef && quantity && unit) {
    return {
      kind: "PROVIDE_QUANTITY",
      clauseIndex,
      raw: joined,
      quantity,
      unit,
    };
  }

  // Bare whole number without product or unit ("fifty", "पचास", "50", "850") -> variant/qty resolution
  if (!phrase && !unit && !contextualRef && quantity && quantity.ok) {
    const whole = rationalToIntegerIfWhole(quantity.value);
    if (whole !== undefined) {
      return {
        kind: "RESOLVE_VARIANT",
        clauseIndex,
        raw: joined,
        selector: { pricePoint: String(whole) },
      };
    }
  }

  if (
    joined === "कर दो" ||
    joined === "कर दे" ||
    joined === "कर देना" ||
    joined === "हाँ कर दो" ||
    joined === "हां कर दो" ||
    joined === "हाँ कर दे" ||
    joined === "confirm" ||
    joined === "yes confirm"
  ) {
    return {
      kind: "RESOLVE_VARIANT",
      clauseIndex,
      raw: joined,
      selector: {},
      contextualRef: "confirm_pending",
    };
  }

  if (!phrase || isNonProductGrammaticalPhrase(phrase)) {
    return { kind: "REJECT", clauseIndex, raw: joined, intent: "NO_ACTION", reasonCode: "NO_ACTION" };
  }

  return {
    kind: "ADD_ITEM",
    clauseIndex,
    raw: joined,
    phrase,
    hasOrderCue: detectedVerb === "ADD" || spans[0]?.start === 0 || Boolean(quantity && unit),
    quantity,
    unit,
    selector: hasSelector(selector) ? selector : undefined,
    spokenPriceMinor,
    contextualRef,
    uncertainNumber,
  };
}

function buildResolvedNormalizedText(tokens: readonly NormalizedToken[]): string {
  const words = tokens.map((t) => t.text);
  const out: string[] = [];
  let i = 0;
  while (i < words.length) {
    const prev = i > 0 ? words[i - 1] : undefined;
    const isAuxDo =
      words[i] === "दो" &&
      Boolean(
        prev &&
        (isAddStem(prev) ||
          isGiveStem(prev) ||
          isIncreaseStem(prev) ||
          isDecreaseStem(prev) ||
          isRemoveStem(prev) ||
          isSetAuxiliary(prev)),
      );
    if (isAuxDo) {
      out.push(words[i]);
      i += 1;
      continue;
    }
    const num = matchNumberAt(words, i);
    if (num && num.result.ok && num.consumed > 0) {
      const { numerator, denominator } = num.result.value;
      const firstTok = words[i];
      const asciiFirst = firstTok.replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 0x0966));
      const isModifierOrMixed =
        !/^\d+(?:\.\d+)?$/.test(asciiFirst) ||
        num.consumed > 1;
      if (isModifierOrMixed && (numerator % denominator === 0 || denominator === 2 || denominator === 4)) {
        const val = numerator / denominator;
        out.push(Number.isInteger(val) ? String(val) : String(Number(val.toFixed(2))));
        i += num.consumed;
        continue;
      }
    }
    out.push(words[i]);
    i += 1;
  }
  return out.join(" ");
}

function areVerbatimSameAddClauses(a: ParsedClause, b: ParsedClause): boolean {
  if (a.kind !== "ADD_ITEM" || b.kind !== "ADD_ITEM") return false;
  if (!a.quantity?.ok || !b.quantity?.ok) return false;
  if (a.uncertainNumber || b.uncertainNumber) return false;
  if (a.spokenPriceMinor !== undefined || b.spokenPriceMinor !== undefined) return false;
  if (a.phrase !== b.phrase || a.unit !== b.unit) return false;
  if (
    a.quantity.value.numerator !== b.quantity.value.numerator ||
    a.quantity.value.denominator !== b.quantity.value.denominator
  ) {
    return false;
  }
  return JSON.stringify(a.selector ?? {}) === JSON.stringify(b.selector ?? {});
}

function collapseConsecutiveDuplicateAddClauses(clauses: ParsedClause[]): ParsedClause[] {
  const collapsed: ParsedClause[] = [];
  let i = 0;
  while (i < clauses.length) {
    const first = clauses[i];
    let count = 1;
    while (i + count < clauses.length && areVerbatimSameAddClauses(first, clauses[i + count])) {
      count += 1;
    }
    if (count > 1 && first.kind === "ADD_ITEM" && first.quantity?.ok) {
      const singleVal = first.quantity.value.numerator / first.quantity.value.denominator;
      const totalVal = singleVal * count;
      collapsed.push({
        ...first,
        clauseIndex: collapsed.length,
        uncertainNumber: {
          kind: "repetition",
          rawToken: first.raw,
          candidates: [
            { label: String(singleVal), quantity: singleVal, ...(first.unit ? { unit: first.unit } : {}) },
            { label: String(totalVal), quantity: totalVal, ...(first.unit ? { unit: first.unit } : {}) },
          ],
        },
      });
    } else {
      for (let k = 0; k < count; k += 1) {
        collapsed.push({ ...clauses[i + k], clauseIndex: collapsed.length });
      }
    }
    i += count;
  }
  return collapsed;
}

export function parseTranscript(text: string): {
  normalizedText: string;
  clauses: ParsedClause[];
  tooManyClauses: boolean;
} {
  if (text.length > MAX_COMMAND_CHARS || text.trim().length === 0) {
    return {
      normalizedText: "",
      clauses: [{ kind: "REJECT", clauseIndex: 0, raw: text, intent: "NO_ACTION", reasonCode: "INVALID_REQUEST" }],
      tooManyClauses: false,
    };
  }

  const normalized = normalizeCommand(text);
  const repaired = repairSpeechTranscript(
    text,
    normalized.tokens.map((t) => t.text),
  );
  const repairedTokens: NormalizedToken[] = repaired.repairedTokens.map((tok, idx) => ({
    text: tok,
    original: tok,
    start: idx,
    end: idx + 1,
  }));
  const resolvedNormalized = buildResolvedNormalizedText(repairedTokens);
  const rawClauses = segmentClauses(repairedTokens);

  if (rawClauses.length === 0) {
    return {
      normalizedText: resolvedNormalized || normalized.normalized,
      clauses: [{ kind: "REJECT", clauseIndex: 0, raw: text, intent: "NO_ACTION", reasonCode: "NO_ACTION" }],
      tooManyClauses: false,
    };
  }

  if (rawClauses.length > MAX_COMMAND_CLAUSES) {
    return {
      normalizedText: resolvedNormalized || normalized.normalized,
      clauses: [],
      tooManyClauses: true,
    };
  }

  const parsedClauses = rawClauses.map((clause, index) =>
    parseSingleClause(index, clause, repaired.uncertainByMarker),
  );

  // Reject multi-clause bare catalogue prompt echoes with zero verbs, quantities, units, or selectors
  if (
    parsedClauses.length >= 2 &&
    parsedClauses.every(
      (c) =>
        c.kind === "ADD_ITEM" &&
        !c.hasOrderCue &&
        !c.quantity &&
        !c.unit &&
        !c.selector &&
        !c.uncertainNumber,
    )
  ) {
    return {
      normalizedText: resolvedNormalized || normalized.normalized,
      clauses: [{ kind: "REJECT", clauseIndex: 0, raw: text, intent: "NO_ACTION", reasonCode: "NO_ACTION" }],
      tooManyClauses: false,
    };
  }

  return {
    normalizedText: resolvedNormalized || normalized.normalized,
    clauses: collapseConsecutiveDuplicateAddClauses(parsedClauses),
    tooManyClauses: false,
  };
}
