import type { CatalogueEntry } from "../application/repositories";
import { matchCatalogue } from "./catalogue-matcher";
import { normalizeBoundedTotalQuery, stripBoundedLeadingArticle } from "./conversational-vocab";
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
import { normalizeCatalogueKey, normalizeCommand, stripEdgeCourtesy, type NormalizedToken } from "./normalizer";
import { isNumberToken, matchNumberAt, parseNumericLiteral, rationalToIntegerIfWhole } from "./numbers";
import type { SemanticInterpretationContext } from "./semantic-provider";
import {
  isFractionalModifierStem,
  repairSpeechTranscript,
  type UncertainNumberProposal,
} from "./transcript-repair";
import { parseUnitToken, unitDimension } from "./units";

const SINGLE_CLAUSE_JOINERS = new Set(["and", "एंड", "ऐंड", "aur", "और", "फिर", "phir", "then", "also"]);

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
  "प्लीज",
  "प्लीज़",
  "ओके",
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
  "एड",
  "ऐड",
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
  "include",
  "एड",
  "ऐड",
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
  "रुपया",
  "रुपये",
  "रुपए",
  "रूपये",
  "रूपए",
  "वाला",
  "वाले",
  "वाली",
  "का",
  "के",
  "की",
]);

const CURRENCY_UNITS = new Set([
  "rs",
  "rupee",
  "rupees",
  "rupaye",
  "inr",
  "₹",
  "रुपया",
  "रुपये",
  "रुपए",
  "रूपये",
  "रूपए",
]);

// Connectives that may trail a spoken price qualifier ("14 रुपए की", "दस रुपये वाले", "20 ke", "14 rupees each").
const PRICE_QUALIFIER_CONNECTIVES = new Set([
  "wala",
  "wale",
  "wali",
  "walaa",
  "ka",
  "ke",
  "ki",
  "each",
  "per",
  "वाला",
  "वाले",
  "वाली",
  "का",
  "के",
  "की",
  "one",
]);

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
  "another",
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

