import {
  MAX_COMMAND_CHARS,
  MAX_COMMAND_CLAUSES,
  type ParsedClause,
  type ParsedNumberResult,
  type TargetSelector,
} from "./contracts";
import { normalizeCommand, stripEdgeCourtesy, type NormalizedToken } from "./normalizer";
import { isNumberToken, matchNumberAt, rationalToIntegerIfWhole } from "./numbers";
import { parseUnitToken } from "./units";

const CLAUSE_JOINERS = new Set(["and", "aur", "और"]);
const LEADING_ADD_VERBS = new Set(["add", "daalo", "dalo", "put", "give", "dena", "डालो"]);
const PRICE_POINT_SUFFIXES = new Set([
  "wala",
  "wale",
  "wali",
  "ka",
  "ke",
  "ki",
  "walaa",
  "rs",
  "rupee",
  "rupees",
  "rupaye",
  "वाला",
  "वाले",
  "वाली",
]);
const CURRENCY_UNITS = new Set(["rs", "rupee", "rupees", "rupaye", "inr", "₹"]);
const OUT_OF_SCOPE_PHRASES = [
  /^(pay|complete|confirm|settle|finish|collect|record)\b.*\b(bill|payment|cash|upi|digital|credit|sale|invoice|repayment)\b/,
  /\b(using|via|by)\s+(cash|upi|digital|card|credit)\b/,
];
const GREETING_PATTERNS = [
  /^(hi|hello|hey|namaste|good morning|good afternoon|good evening|thanks|thank you|dhanyawad|ok|okay)\b/,
];

function isProtectedJoiner(tokens: readonly NormalizedToken[], joinerIndex: number): boolean {
  const prev = tokens[joinerIndex - 1]?.text;
  const next = tokens[joinerIndex + 1]?.text;
  const next2 = tokens[joinerIndex + 2]?.text;
  if ((prev === "one" || prev === "two") && (next === "a" ? next2 === "half" || next2 === "quarter" : next === "half" || next === "quarter")) {
    return true;
  }
  return false;
}

function incrementSuffixLength(tokens: readonly NormalizedToken[], joinerIndex: number): number {
  const t1 = tokens[joinerIndex + 1]?.text;
  const t2 = tokens[joinerIndex + 2]?.text;
  if (!t1) return 0;
  if ((t1 === "daal" || t1 === "dal" || t1 === "jod" || t1 === "डाल" || t1 === "जोड़") && (t2 === "do" || t2 === "de" || t2 === "दो")) {
    return 3;
  }
  if (t1 === "daalo" || t1 === "dalo" || t1 === "jodo" || t1 === "डालो" || t1 === "जोड़ो") {
    return 2;
  }
  if (t1 === "add" && (t2 === "karo" || t2 === "kar" || t2 === "do")) {
    return t2 === "kar" && tokens[joinerIndex + 3]?.text === "do" ? 4 : 3;
  }
  if (t1 === "add" && (!t2 || CLAUSE_JOINERS.has(t2) || t2 === "," || t2 === ";")) {
    return 2;
  }
  return 0;
}

export function segmentClauses(tokens: readonly NormalizedToken[]): NormalizedToken[][] {
  const clauses: NormalizedToken[][] = [];
  let current: NormalizedToken[] = [];
  let i = 0;

  while (i < tokens.length) {
    const token = tokens[i];
    if (token.text === "," || token.text === ";") {
      if (current.length) {
        clauses.push(current);
        current = [];
      }
      i += 1;
      continue;
    }

    if (CLAUSE_JOINERS.has(token.text)) {
      if (isProtectedJoiner(tokens, i)) {
        current.push(token);
        i += 1;
        continue;
      }

      if (token.text === "aur" || token.text === "और") {
        const suffixLen = incrementSuffixLength(tokens, i);
        if (suffixLen > 0) {
          for (let k = 0; k < suffixLen; k += 1) {
            current.push(tokens[i + k]);
          }
          i += suffixLen;
          if (i < tokens.length && (CLAUSE_JOINERS.has(tokens[i].text) || tokens[i].text === "," || tokens[i].text === ";")) {
            clauses.push(current);
            current = [];
            i += 1;
          }
          continue;
        }
      }

      if (current.length) {
        clauses.push(current);
        current = [];
      }
      i += 1;
      continue;
    }

    current.push(token);
    i += 1;
  }

  if (current.length) {
    clauses.push(current);
  }
  return clauses;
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
    const next2 = words[i + 2];

    // Spoken price override pattern: "at zero rupees", "at ₹50", "at 50 rs"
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

    // Leading ₹ currency marker: "₹50" (split into "₹" "50" by normalizer)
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

    // "<number> wala/wale/wali/ka"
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
      // "rs 50" / "rs 50 wala"
      if (w === "rs" && next && next2 === undefined) {
        // handled below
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

    // Small attribute qualifier
    if (w === "small" || w === "chhota" || w === "छोटा") {
      selector.attributes = { ...selector.attributes, size: "small" };
      // Preserve "small" in remaining too if part of product name like "Gift Box small",
      // or handle both via selector + phrase. Let's keep word in phrase only if other words exist
      // AND match via selector. Keeping it in remaining breaks nothing when label is "Gift Box small"!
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
  return Boolean(selector.pricePoint || selector.sku || (selector.attributes && Object.keys(selector.attributes).length > 0));
}

function stripLeadingConnectors(words: string[]): string[] {
  const result = [...words];
  while (result.length && (result[0] === "of" || result[0] === "ka" || result[0] === "ke" || result[0] === "ki")) {
    result.shift();
  }
  return result;
}

function stripLeadingAddVerbs(words: string[]): string[] {
  let result = [...words];
  if (result.length >= 2 && (result[0] === "give" || result[0] === "get" || result[0] === "bring") && result[1] === "me") {
    result = result.slice(2);
  } else if (result.length >= 2 && (result[0] === "i") && (result[1] === "want" || result[1] === "need")) {
    result = result.slice(2);
  } else if (result.length >= 2 && (result[0] === "daal" || result[0] === "de") && (result[1] === "do" || result[1] === "dena")) {
    result = result.slice(2);
  } else if (result.length >= 1 && LEADING_ADD_VERBS.has(result[0])) {
    result = result.slice(1);
  }
  return result;
}

interface QtyUnitSpan {
  start: number;
  end: number;
  quantity: ParsedNumberResult;
  unit?: string;
}

function findQuantityUnitSpans(words: readonly string[]): QtyUnitSpan[] {
  const spans: QtyUnitSpan[] = [];
  let i = 0;
  while (i < words.length) {
    const num = matchNumberAt(words, i);
    if (num) {
      let end = i + num.consumed;
      const maybeUnit = end < words.length ? parseUnitToken(words[end]) : undefined;
      if (maybeUnit) end += 1;
      spans.push({ start: i, end, quantity: num.result, unit: maybeUnit });
      i = end;
      continue;
    }
    i += 1;
  }
  return spans;
}

function parseSingleClause(clauseIndex: number, rawTokens: readonly NormalizedToken[]): ParsedClause {
  const tokens = stripEdgeCourtesy(rawTokens);
  const words = tokens.map((t) => t.text);
  const joined = words.join(" ");

  if (!words.length) {
    return { kind: "REJECT", clauseIndex, raw: joined, intent: "NO_ACTION", reasonCode: "NO_ACTION" };
  }

  // Standalone greeting / non-commerce check
  if (GREETING_PATTERNS.some((p) => p.test(joined)) && !words.some((w) => isNumberToken(w) || Boolean(parseUnitToken(w)))) {
    return { kind: "REJECT", clauseIndex, raw: joined, intent: "NO_ACTION", reasonCode: "NO_ACTION" };
  }

  // Out-of-scope payment or checkout commit commands
  if (OUT_OF_SCOPE_PHRASES.some((pattern) => pattern.test(joined))) {
    return { kind: "REJECT", clauseIndex, raw: joined, intent: "UNSUPPORTED", reasonCode: "UNSUPPORTED_CLAUSE" };
  }

  // Standalone UNDO
  if (
    joined === "undo" ||
    joined === "undo last" ||
    joined === "pichla hatao" ||
    joined === "पिछला हटाओ" ||
    joined === "last hatao" ||
    joined === "pichhla hatao"
  ) {
    return { kind: "UNDO", clauseIndex, raw: joined };
  }

  // Standalone DISCARD_PENDING
  if (
    joined === "discard pending" ||
    joined === "discard" ||
    joined === "cancel pending" ||
    joined === "clear pending" ||
    joined === "chhodo" ||
    joined === "छोड़ो" ||
    joined === "rehne do" ||
    joined === "रहने दो"
  ) {
    return { kind: "DISCARD_PENDING", clauseIndex, raw: joined };
  }

  // Standalone PREPARE_CHECKOUT
  if (
    joined === "bill banao" ||
    joined === "bill bana do" ||
    joined === "bill banaiye" ||
    joined === "generate bill" ||
    joined === "prepare bill" ||
    joined === "prepare checkout" ||
    joined === "review bill" ||
    joined === "make bill" ||
    joined === "बिल बनाओ" ||
    joined === "बिल बना दो"
  ) {
    return { kind: "PREPARE_CHECKOUT", clauseIndex, raw: joined };
  }

  // Explicit command negation (e.g. "do not add two samose", "samosa mat daalo")
  if (
    words[0] === "do" && words[1] === "not" ||
    words[0] === "dont" ||
    words[0] === "don't" ||
    words.includes("mat") ||
    words.includes("मत") ||
    words[0] === "no"
  ) {
    return { kind: "REJECT", clauseIndex, raw: joined, intent: "NO_ACTION", reasonCode: "UNSUPPORTED_CLAUSE" };
  }

  // REMOVE_ITEM: "remove X", "delete X", "X hatao", "X हटाओ", "X hata do"
  if (words[0] === "remove" || words[0] === "delete" || words[0] === "hatao" || words[0] === "हटाओ") {
    const rest = words.slice(1);
    const { remaining, selector } = extractQualifiers(rest);
    const phrase = remaining.join(" ").trim();
    if (!phrase || (remaining.length === 1 && isNumberToken(remaining[0]))) {
      return { kind: "REJECT", clauseIndex, raw: joined, intent: "REMOVE_ITEM", reasonCode: "AMBIGUOUS_TARGET" };
    }
    return {
      kind: "REMOVE_ITEM",
      clauseIndex,
      raw: joined,
      phrase,
      selector: hasSelector(selector) ? selector : undefined,
    };
  }
  if (
    words[words.length - 1] === "hatao" ||
    words[words.length - 1] === "हटाओ" ||
    (words.length >= 2 && (words[words.length - 2] === "hata" || words[words.length - 2] === "nikal") && words[words.length - 1] === "do")
  ) {
    const cut = words[words.length - 1] === "do" ? 2 : 1;
    const rest = words.slice(0, words.length - cut);
    const { remaining, selector } = extractQualifiers(rest);
    const phrase = remaining.join(" ").trim();
    if (!phrase || (remaining.length === 1 && isNumberToken(remaining[0]))) {
      return { kind: "REJECT", clauseIndex, raw: joined, intent: "REMOVE_ITEM", reasonCode: "AMBIGUOUS_TARGET" };
    }
    return {
      kind: "REMOVE_ITEM",
      clauseIndex,
      raw: joined,
      phrase,
      selector: hasSelector(selector) ? selector : undefined,
    };
  }

  // SET_QUANTITY: "... kar do" / "... kar de" / "... karde" / "set X to Q" / "change X to Q"
  const endsWithKarDo =
    (words.length >= 2 && words[words.length - 2] === "kar" && (words[words.length - 1] === "do" || words[words.length - 1] === "de")) ||
    (words.length >= 2 && words[words.length - 2] === "कर" && (words[words.length - 1] === "दो" || words[words.length - 1] === "दे")) ||
    words[words.length - 1] === "kardo" ||
    words[words.length - 1] === "karde";

  if (endsWithKarDo) {
    const cut = words[words.length - 1] === "kardo" || words[words.length - 1] === "karde" ? 1 : 2;
    const body = words.slice(0, words.length - cut);
    const { remaining, selector } = extractQualifiers(body);
    const nahiIndex = remaining.findIndex((w) => w === "nahi" || w === "नहीं");

    if (nahiIndex >= 0) {
      const beforeNahi = remaining.slice(0, nahiIndex);
      const afterNahi = remaining.slice(nahiIndex + 1);
      const beforeSpans = findQuantityUnitSpans(beforeNahi);
      const afterSpans = findQuantityUnitSpans(afterNahi);
      if (beforeSpans.length >= 1 && afterSpans.length >= 1) {
        const oldSpan = beforeSpans[beforeSpans.length - 1];
        const newSpan = afterSpans[0];
        const phraseWords = beforeNahi.slice(0, oldSpan.start).concat(beforeNahi.slice(oldSpan.end));
        return {
          kind: "SET_QUANTITY",
          clauseIndex,
          raw: joined,
          phrase: phraseWords.join(" ").trim(),
          oldQuantity: oldSpan.quantity,
          oldUnit: oldSpan.unit,
          quantity: newSpan.quantity,
          unit: newSpan.unit,
          selector: hasSelector(selector) ? selector : undefined,
        };
      }
    }

    const spans = findQuantityUnitSpans(remaining);
    if (spans.length >= 1) {
      const newSpan = spans[spans.length - 1];
      const phraseWords = remaining.slice(0, newSpan.start).concat(remaining.slice(newSpan.end));
      return {
        kind: "SET_QUANTITY",
        clauseIndex,
        raw: joined,
        phrase: phraseWords.join(" ").trim(),
        quantity: newSpan.quantity,
        unit: newSpan.unit,
        selector: hasSelector(selector) ? selector : undefined,
      };
    }

    return { kind: "REJECT", clauseIndex, raw: joined, intent: "SET_QUANTITY", reasonCode: "INVALID_QUANTITY" };
  }

  if ((words[0] === "set" || words[0] === "change" || words[0] === "make") && words.includes("to")) {
    const toIndex = words.indexOf("to");
    const targetWords = words.slice(1, toIndex);
    const qtyWords = words.slice(toIndex + 1);
    const { remaining, selector } = extractQualifiers(targetWords);
    const spans = findQuantityUnitSpans(qtyWords);
    if (spans.length === 1) {
      return {
        kind: "SET_QUANTITY",
        clauseIndex,
        raw: joined,
        phrase: remaining.join(" ").trim(),
        quantity: spans[0].quantity,
        unit: spans[0].unit,
        selector: hasSelector(selector) ? selector : undefined,
      };
    }
    return { kind: "REJECT", clauseIndex, raw: joined, intent: "SET_QUANTITY", reasonCode: "INVALID_QUANTITY" };
  }

  // INCREMENT_QUANTITY: "... aur daal do" / "... aur daalo" / "... aur add karo" / "... aur add"
  let incrementCut = 0;
  for (let idx = 0; idx < words.length; idx += 1) {
    if (words[idx] === "aur" || words[idx] === "और") {
      const t1 = words[idx + 1];
      const t2 = words[idx + 2];
      if ((t1 === "daal" || t1 === "dal" || t1 === "jod" || t1 === "डाल" || t1 === "जोड़") && (t2 === "do" || t2 === "de" || t2 === "दो") && idx + 3 === words.length) {
        incrementCut = 3;
        break;
      }
      if ((t1 === "daalo" || t1 === "dalo" || t1 === "jodo" || t1 === "डालो" || t1 === "जोड़ो" || t1 === "add") && idx + 2 === words.length) {
        incrementCut = 2;
        break;
      }
      if (t1 === "add" && (t2 === "karo" || t2 === "do") && idx + 3 === words.length) {
        incrementCut = 3;
        break;
      }
    }
  }
  if (incrementCut > 0) {
    const body = words.slice(0, words.length - incrementCut);
    const { remaining, selector } = extractQualifiers(body);
    const spans = findQuantityUnitSpans(remaining);
    if (spans.length >= 1) {
      const span = spans[0];
      const phraseWords = stripLeadingConnectors(remaining.slice(0, span.start).concat(remaining.slice(span.end)));
      return {
        kind: "INCREMENT_QUANTITY",
        clauseIndex,
        raw: joined,
        phrase: phraseWords.join(" ").trim(),
        quantity: span.quantity,
        unit: span.unit,
        selector: hasSelector(selector) ? selector : undefined,
      };
    }
    return { kind: "REJECT", clauseIndex, raw: joined, intent: "INCREMENT_QUANTITY", reasonCode: "INVALID_QUANTITY" };
  }

  // ADD_ITEM / RESOLVE_VARIANT
  const bodyWords = stripLeadingAddVerbs(words);
  const { remaining, selector, spokenPriceMinor } = extractQualifiers(bodyWords);
  const spans = findQuantityUnitSpans(remaining);

  // Pure qualifier with no product words and no quantity (e.g. "pachaas wala", "₹50")
  if (spans.length === 0 && remaining.length === 0 && hasSelector(selector)) {
    return {
      kind: "RESOLVE_VARIANT",
      clauseIndex,
      raw: joined,
      selector,
    };
  }

  if (spans.length === 0) {
    const phrase = stripLeadingConnectors(remaining).join(" ").trim();
    if (!phrase) {
      return { kind: "REJECT", clauseIndex, raw: joined, intent: "NO_ACTION", reasonCode: "NO_ACTION" };
    }
    return {
      kind: "ADD_ITEM",
      clauseIndex,
      raw: joined,
      phrase,
      selector: hasSelector(selector) ? selector : undefined,
      spokenPriceMinor,
    };
  }

  if (spans.length > 1) {
    return { kind: "REJECT", clauseIndex, raw: joined, intent: "ADD_ITEM", reasonCode: "UNSUPPORTED_CLAUSE" };
  }

  const qtySpan = spans[0];
  const beforeQty = remaining.slice(0, qtySpan.start);
  const afterQty = stripLeadingConnectors(remaining.slice(qtySpan.end));
  let phraseWords = beforeQty.concat(afterQty);
  let unit = qtySpan.unit;

  // Support "<qty> <product> <unit>" ordering such as "two detergent packets" or "Kaju Katli 500 gram".
  if (!unit && phraseWords.length >= 2) {
    const trailingUnit = parseUnitToken(phraseWords[phraseWords.length - 1]);
    if (trailingUnit) {
      unit = trailingUnit;
      phraseWords = phraseWords.slice(0, -1);
    }
  }

  const phrase = phraseWords.join(" ").trim();

  if (!phrase) {
    return { kind: "REJECT", clauseIndex, raw: joined, intent: "ADD_ITEM", reasonCode: "NO_ACTION" };
  }

  return {
    kind: "ADD_ITEM",
    clauseIndex,
    raw: joined,
    phrase,
    quantity: qtySpan.quantity,
    unit,
    selector: hasSelector(selector) ? selector : undefined,
    spokenPriceMinor,
  };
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
  const rawClauses = segmentClauses(normalized.tokens);

  if (rawClauses.length === 0) {
    return {
      normalizedText: normalized.normalized,
      clauses: [{ kind: "REJECT", clauseIndex: 0, raw: text, intent: "NO_ACTION", reasonCode: "NO_ACTION" }],
      tooManyClauses: false,
    };
  }

  if (rawClauses.length > MAX_COMMAND_CLAUSES) {
    return {
      normalizedText: normalized.normalized,
      clauses: [],
      tooManyClauses: true,
    };
  }

  const clauses = rawClauses.map((clauseTokens, index) => parseSingleClause(index, clauseTokens));
  return { normalizedText: normalized.normalized, clauses, tooManyClauses: false };
}