const HALF_WORDS = new Set(["आधा", "आधी", "आधे", "आथा", "आदा", "आथी", "आदी", "aadha", "adha", "aadhi", "half", "हाफ", "हाफ़"]);
const DOUBLE_WORDS = new Set(["दुगना", "दुगनी", "दुगने", "दोगुना", "दोगुनी", "दोगुने", "दुगुना", "dugna", "dugni", "doguna", "double", "twice", "2x", "डबल", "ट्वाइस"]);
const TRIPLE_WORDS = new Set(["तिगुना", "तिगुनी", "तिगुने", "tiguna", "tiguni", "triple", "thrice", "3x", "ट्रिपल", "थ्राइस"]);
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
  "ऑफ",
  "ऑफ़",
  "by",
  "बाय",
  "बाई",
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
  "show",
  "get",
  "ready",
  "give",
  "can",
  "i",
  "me",
  "have",
  "need",
  "an",
  "these",
  "items",
  "proceed",
  "to",
  "let",
  "s",
  "check",
  "out",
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
    w === "add" ||
    w === "एड" ||
    w === "ऐड"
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
    w === "increase" ||
    w === "इन्क्रीज" ||
    w === "इंक्रीज" ||
    w === "इंक्रीज़" ||
    w === "इन्क्रीज़"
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
    w === "subtract" ||
    w === "डिक्रीज" ||
    w === "डिक्रीज़" ||
    w === "डिक्रीस" ||
    w === "रिड्यूस" ||
    w === "सबट्रैक्ट"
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
    w === "delete" ||
    w === "रिमूव" ||
    w === "रीमूव" ||
    w === "डिलीट"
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
    (prev === "one" || prev === "two" || prev === "वन" || prev === "टू") &&
    (next === "a" || next === "अ" || next === "ए"
      ? next2 === "half" ||
        next2 === "quarter" ||
        next2 === "हाफ" ||
        next2 === "हाफ़" ||
        next2 === "क्वार्टर"
      : next === "half" ||
        next === "quarter" ||
        next === "हाफ" ||
        next === "हाफ़" ||
        next === "क्वार्टर")
  ) {
    return true;
  }
  if (prev === "hundred" || prev === "thousand" || prev === "हंड्रेड" || prev === "थाउजेंड" || prev === "थाउज़ेंड") {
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

function hasCataloguePhraseWithNumber(
  words: readonly string[],
  numStart: number,
  numEnd: number,
  catalogue: readonly CatalogueEntry[] | undefined,
): boolean {
  if (!catalogue || catalogue.length === 0) return false;
  for (let s = Math.max(0, numStart - 3); s <= numStart; s += 1) {
    for (let e = numEnd; e <= Math.min(words.length, numEnd + 3); e += 1) {
      if (e - s < 2) continue;
      const sub = words.slice(s, e).join(" ");
      const key = normalizeCatalogueKey(sub);
      if (!key) continue;
      const exact = catalogue.some(
        (entry) =>
          normalizeCatalogueKey(entry.name) === key ||
          normalizeCatalogueKey(entry.label) === key ||
          entry.aliases.some((a) => normalizeCatalogueKey(a.alias) === key),
      );
      if (exact) return true;
    }
  }
  return false;
}

function findPurchaseQuantitySpans(
  words: readonly string[],
  catalogue?: readonly CatalogueEntry[],
): QtyUnitSpan[] {
  const rawSpans: QtyUnitSpan[] = [];
  let i = 0;
  while (i < words.length) {
    const w = words[i];
    const prev = i > 0 ? words[i - 1] : undefined;

    if (REPAIR_MARKER_RE.test(w)) {
      const maybeUnit = i + 1 < words.length ? parseUnitToken(words[i + 1]) : undefined;
      const end = maybeUnit ? i + 2 : i + 1;
      rawSpans.push({
        start: i,
        end,
        quantity: { ok: true, value: { numerator: 1, denominator: 1 }, raw: w },
        unit: maybeUnit,
      });
      i = end;
      continue;
    }

    if (
      (w === "दो" || w === "do") &&
      prev &&
      (isAddStem(prev) ||
        isGiveStem(prev) ||
        isIncreaseStem(prev) ||
        isDecreaseStem(prev) ||
        isRemoveStem(prev) ||
        isSetAuxiliary(prev) ||
        prev === "रहने" ||
        prev === "rehne" ||
        prev === "छोड़" ||
        prev === "छोड" ||
        prev === "chhod")
    ) {
      i += 1;
      continue;
    }

    const num = matchNumberAt(words, i);
    if (num) {
      let end = i + num.consumed;
      const after = words[end];
      const isPricePrefix = prev === "₹" || prev === "rs" || prev === "at";
      const isTheOne = prev === "the" && after === "one";
      const isPriceSuffix = Boolean(
        after && (PRICE_POINT_SUFFIXES.has(after) || CURRENCY_UNITS.has(after) || PERCENT_TOKENS.has(after)),
      );
      const isMultiplierWord = after === "गुना" || after === "guna" || after === "times";

      if (
        isPricePrefix ||
        isTheOne ||
        isPriceSuffix ||
        isMultiplierWord ||
        hasCataloguePhraseWithNumber(words, i, end, catalogue)
      ) {
        i = end;
        continue;
      }

      let maybeUnit = after ? parseUnitToken(after) : undefined;
      if (maybeUnit) {
        end += 1;
      } else if (
        end + 2 < words.length &&
        (words[end] === "of" || words[end] === "ऑफ" || words[end] === "ऑफ़") &&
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
      // Avoid mistaking trailing auxiliary "दो"/"do" (including phonetically garbled verb stems
      // like "ताल दो") for a separate item quantity when no preceding catalogue phrase matches.
      if (
        (w === "दो" || w === "do") &&
        num.consumed === 1 &&
        !maybeUnit &&
        end === words.length &&
        rawSpans.length > 0 &&
        catalogue &&
        ![1, 2, 3].some((len) => {
          if (i - len < 0) return false;
          const m = matchCatalogue(words.slice(i - len, i).join(" "), catalogue);
          return m.kind === "EXACT" || m.kind === "AMBIGUOUS";
        })
      ) {
        i = end;
        continue;
      }
      rawSpans.push({ start: i, end, quantity: num.result, unit: maybeUnit });
      i = end;
      continue;
    }
    i += 1;
  }
  return combineCompatibleMetricSpans(rawSpans, words);
}

function isProtectedSingleClause(words: readonly string[]): boolean {
  const joined = words.join(" ");
  if (!joined) return true;
  if (isCheckoutClause(words)) return true;
  if (words.includes("नहीं") || words.includes("nahi")) return true;
  if (
    (words[0] === "do" && words[1] === "not") ||
    words[0] === "dont" ||
    words[0] === "don't" ||
    words.includes("mat") ||
    words.includes("मत")
  ) {
    return true;
  }
  if (
    (words[0] === "set" ||
      words[0] === "change" ||
      words[0] === "make" ||
      words[0] === "सेट" ||
      words[0] === "चेंज" ||
      words[0] === "मेक") &&
    (words.includes("to") || words.includes("टू"))
  ) {
    return true;
  }
  if (
    /\b(print|undo|total|items?)\b|प्रिंट|अनडू|पिछला|रिसीट|बिल में|कार्ट में|कितने पैसे|कितने आइटम|न्यू बिल|नया बिल/.test(
      joined,
    )
  ) {
    return true;
  }
  return false;
}

function isLeadingCommandVerbAt(words: readonly string[], idx: number): number {
  const w = words[idx];
  if (!w) return 0;
  if (
    LEADING_ADD_VERBS.has(w) ||
    w === "remove" ||
    w === "delete" ||
    w === "रिमूव" ||
    w === "रीमूव" ||
    w === "डिलीट" ||
    w === "reduce" ||
    w === "decrease" ||
    w === "subtract" ||
    w === "डिक्रीज" ||
    w === "डिक्रीज़" ||
    w === "डिक्रीस" ||
    w === "रिड्यूस" ||
    w === "increase" ||
    w === "इन्क्रीज" ||
    w === "इंक्रीज" ||
    w === "इंक्रीज़"
  ) {
    return 1;
  }
  if ((w === "give" || w === "get" || w === "bring") && words[idx + 1] === "me") return 2;
  if (w === "i" && (words[idx + 1] === "want" || words[idx + 1] === "need")) return 2;
  return 0;
}

function splitOnInternalVerbBoundaries(
  clause: NormalizedToken[],
  catalogue?: readonly CatalogueEntry[],
): NormalizedToken[][] {
  const words = clause.map((t) => t.text);
  const spans = findPurchaseQuantitySpans(words, catalogue);
  if (spans.length < 2) return [clause];

  const segments: NormalizedToken[][] = [];
  let startIdx = 0;
  let i = 0;

  while (i < words.length) {
    const hasPriorSpan = spans.some((s) => s.start >= startIdx && s.end <= i);
    const hasTrailingSpan = spans.some((s) => s.start >= i);

    if (hasPriorSpan && hasTrailingSpan) {
      const leadLen = isLeadingCommandVerbAt(words, i);
      if (leadLen > 0) {
        segments.push(clause.slice(startIdx, i));
        startIdx = i;
        i += leadLen;
        continue;
      }
    }

    const tailVerb = matchVerbChunkAt(words, i);
    if (tailVerb && tailVerb.end < words.length) {
      const hasSpanBeforeEnd = spans.some((s) => s.start >= startIdx && s.end <= tailVerb.start);
      const hasSpanAfter = spans.some((s) => s.start >= tailVerb.end);
      if (hasSpanBeforeEnd && hasSpanAfter && isLeadingCommandVerbAt(words, i) === 0) {
        segments.push(clause.slice(startIdx, tailVerb.end));
        startIdx = tailVerb.end;
        i = tailVerb.end;
        continue;
      }
    }

    i += 1;
  }

  if (startIdx < clause.length) {
    segments.push(clause.slice(startIdx));
  }
  return segments.length > 0 ? segments : [clause];
}

function isDimensionallyCompatible(entry: CatalogueEntry, unit: string | undefined): boolean {
  if (!unit) return entry.dimension === "COUNT";
  const dim = unitDimension(unit);
  if (dim && entry.dimension !== dim) return false;
  const unitLower = unit.toLowerCase();
  if (entry.dimension === "COUNT" && unitLower !== "piece" && entry.displayUnit !== unitLower) {
    return false;
  }
  return true;
}

function scoreSplitSegment(
  segTokens: readonly NormalizedToken[],
  leftTokens: readonly string[],
  rightTokens: readonly string[],
  spanHasUnit: boolean,
  catalogue: readonly CatalogueEntry[] | undefined,
  preferDirection: "qty_first" | "prod_first" | "none",
): number {
  const stripConn = (arr: readonly string[]) =>
    arr.filter((w) => !CASE_CONNECTORS.has(w) && !HARMLESS_FILLERS.has(w) && !ADDITIVE_MODIFIERS.has(w));
  const leftClean = stripConn(leftTokens);
  const rightClean = stripConn(rightTokens);

  const rightIsSingleUnit =
    !spanHasUnit && rightClean.length === 1 && Boolean(parseUnitToken(rightClean[0]));
  const isQtyFirst = leftClean.length === 0 && rightClean.length >= 1;
  const isProdFirst = leftClean.length >= 1 && (rightClean.length === 0 || rightIsSingleUnit);

  if (!isQtyFirst && !isProdFirst) return -1000;

  const parsed = parseSingleClause(0, segTokens, {});
  if (parsed.kind === "REJECT") return -1000;
  if (!("phrase" in parsed) || !parsed.phrase || isNonProductGrammaticalPhrase(parsed.phrase)) {
    return -1000;
  }

  let score = 10;
  if (catalogue && catalogue.length > 0) {
    const selector = "selector" in parsed ? parsed.selector : undefined;
    const unit = "unit" in parsed ? parsed.unit : undefined;
    const match = matchCatalogue(parsed.phrase, catalogue, selector, unit);
    switch (match.kind) {
      case "EXACT":
        score = isDimensionallyCompatible(match.entry, unit) ? 100 : 60;
        break;
      case "AMBIGUOUS":
        score = 50;
        break;
      case "FUZZY":
        score = 20;
        break;
      case "NO_MATCHING_VARIANT":
        score = 10;
        break;
      case "UNKNOWN":
        score = 5;
        break;
    }
  }

  if (
    (preferDirection === "qty_first" && isQtyFirst) ||
    (preferDirection === "prod_first" && isProdFirst)
  ) {
    score += 1;
  }
  return score;
}

function splitMultiProductClause(
  clause: NormalizedToken[],
  catalogue?: readonly CatalogueEntry[],
): NormalizedToken[][] {
  if (isProtectedSingleClause(clause.map((t) => t.text))) {
    return [clause];
  }
  const subClauses = splitOnInternalVerbBoundaries(clause, catalogue);
  const output: NormalizedToken[][] = [];

  for (const sub of subClauses) {
    const words = sub.map((t) => t.text);
    if (isProtectedSingleClause(words)) {
      output.push(sub);
      continue;
    }

    const spans = findPurchaseQuantitySpans(words, catalogue);
    if (spans.length < 2) {
      output.push(sub);
      continue;
    }

    const leadVerbLen = isLeadingCommandVerbAt(words, 0);
    const bodyStart = leadVerbLen > 0 && spans[0].start >= leadVerbLen ? leadVerbLen : 0;
    let bodyEnd = words.length;
    const lastSpan = spans[spans.length - 1];
    for (let k = lastSpan.end; k < words.length; k += 1) {
      const tailVerb = matchVerbChunkAt(words, k);
      if (tailVerb && tailVerb.end === words.length) {
        bodyEnd = tailVerb.start;
        break;
      }
    }

    const prefixTokens = words
      .slice(bodyStart, spans[0].start)
      .filter((w) => !CASE_CONNECTORS.has(w) && !HARMLESS_FILLERS.has(w));
    const suffixTokens = words
      .slice(lastSpan.end, bodyEnd)
      .filter((w) => !CASE_CONNECTORS.has(w) && !HARMLESS_FILLERS.has(w));
    const preferDirection: "qty_first" | "prod_first" | "none" =
      prefixTokens.length === 0
        ? "qty_first"
        : suffixTokens.length === 0
          ? "prod_first"
          : "none";

    // Bounded DP across gap boundaries cut[0..N-2]
    type PathState = { score: number; cuts: number[]; tied: boolean };
    let frontier = new Map<number, PathState>();
    frontier.set(bodyStart, { score: 0, cuts: [], tied: false });

    for (let idx = 0; idx < spans.length; idx += 1) {
      const span = spans[idx];
      const nextFrontier = new Map<number, PathState>();
      const minCut = idx === spans.length - 1 ? bodyEnd : span.end;
      const maxCut = idx === spans.length - 1 ? bodyEnd : spans[idx + 1].start;

      for (const [prevCut, state] of frontier.entries()) {
        for (let cut = minCut; cut <= maxCut; cut += 1) {
          const segStart = idx === 0 ? 0 : prevCut;
          const segEnd = idx === spans.length - 1 ? words.length : cut;
          const segTokens = sub.slice(segStart, segEnd);
          const leftStart = idx === 0 ? bodyStart : prevCut;
          const rightEnd = idx === spans.length - 1 ? bodyEnd : cut;
          const segScore = scoreSplitSegment(
            segTokens,
            words.slice(leftStart, span.start),
            words.slice(span.end, rightEnd),
            Boolean(span.unit),
            catalogue,
            preferDirection,
          );
          if (segScore < 0) continue;

          const totalScore = state.score + segScore;
          const existing = nextFrontier.get(cut);
          if (!existing || totalScore > existing.score) {
            nextFrontier.set(cut, {
              score: totalScore,
              cuts: [...state.cuts, cut],
              tied: state.tied,
            });
          } else if (totalScore === existing.score) {
            nextFrontier.set(cut, { ...existing, tied: true });
          }
        }
      }

      frontier = nextFrontier;
      if (frontier.size === 0) break;
    }

    const best = frontier.get(bodyEnd);
    if (!best || best.score <= 0 || (best.tied && catalogue && catalogue.length > 0)) {
      output.push(sub);
      continue;
    }

    const leadHead = words[0];
    const propagateLead =
      leadVerbLen > 0 &&
      spans[0].start >= leadVerbLen &&
      (leadHead === "remove" ||
        leadHead === "delete" ||
        leadHead === "रिमूव" ||
        leadHead === "रीमूव" ||
        leadHead === "डिलीट" ||
        leadHead === "reduce" ||
        leadHead === "decrease" ||
        leadHead === "subtract" ||
        leadHead === "डिक्रीज" ||
        leadHead === "डिक्रीज़" ||
        leadHead === "रिड्यूस" ||
        leadHead === "increase" ||
        leadHead === "इन्क्रीज" ||
        leadHead === "इंक्रीज");

    let start = 0;
    for (let idx = 0; idx < spans.length; idx += 1) {
      const end = best.cuts[idx];
      let slice = sub.slice(start, end);
      if (idx > 0 && propagateLead) {
        slice = [...sub.slice(0, leadVerbLen), ...slice];
      }
      output.push(slice);
      start = end;
    }
  }

  return output;
}

export function segmentClauses(
  tokens: readonly NormalizedToken[],
  context?: SemanticInterpretationContext,
): NormalizedToken[][] {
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
  const multiSplit = corrected.flatMap((clause) =>
    splitMultiProductClause(clause, context?.catalogue),
  );
  const substantive = multiSplit.filter(
    (clause) => stripAllBoundaryFillers(stripEdgeCourtesyPreservingVerb(clause).map((t) => t.text)).length > 0,
  );
  return substantive.length > 0 ? substantive : multiSplit;
}

function skipTrailingPriceConnectives(words: readonly string[], start: number): number {
  let i = start;
  while (i < words.length && PRICE_QUALIFIER_CONNECTIVES.has(words[i])) {
    i += 1;
  }
  return i;
}

function extractQualifiers(rawWords: string[]): {
  remaining: string[];
  selector: TargetSelector;
  spokenPriceMinor?: number;
} {
  const words: string[] = [];
  for (const tok of rawWords) {
    const dashIdx = tok.indexOf("-");
    if (dashIdx > 0 && dashIdx < tok.length - 1) {
      const left = tok.slice(0, dashIdx);
      const right = tok.slice(dashIdx + 1);
      const leftNum = matchNumberAt([left], 0);
      if (
        leftNum &&
        leftNum.consumed === 1 &&
        leftNum.result.ok &&
        (CURRENCY_UNITS.has(right) || PRICE_POINT_SUFFIXES.has(right))
      ) {
        words.push(left, right);
        continue;
      }
    }
    words.push(tok);
  }
  const remaining: string[] = [];
  const selector: TargetSelector = {};
  let spokenPriceMinor: number | undefined;
  let i = 0;

  while (i < words.length) {
    const w = words[i];
    const next = words[i + 1];

    if ((w === "worth" || w === "costing" || w === "priced") && i + 1 < words.length) {
      if (next === "₹" && i + 2 < words.length) {
        const num = matchNumberAt(words, i + 2);
        if (num && num.result.ok) {
          const whole = rationalToIntegerIfWhole(num.result.value);
          if (whole !== undefined) {
            selector.pricePoint = String(whole);
            let nextIdx = i + 2 + num.consumed;
            if (words[nextIdx] && PRICE_POINT_SUFFIXES.has(words[nextIdx])) nextIdx += 1;
            i = skipTrailingPriceConnectives(words, nextIdx);
            continue;
          }
        }
      }
      const num = matchNumberAt(words, i + 1);
      if (num && num.result.ok) {
        const afterIdx = i + 1 + num.consumed;
        const after = words[afterIdx];
        if (after && (CURRENCY_UNITS.has(after) || PRICE_POINT_SUFFIXES.has(after))) {
          const whole = rationalToIntegerIfWhole(num.result.value);
          if (whole !== undefined) {
            selector.pricePoint = String(whole);
            i = skipTrailingPriceConnectives(words, afterIdx + 1);
            continue;
          }
        }
      }
    }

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
      // "The ten rupee one" / "the 20 rupee pack" — price qualifier with trailing "one".
      if (num && num.result.ok) {
        const suffixIdx = i + 1 + num.consumed;
        const suffix = words[suffixIdx];
        if (
          suffix &&
          (CURRENCY_UNITS.has(suffix) || PRICE_POINT_SUFFIXES.has(suffix)) &&
          words[suffixIdx + 1] === "one"
        ) {
          const whole = rationalToIntegerIfWhole(num.result.value);
          if (whole !== undefined) {
            selector.pricePoint = String(whole);
            i = suffixIdx + 2;
            continue;
          }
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
            i = skipTrailingPriceConnectives(words, i + 1 + num.consumed + 1);
          } else {
            i = skipTrailingPriceConnectives(words, i + 1 + num.consumed);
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
          let nextIdx = afterIdx + 1;
          if (after === "rs" && words[nextIdx] && PRICE_POINT_SUFFIXES.has(words[nextIdx])) {
            nextIdx += 1;
          }
          i = skipTrailingPriceConnectives(words, nextIdx);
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
          i = skipTrailingPriceConnectives(words, i);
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

function findQuantityUnitSpans(
  words: readonly string[],
  catalogue?: readonly CatalogueEntry[],
): QtyUnitSpan[] {
  const spans: QtyUnitSpan[] = [];
  let i = 0;
  while (i < words.length) {
    const num = matchNumberAt(words, i);
    if (num) {
      let end = i + num.consumed;
      if (hasCataloguePhraseWithNumber(words, i, end, catalogue)) {
        i = end;
        continue;
      }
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
    w0 === "increase" ||
    w0 === "add" ||
    w0 === "एड" ||
    w0 === "ऐड" ||
    w0 === "रिमूव" ||
    w0 === "रीमूव" ||
    w0 === "डिलीट" ||
    w0 === "डिक्रीज" ||
    w0 === "डिक्रीज़" ||
    w0 === "डिक्रीस" ||
    w0 === "रिड्यूस" ||
    w0 === "सबट्रैक्ट" ||
    w0 === "इन्क्रीज" ||
    w0 === "इंक्रीज" ||
    w0 === "इंक्रीज़" ||
    w0 === "इन्क्रीज़" ||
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
  if (end === idx + 1 && (w0 === "कम" || w0 === "kam" || w0 === "dal" || w0 === "दाल")) {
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
    if (w === "in" && next && HALF_WORDS.has(next)) {
      continue;
    }
    if (HALF_WORDS.has(w) && (!unitLookahead || !parseUnitToken(unitLookahead))) {
      scaleMultiplier = { numerator: 1, denominator: 2 };
      continue;
    }
    if (DOUBLE_WORDS.has(w)) {
      scaleMultiplier = { numerator: 2, denominator: 1 };
      if (rawWords[i + 1] === "as" && (rawWords[i + 2] === "much" || rawWords[i + 2] === "many")) {
        i += 2;
      }
      continue;
    }
    if (TRIPLE_WORDS.has(w)) {
      scaleMultiplier = { numerator: 3, denominator: 1 };
      if (rawWords[i + 1] === "as" && (rawWords[i + 2] === "much" || rawWords[i + 2] === "many")) {
        i += 2;
      }
      continue;
    }
    if (
      (w === "two" || w === "three" || w === "दो" || w === "तीन") &&
      (next === "times" || next === "गुना" || next === "guna")
    ) {
      scaleMultiplier = { numerator: w === "three" || w === "तीन" ? 3 : 2, denominator: 1 };
      i += 1;
      if (rawWords[i + 1] === "as" && (rawWords[i + 2] === "much" || rawWords[i + 2] === "many")) {
        i += 2;
      }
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
  const hasCheckoutNoun =
    words.some((w) => CHECKOUT_NOUNS.has(w)) ||
    (words.includes("check") && words.includes("out"));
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
  "मेक",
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
  return words.every((w) => isGrammaticalToken(w) || /^[\u0915-\u0939]$/u.test(w));
}

function parseClarificationControlUtterance(rawJoined: string): ParsedClause | null {
  const clean = rawJoined
    .replace(/,/g, " ")
    .replace(/[?!।.]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return null;

  // Generic / polite confirmation phrases for an active unambiguous pending clarification
  if (
    /^(?:confirm|yes(?:\s+(?:confirm|please|add\s+it|that\s*s\s+correct|thats\s+correct|correct))?|yeah|yep|that\s*s\s+correct|thats\s+correct|that\s+is\s+correct|correct|add\s+it|हां|हाँ|जी\s*हां|जी\s*हाँ|सही\s*है|हां\s+सही\s+है|हाँ\s+सही\s+है|ठीक\s+है|हां\s+ठीक\s+है|हाँ\s+ठीक\s+है|कर\s+दो|कर\s+दे|कर\s+देना|हाँ\s+कर\s+दो|हां\s+कर\s+दो|हाँ\s+कर\s+दे|हाँ\s+डाल\s+दो|हां\s+डाल\s+दो|हाँ\s+(?:जोड़|जोड)\s+दो|हां\s+(?:जोड़|जोड)\s+दो|क[ंन]्?[फफ़]र्म(?:\s+(?:करो|कर\s*दो))?|haan|han|ji\s+haan|ji\s+han|sahi\s+hai|theek\s+hai|thik\s+hai|haan\s+(?:add|confirm)\s+kar\s+do|han\s+(?:add|confirm)\s+kar\s+do|(?:add|confirm)\s+kar\s+do|haan\s+daal\s+do|han\s+daal\s+do|daal\s+do|haan\s+confirm|yes\s+kar\s+do)$/.test(
      clean,
    )
  ) {
    return {
      kind: "RESOLVE_VARIANT",
      clauseIndex: 0,
      raw: clean,
      selector: {},
      contextualRef: "confirm_pending",
    };
  }

  // Ordinal suggestion selection ("Select the first suggestion", "Confirm the second suggestion", "The first option")
  const ordMatch = clean.match(
    /^(?:(?:select|choose|pick|confirm|add)\s+)?(?:the\s+)?(first|1st|second|2nd|third|3rd)\s+(?:suggestion|option|item|one)$|^(?:select|choose|pick)\s+(?:the\s+)?(?:option|suggestion)\s+(1|2|3|one|two|three)$/,
  );
  if (ordMatch) {
    const tok = ordMatch[1] ?? ordMatch[2];
    const optionIndex =
      tok === "first" || tok === "1st" || tok === "1" || tok === "one"
        ? 1
        : tok === "second" || tok === "2nd" || tok === "2" || tok === "two"
          ? 2
          : 3;
    return {
      kind: "RESOLVE_VARIANT",
      clauseIndex: 0,
      raw: clean,
      selector: {},
      optionIndex,
      contextualRef: "confirm_pending",
    };
  }

  // Discard only the active/single pending item ("Cancel this item", "Discard this item")
  if (
    /^(?:cancel|discard|remove)\s+(?:this|the)\s+(?:item|suggestion|clarification)$/.test(clean)
  ) {
    return {
      kind: "DISCARD_PENDING",
      clauseIndex: 0,
      raw: clean,
      targetActive: true,
    };
  }

  // Product-scoped suggestion dismissal ("Discard the Motichoor suggestion", "Cancel Motichoor Laddu suggestion")
  const scopedDiscard = clean.match(
    /^(?:discard|cancel|remove|skip)\s+(?:the\s+)?(.+?)\s+(?:suggestion|clarification|pending)$/,
  );
  if (scopedDiscard && scopedDiscard[1] && scopedDiscard[1] !== "this" && scopedDiscard[1] !== "that") {
    return {
      kind: "DISCARD_PENDING",
      clauseIndex: 0,
      raw: clean,
      phrase: scopedDiscard[1].trim(),
    };
  }

  // Product-scoped pending confirmation ("Confirm Kaju Katli", "Yes Motichoor Laddu", "हाँ मिल्क केक")
  const scopedConfirm = clean.match(
    /^(?:confirm|yes(?:\s+(?:add|confirm))?|हाँ|हां|haan)\s+(?:the\s+)?(.+?)(?:\s+(?:suggestion|clarification))?$/,
  );
  if (scopedConfirm && scopedConfirm[1]) {
    const candidatePhrase = scopedConfirm[1].trim();
    if (
      candidatePhrase &&
      candidatePhrase !== "sale" &&
      candidatePhrase !== "bill" &&
      candidatePhrase !== "order" &&
      candidatePhrase !== "invoice" &&
      !isNonProductGrammaticalPhrase(candidatePhrase) &&
      !/\d/.test(candidatePhrase) &&
      !candidatePhrase.split(/\s+/).some((w) => isNumberToken(w) || Boolean(parseUnitToken(w)))
    ) {
      return {
        kind: "RESOLVE_VARIANT",
        clauseIndex: 0,
        raw: clean,
        phrase: candidatePhrase,
        selector: {},
        contextualRef: "confirm_pending",
      };
    }
  }

  return null;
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
  catalogue?: readonly CatalogueEntry[],
): ParsedClause {
  // Explicit confirmation of an open fuzzy/target clarification
  const preFillerControl = parseClarificationControlUtterance(
    rawTokens.map((t) => t.text).join(" "),
  );
  if (preFillerControl) {
    return { ...preFillerControl, clauseIndex };
  }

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
    joined === "अनडू" ||
    joined === "undo that" ||
    joined === "अनडू दैट" ||
    joined === "undo last" ||
    joined === "अनडू लास्ट" ||
    joined === "undo last action" ||
    joined === "अनडू लास्ट एक्शन" ||
    joined === "undo the last action" ||
    joined === "अनडू द लास्ट एक्शन" ||
    joined === "undo previous" ||
    joined === "undo previous action" ||
    joined === "revert last" ||
    joined === "reverse that" ||
    joined === "reverse last" ||
    joined === "reverse the last action" ||
    joined === "reverse the last change" ||
    joined === "go back one step" ||
    joined === "cancel the last change" ||
    joined === "cancel last change" ||
    joined === "pichla hatao" ||
    joined === "पिछला हटाओ" ||
    joined === "पिछला वापस कर दो" ||
    joined === "पिछला काम वापस कर दो" ||
    joined === "पिछला काम वापस करो" ||
    joined === "पिछला कम वापस कर दो" ||
    joined === "पिछला कम वापस करो" ||
    joined === "पिछला चेंज वापस कर दो" ||
    joined === "पिछला चेंज वापस करो" ||
    joined === "अनडू कर दो" ||
    joined === "अनडू करो" ||
    joined === "पिछला वापस करो" ||
    joined === "जो अभी किया उसे वापस करो" ||
    joined === "जो अभी किया वह वापस करो" ||
    joined === "जो अभी किया वापस करो" ||
    joined === "last action undo करो" ||
    joined === "last action undo कर दो" ||
    joined === "last action undo" ||
    joined === "लास्ट एक्शन अनडू करो" ||
    joined === "लास्ट एक्शन अनडू कर दो" ||
    joined === "लास्ट एक्शन अनडू" ||
    joined === "लास्ट अनडू करो" ||
    joined === "लास्ट अनडू कर दो" ||
    joined === "लास्ट अनडू" ||
    joined === "last undo" ||
    joined === "pichla undo" ||
    joined === "पिछला undo" ||
    joined === "पिछला अनडू" ||
    joined === "पिछला अनडू करो" ||
    joined === "पिछला अनडू कर दो" ||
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
    const normTotalQ = normalizeBoundedTotalQuery(cleanQ);
    const isTotalQuery =
      /^(what(?:\s+is|\s+s|'s|s)\s+(?:the\s+|my\s+)?(?:current\s+|final\s+|bill\s+)?(?:total(?:\s+amount)?|final\s+amount|amount)|tell\s+me\s+(?:the\s+|my\s+)?(?:current\s+|final\s+|bill\s+)?(?:total(?:\s+amount)?|final\s+amount|amount)|total\s+amount|how\s+much\s+(?:is\s+it|altogether|do\s+i\s+(?:have\s+to\s+|need\s+to\s+)?pay|is\s+(?:the\s+|my\s+)?(?:bill|total)(?:\s+amount)?)|current\s+total|bill\s+total|total\s+please|kitne\s+paise\s+hue|kitna\s+paisa\s+hua|bill\s+kitna\s+hua|total\s+kitna\s+hua|total\s+kitna\s+hai|कितने\s+पैसे\s+हुए|कुल\s+बिल\s+कितना\s+है|कुल\s+बिल\s+कितना\s+हुआ|बिल\s+कितना\s+हुआ|बिल\s+कितना\s+है|टोटल\s+कितना\s+है|टोटल\s+कितना\s+हुआ|कुल\s+कितना\s+हुआ|कितना\s+हुआ|करेंट\s+टोटल|बिल\s+टोटल|टोटल\s+प्लीज|टोटल\s+बताओ)$/u.test(
        normTotalQ,
      );
    if (isTotalQuery) {
      return { kind: "QUERY_CART", clauseIndex, raw: joined, queryType: "total" };
    }

    const isCountQuery =
      /^(how many (different )?items (are )?(there|(in )?(the |this )?(cart|bill))|number of items in (the |this )?(cart|bill)|bill me kitne item hai|cart me kitne item hai|बिल में कितने आइटम( हैं| है)?|बिल में कितने आइटम्स( हैं| है)?|कार्ट में कितने आइटम( हैं| है)?|कार्ट में कितने आइटम्स( हैं| है)?|कितने आइटम हैं|कितने आइटम्स हैं)$/.test(
        cleanQ,
      );
    if (isCountQuery) {
      return { kind: "QUERY_CART", clauseIndex, raw: joined, queryType: "item_count" };
    }

    const priceQueryMatch =
      cleanQ.match(/^(?:what(?:\s+is|\s+s|'s|s)\s+(?:the\s+)?)?(?:price|rate|cost)\s+(?:of|for)\s+(.+)$/) ??
      cleanQ.match(/^(.+?)\s+(?:ka\s+(?:price|rate|bhav|भाव|दाम|रेट)|का\s+(?:भाव|दाम|रेट|प्राइस))\s*(?:kya\s+hai|बताओ|क्या\s+है)?$/) ??
      cleanQ.match(/^(.+?)\s+(?:कितने\s+(?:का|की|के)|kitne\s+(?:ka|ki|ke))\s+(?:है|हैं|hai|hain)$/);
    if (priceQueryMatch && priceQueryMatch[1]) {
      const priceTokens = priceQueryMatch[1]
        .replace(/^(?:the|this)\s+/i, "")
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      const { remaining, selector } = extractQualifiers(priceTokens);
      let phraseTokens = remaining;
      const leadingQty = matchNumberAt(phraseTokens, 0);
      if (leadingQty && leadingQty.result.ok && leadingQty.consumed < phraseTokens.length) {
        let nextIdx = leadingQty.consumed;
        if (nextIdx < phraseTokens.length && parseUnitToken(phraseTokens[nextIdx])) {
          nextIdx += 1;
        }
        if (nextIdx < phraseTokens.length && /^(?:of|का|की|के)$/u.test(phraseTokens[nextIdx])) {
          nextIdx += 1;
        }
        if (nextIdx < phraseTokens.length) {
          phraseTokens = phraseTokens.slice(nextIdx);
        }
      }
      const phrase = phraseTokens.join(" ").trim();
      if (phrase && !isNonProductGrammaticalPhrase(phrase)) {
        return {
          kind: "QUERY_CART",
          clauseIndex,
          raw: joined,
          queryType: "item_price",
          phrase,
          selector: hasSelector(selector) ? selector : undefined,
        };
      }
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
    /^(print(?:\s+(?:the|this|my))?(?:\s+(?:last|previous))?\s+(?:bill|receipt|invoice)|print\s+nikal\s+do|bill\s+ki\s+copy\s+(?:nikal\s*do|print(?:\s+(?:kar\s*do|karo))?)|(?:(?:last|previous)\s+)?(?:bill|receipt|invoice)\s+(?:print|nikal)(?:\s+(?:kar do|karo|kardo|do|कर दो|करो))?|प्रिंट(?:\s+(?:द|लास्ट|प्रीवियस))?\s+(?:बिल|रसीद|रिसीट|इनवॉइस)|(?:(?:पिछला|पिछली|लास्ट)\s+)?(?:(?:बिल|रसीद|रिसीट|इनवॉइस)\s*प्रिंट(?:\s*(?:कर दो|करो|करदे|कर दे|कीजिए|करें))?|बिल\s+की\s+कॉपी\s+(?:निकाल\s*(?:दो|ओ)|प्रिंट(?:\s*(?:कर दो|करो))?)|(?:रसीद|रिसीट|इनवॉइस)\s*निकाल\s*(?:दो|ओ)?))$/.test(
      cleanAction,
    )
  ) {
    const isLast = /\b(last|previous)\b|पिछला|पिछली|लास्ट|प्रीवियस|pichla|pichli/.test(cleanAction);
    return {
      kind: "PRINT_INVOICE",
      clauseIndex,
      raw: joined,
      target: isLast ? "last" : "current",
    };
  }

  // Strictly scoped START_NEW_BILL (must evaluate BEFORE PREPARE_CHECKOUT)
  if (
    /^(start( a| another)? (new bill|another bill|new transaction|(new|next) order)|create( a)? new bill|(new|next) (bill|order)( banao| shuru karo| shuru kar do)?|next customer|naya (bill|order)( shuru karo| shuru kar do| banao)?|agla ((bill|order)( shuru karo| banao)?|grahak)|agle grahak ka bill( banao| shuru karo)?|नया (बिल|ऑर्डर)( शुरू करो| शुरू कर दो| बनाओ| बना दो)?|अगला (बिल|ऑर्डर)( शुरू करो| शुरू कर दो| बनाओ| बना दो)?|अगला ग्राहक|अगले ग्राहक का बिल( बनाओ| बना दो| शुरू करो| शुरू कर दो)?|न्यू (बिल|ऑर्डर)( शुरू करो| शुरू कर दो| बनाओ| बना दो)?|स्टार्ट( ए)? न्यू (बिल|ऑर्डर)|नेक्स्ट (बिल|ऑर्डर|कस्टमर))$/.test(
      cleanAction,
    )
  ) {
    return {
      kind: "START_NEW_BILL",
      clauseIndex,
      raw: joined,
    };
  }

  // Strictly scoped DISCARD_PENDING — NEVER triggers on normal remove-product commands
  const discardClean = joined.replace(/[?!।.]+$/g, "").trim();
  const isExplicitDiscardPhrase =
    discardClean === "discard pending" ||
    discardClean === "discard" ||
    discardClean === "cancel pending" ||
    discardClean === "clear pending" ||
    discardClean === "pending हटाओ" ||
    discardClean === "pending छोड़ो" ||
    discardClean === "chhodo" ||
    discardClean === "छोड़ो" ||
    discardClean === "छोडो" ||
    discardClean === "chhod do" ||
    discardClean === "छोड़ दो" ||
    discardClean === "छोड दो" ||
    discardClean === "rehne do" ||
    discardClean === "रहने दो" ||
    /^(?:discard|remove|clear|cancel|रिमूव|डिस्कार्ड|हटाओ|हटा दो)(?=\s).*(?:^|\s)(?:pending|clarification|clarifications|unknown|पेंडिंग|अननोन|अनजान)(?=\s|$)/i.test(discardClean) ||
    /(?:^|\s)(?:pending|clarification|clarifications|unknown|पेंडिंग|अननोन|अनजान|समझ नहीं आया)(?=\s).*(?:discard|remove|clear|cancel|हटाओ|हटा दो|हटा|कैंसल|क्लियर|छोड़ो)(?=\s|$)/i.test(discardClean) ||
    /^(जो\s+सामान\s+समझ\s+नहीं\s+आया\s+(उसे|उसको)\s+हटा\s*(दो|ओ)?|अनजान\s+प्रोडक्ट्स?\s+हटा\s*(दो|ओ)?|पेंडिंग\s+आइटम्स?\s+(कैंसल|हटाओ|हटा\s*दो|क्लियर)\s*(कर\s*दो|करो)?|इस\s+पेंडिंग\s+आइटम\s+को\s+(हटाओ|हटा\s*दो|कैंसल\s*कर\s*दो)|सारे\s+पेंडिंग\s+(आइटम|आइटम्स)?\s*(हटाओ|हटा\s*दो)|सभी\s+पेंडिंग\s+(आइटम|आइटम्स)?\s*(हटाओ|हटा\s*दो)|डिस्कार्ड\s+अननोन\s+प्रोडक्ट्स?|रिमूव\s+(थे|द)\s+डिस्कार्ड\s+अननोन\s+प्रोडक्ट्स?)$/.test(
      discardClean,
    );
  if (isExplicitDiscardPhrase) {
    const discardAll =
      /(?:^|\s)(?:all|unknown products?|unknown items?|clarifications|सारे|सभी|अननोन\s+प्रोडक्ट्स|अनजान\s+प्रोडक्ट्स?|समझ\s+नहीं\s+आया|पेंडिंग\s+आइटम्स)(?=\s|$)/i.test(
        discardClean,
      ) && !/इस\s+पेंडिंग/.test(discardClean);

    const stopDiscardWords = new Set([
      "discard", "remove", "clear", "cancel", "the", "all", "this", "that", "pending",
      "unknown", "unrecognized", "product", "products", "item", "items", "clarification",
      "clarifications", "discards", "discarded", "रिमूव", "थे", "द", "डिस्कार्ड", "अननोन",
      "प्रोडक्ट", "प्रोडक्ट्स", "पेंडिंग", "आइटम", "आइटम्स", "अनजान", "जो", "सामान", "समझ",
      "नहीं", "आया", "उसे", "उसको", "इस", "को", "सारे", "सभी", "हटाओ", "हटा", "दो", "कैंसल",
      "कर", "करो", "क्लियर", "छोड़", "छोड", "छोड़ो", "छोडो", "रहने", "rehne", "chhod", "chhodo", "वाला", "वाली",
    ]);
    const targetTokens = discardClean
      .split(/\s+/)
      .filter((t) => t && !stopDiscardWords.has(t));
    const phrase = targetTokens.join(" ").trim();
    return {
      kind: "DISCARD_PENDING",
      clauseIndex,
      raw: joined,
      ...(phrase ? { phrase } : {}),
      ...(discardAll ? { discardAll: true } : {}),
    };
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
    (words[0] === "don" && words[1] === "t") ||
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
    (workingWords[0] === "set" ||
      workingWords[0] === "change" ||
      workingWords[0] === "make" ||
      workingWords[0] === "सेट" ||
      workingWords[0] === "चेंज" ||
      workingWords[0] === "मेक") &&
    (workingWords.includes("to") || workingWords.includes("टू"))
  ) {
    const toIndex = workingWords.includes("to")
      ? workingWords.indexOf("to")
      : workingWords.lastIndexOf("टू");
    const targetWords = stripBoundedLeadingArticle(workingWords.slice(1, toIndex));
    const qtyWords = workingWords.slice(toIndex + 1);
    const { remaining, selector } = extractQualifiers(targetWords);
    const { cleaned, contextualRef } = extractMathAndContextualModifiers(remaining);
    if (
      qtyWords.length === 1 &&
      (HALF_WORDS.has(qtyWords[0]) || DOUBLE_WORDS.has(qtyWords[0]) || TRIPLE_WORDS.has(qtyWords[0]) || QUADRUPLE_WORDS.has(qtyWords[0]))
    ) {
      const scaleMultiplier: ScaleRatio = HALF_WORDS.has(qtyWords[0])
        ? { numerator: 1, denominator: 2 }
        : DOUBLE_WORDS.has(qtyWords[0])
          ? { numerator: 2, denominator: 1 }
          : TRIPLE_WORDS.has(qtyWords[0])
            ? { numerator: 3, denominator: 1 }
            : { numerator: 4, denominator: 1 };
      return {
        kind: "SET_QUANTITY",
        clauseIndex,
        raw: joined,
        phrase: cleaned.join(" ").trim(),
        selector: hasSelector(selector) ? selector : undefined,
        contextualRef,
        halfOfCurrent: scaleMultiplier.numerator === 1 && scaleMultiplier.denominator === 2,
        scaleMultiplier,
      };
    }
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
  if (
    head === "remove" ||
    head === "delete" ||
    head === "cancel" ||
    head === "रिमूव" ||
    head === "रीमूव" ||
    head === "डिलीट"
  ) {
    detectedVerb = "REMOVE";
    bodyWords = stripBoundedLeadingArticle(workingWords.slice(1));
  } else if (
    head === "i" &&
    ((workingWords[1] === "don" && workingWords[2] === "t" && (workingWords[3] === "need" || workingWords[3] === "want")) ||
      ((workingWords[1] === "dont" || workingWords[1] === "don't") && (workingWords[2] === "need" || workingWords[2] === "want")))
  ) {
    const verbIdx = workingWords[1] === "don" ? 3 : 2;
    let rest = stripBoundedLeadingArticle(workingWords.slice(verbIdx + 1));
    if (rest[rest.length - 1] === "anymore" || rest[rest.length - 1] === "more") {
      rest = rest.slice(0, -1);
    }
    detectedVerb = "REMOVE";
    bodyWords = rest;
  } else if (head === "take" && (workingWords[1] === "out" || workingWords[1] === "away")) {
    detectedVerb = "REMOVE";
    bodyWords = stripBoundedLeadingArticle(workingWords.slice(2));
  } else if (
    head === "take" &&
    workingWords.length >= 3 &&
    (workingWords[workingWords.length - 1] === "out" || workingWords[workingWords.length - 1] === "away")
  ) {
    detectedVerb = "REMOVE";
    bodyWords = stripBoundedLeadingArticle(workingWords.slice(1, -1));
  } else if (head === "deduct") {
    detectedVerb = "DECREMENT";
    bodyWords = stripBoundedLeadingArticle(workingWords.slice(1));
  } else if (
    head === "make" ||
    head === "मेक" ||
    head === "set" ||
    head === "सेट" ||
    head === "change" ||
    head === "चेंज" ||
    head === "halve" ||
    head === "cut"
  ) {
    detectedVerb = "SET";
    bodyWords =
      head === "halve"
        ? ["half", ...stripBoundedLeadingArticle(workingWords.slice(1))]
        : stripBoundedLeadingArticle(workingWords.slice(1));
    const lastTok = bodyWords[bodyWords.length - 1];
    if (head === "make" && (lastTok === "less" || lastTok === "fewer")) {
      detectedVerb = "DECREMENT";
      bodyWords = bodyWords.slice(0, -1);
    }
  } else if (
    head === "reduce" ||
    head === "decrease" ||
    head === "subtract" ||
    head === "minus" ||
    head === "डिक्रीज" ||
    head === "डिक्रीज़" ||
    head === "डिक्रीस" ||
    head === "रिड्यूस" ||
    head === "सबट्रैक्ट"
  ) {
    detectedVerb = "DECREMENT";
    bodyWords = stripBoundedLeadingArticle(workingWords.slice(1));
    if (
      bodyWords.length >= 3 &&
      (bodyWords[bodyWords.length - 2] === "to" || bodyWords[bodyWords.length - 2] === "टू") &&
      (HALF_WORDS.has(bodyWords[bodyWords.length - 1]) ||
        DOUBLE_WORDS.has(bodyWords[bodyWords.length - 1]) ||
        TRIPLE_WORDS.has(bodyWords[bodyWords.length - 1]) ||
        QUADRUPLE_WORDS.has(bodyWords[bodyWords.length - 1]))
    ) {
      bodyWords = [...bodyWords.slice(0, -2), bodyWords[bodyWords.length - 1]];
    }
  } else if (
    head === "increase" ||
    head === "इन्क्रीज" ||
    head === "इंक्रीज" ||
    head === "इंक्रीज़" ||
    head === "इन्क्रीज़"
  ) {
    detectedVerb = "INCREMENT";
    bodyWords = workingWords.slice(1);
  } else if ((head === "give" || head === "get" || head === "bring") && workingWords[1] === "me") {
    detectedVerb = "ADD";
    bodyWords = workingWords.slice(2);
  } else if (head === "put" && workingWords[1] === "in") {
    detectedVerb = "ADD";
    bodyWords = workingWords.slice(2);
  } else if (head === "i" && (workingWords[1] === "want" || workingWords[1] === "need")) {
    detectedVerb = "ADD";
    bodyWords = workingWords.slice(2);
  } else if (head === "i" && workingWords[1] === "only" && (workingWords[2] === "need" || workingWords[2] === "want")) {
    detectedVerb = "SET";
    const rest = stripBoundedLeadingArticle(workingWords.slice(3));
    const hasProductWords = rest.some((t) => !isNumberToken(t) && !parseUnitToken(t));
    bodyWords = hasProductWords ? rest : ["it", ...rest];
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

  const spans = findQuantityUnitSpans(cleaned, catalogue);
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
  let unresolvedUnitToken: string | undefined;
  let phraseWords: string[] = [...cleaned];

  if (spans.length === 1) {
    const span = spans[0];
    quantity = span.quantity;
    unit = span.unit ?? unit;
    let phraseStart = span.start;
    let rightStart = span.end;
    if (phraseStart > 0 && isFractionalModifierStem(cleaned[phraseStart - 1])) {
      const danglingMod = cleaned[phraseStart - 1];
      phraseStart -= 1;
      quantity = {
        ok: false,
        reasonCode: "UNSUPPORTED_NUMBER",
        raw: `${danglingMod} ${span.quantity.raw}`,
      };
    }
    // Isolated consonant letter immediately following quantity (e.g. Browser STT "1 क काजू कतली"):
    // treat as unresolved measurement token rather than corrupting product name or guessing "kg".
    if (!unit && rightStart < cleaned.length && /^[\u0915-\u0939]$/u.test(cleaned[rightStart])) {
      unresolvedUnitToken = cleaned[rightStart];
      rightStart += 1;
    }
    phraseWords = cleaned.slice(0, phraseStart).concat(cleaned.slice(rightStart));
    if (!unit && phraseWords.length >= 2) {
      const lastWord = phraseWords[phraseWords.length - 1];
      const trailingUnit = lastWord.length > 1 ? parseUnitToken(lastWord) : undefined;
      if (trailingUnit) {
        unit = trailingUnit;
        phraseWords = phraseWords.slice(0, -1);
      }
    }
  }

  // Strip unit token only when answering with a standalone unit token (e.g. "kg", "kilograms");
  // do NOT strip packaging nouns ("Bottle", "Packet", "Box") from multi-word product phrases when spans.length === 0.
  if (!unit && spans.length === 0 && phraseWords.length === 1) {
    const soleUnit = parseUnitToken(phraseWords[0]);
    if (soleUnit) {
      unit = soleUnit;
      phraseWords = [];
    }
  }

  // A spoken price qualifier can follow a grammatical connective ("मैगी वाले 14 रुपए की").
  // Those trailing connectives are qualifier grammar, never part of the product phrase.
  if (selector.pricePoint) {
    while (
      phraseWords.length > 1 &&
      PRICE_QUALIFIER_CONNECTIVES.has(phraseWords[phraseWords.length - 1])
    ) {
      phraseWords = phraseWords.slice(0, -1);
    }
  }

  const phrase = phraseWords.join(" ").trim();
  const uncertainNumber = detectedRepair
    ? buildUncertainNumberSpec(detectedRepair.proposal, unit)
    : undefined;

  // Math scaling transformations on SET ("आधा कर दो", "दुगनी कर दो", "Double Kaju Katli", "एक चौथाई कर दो")
  if (
    scaleMultiplier &&
    (detectedVerb === "SET" ||
      (!detectedVerb && !quantity && !isAdditive && (Boolean(phrase) || Boolean(contextualRef))))
  ) {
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

  // Incomplete order fragment with explicit add verb + quantity + optional unit, missing product ("Add one kilogram of", "एक किलो डाल दो")
  const emptyOrGrammaticalPhrase = !phrase || isNonProductGrammaticalPhrase(phrase);
  if (
    detectedVerb === "ADD" &&
    emptyOrGrammaticalPhrase &&
    !contextualRef &&
    quantity
  ) {
    return {
      kind: "ADD_ITEM",
      clauseIndex,
      raw: joined,
      phrase: "",
      hasOrderCue: true,
      quantity,
      unit,
      selector: hasSelector(selector) ? selector : undefined,
      spokenPriceMinor,
      contextualRef,
      uncertainNumber,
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

  // Standalone unit reply ("kg", "kilograms", "grams", "किलो", "ten rupee packet") for open UNIT/variant clarification
  if (!phrase && !quantity && !contextualRef && unit) {
    return {
      kind: "RESOLVE_VARIANT",
      clauseIndex,
      raw: joined,
      unit,
      selector: hasSelector(selector) ? selector : {},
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
    ...(unresolvedUnitToken ? { unresolvedUnitToken } : {}),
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
    const isStandaloneScaleWord =
      num &&
      num.consumed === 1 &&
      (HALF_WORDS.has(words[i]) ||
        DOUBLE_WORDS.has(words[i]) ||
        TRIPLE_WORDS.has(words[i]) ||
        QUADRUPLE_WORDS.has(words[i]));
    const followedByUnit = Boolean(
      num && words[i + num.consumed] && parseUnitToken(words[i + num.consumed]),
    );
    if (num && num.result.ok && num.consumed > 0 && (!isStandaloneScaleWord || followedByUnit)) {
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

export function parseTranscript(
  text: string,
  context?: SemanticInterpretationContext,
): {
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
  const wholeJoined = repairedTokens.map((t) => t.text).join(" ");
  const wholeClarificationControl = parseClarificationControlUtterance(wholeJoined);
  if (wholeClarificationControl) {
    return {
      normalizedText: resolvedNormalized || normalized.normalized,
      clauses: [wholeClarificationControl],
      tooManyClauses: false,
    };
  }
  if (
    /^(?:अगर|यदि|if|suppose|assuming|agar|yadi|what\s+happens\s+if|can\s+you\s+explain|how\s+does\s+billing\s+work|explain\s+how\s+billing|do\s+you\s+(?:have|sell|keep|stock)|have\s+you\s+got|is\s+.+\s+available|are\s+.+\s+available|क्या\s+आपके\s+पास)(?:\s|$)/u.test(
      wholeJoined,
    )
  ) {
    return {
      normalizedText: resolvedNormalized || normalized.normalized,
      clauses: [{ kind: "REJECT", clauseIndex: 0, raw: text, intent: "NO_ACTION", reasonCode: "UNSUPPORTED_CLAUSE" }],
      tooManyClauses: false,
    };
  }
  const clauseTokens = [...repairedTokens];
  while (clauseTokens.length > 1 && clauseTokens[0].text === "and") {
    clauseTokens.shift();
  }
  const rawClauses = segmentClauses(clauseTokens, context);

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
    parseSingleClause(index, clause, repaired.uncertainByMarker, context?.catalogue),
  );

  // Drop orphan bare-currency fragments left by noisy STT conjunct splits (e.g. "Two good date and rupees")
  // when at least one valid item clause was parsed, without ever assuming a missing price number.
  const filteredClauses =
    parsedClauses.length >= 2 && parsedClauses.some((c) => c.kind === "ADD_ITEM")
      ? parsedClauses.filter(
          (c) =>
            !(
              c.kind === "REJECT" &&
              c.intent === "NO_ACTION" &&
              /^(?:rupee|rupees|rupaye|rs|₹|रुपया|रुपये|रुपए)$/u.test(c.raw.trim())
            ),
        )
      : parsedClauses;

  // Reject multi-clause bare catalogue prompt echoes with zero verbs, quantities, units, or selectors
  if (
    filteredClauses.length >= 2 &&
    filteredClauses.every(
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
    clauses: collapseConsecutiveDuplicateAddClauses(filteredClauses),
    tooManyClauses: false,
  };
}
