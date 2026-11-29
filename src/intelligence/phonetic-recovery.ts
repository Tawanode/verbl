import type { CatalogueEntry } from "../application/repositories";
import { entryExactKeys } from "./catalogue-matcher";
import {
  canonicalCrossScriptKey,
  normalizeCatalogueKey,
  normalizeCommand,
} from "./normalizer";
import { isNumberToken } from "./numbers";
import { parseUnitToken } from "./units";

const NUMERIC_PREFIX_TRIGGER = new Set([
  "100",
  "200",
  "300",
  "400",
  "500",
  "600",
  "700",
  "800",
  "900",
  "1000",
  "2000",
  "3000",
  "सौ",
  "सो",
  "sau",
  "hundred",
  "हजार",
  "हज़ार",
  "hazaar",
  "thousand",
]);

// Acoustic near-misses strictly separated by fractional category — NEVER cross-map साढ़े <-> सवा.
const MODIFIER_PHONETIC_MAP: Record<string, string> = {
  "शादे": "साढ़े",
  "शाधे": "साढ़े",
  "शदे": "साढ़े",
  "साधे": "साढ़े",
  "सधे": "साढ़े",
  "सढे": "साढ़े",
  "शडे": "साढ़े",
  "साथे": "साढ़े",
  "सादे": "साढ़े",
  "सार्धे": "साढ़े",
  "शार्धे": "साढ़े",
  sardhe: "sadhe",
  shade: "sadhe",
  sadhey: "sadhe",
  shave: "sadhe",
  "शवा": "सवा",
  "सबा": "सवा",
  "सावा": "सवा",
  shava: "sawa",
  "पोने": "पौने",
  "भोने": "पौने",
  "पोनै": "पौने",
  "पहुने": "पौने",
  "पहुनें": "पौने",
  "पाउने": "पौने",
  "पाने": "पौने",
  "देढ": "डेढ़",
  "देढ़": "डेढ़",
  "ढेढ": "डेढ़",
};

const VERB_STEM_PHONETIC_MAP: Record<string, string> = {
  "ताल": "डाल",
  "टाल": "डाल",
  "ढाल": "डाल",
  "दाल": "डाल",
  taal: "daal",
};

const VERB_AUX_FOLLOWERS = new Set(["दो", "दे", "देना", "दीजिए", "दीजिये", "लो", "ले", "do", "de", "dena", "dijiye"]);
const QUANTITY_FOLLOWERS = new Set([
  "एक",
  "दो",
  "डो",
  "तीन",
  "चार",
  "पांच",
  "पाँच",
  "छह",
  "सात",
  "साथ",
  "आठ",
  "आट",
  "नौ",
  "ek",
  "do",
  "teen",
  "chaar",
  "char",
  "paanch",
  "saat",
  "aath",
  "nau",
]);

/**
 * Normalizes Devanagari/Roman phonetic skeletons across common Hindi ASR confusions
 * (e.g. retroflex/liquid r↔l "कत्री"↔"कतली", halant schwa drop, sh↔s, aspirated/unaspirated pairs).
 * Preserves Roman vowel spellings (e.g. "katlee") so genuine Roman typos remain fuzzy-matched.
 */
export function phoneticSkeleton(input: string): string {
  const hasDevanagari = /[\u0900-\u097F]/u.test(input);
  const key = canonicalCrossScriptKey(input);
  let skel = key
    .replace(/\b(ki|ke|ka)\b/g, " ")
    .replace(/sh/g, "s")
    .replace(/bh/g, "b")
    .replace(/ph/g, "p")
    .replace(/th/g, "t")
    .replace(/dh/g, "d")
    .replace(/kh/g, "k")
    .replace(/gh/g, "g")
    .replace(/jh/g, "j")
    .replace(/chh/g, "c")
    .replace(/ch/g, "c")
    .replace(/r/g, "l")
    .replace(/(.)\1+/g, "$1");

  if (hasDevanagari) {
    // Fold medial Hindi schwa before liquids/stops ("katali" ↔ "katri" -> "katl...")
    skel = skel
      .replace(/([bcdfgjklmnpqrstvwxz])a([lmn])/g, "$1$2")
      .replace(/[aeiou]/g, (v) => (v === "e" || v === "i" ? "i" : v === "o" || v === "u" ? "u" : "a"));
  }

  return skel.replace(/\s+/g, " ").trim();
}

function buildCatalogueEntryTokens(catalogue: readonly CatalogueEntry[]): Set<string> {
  const words = new Set<string>();
  for (const entry of catalogue) {
    for (const key of entryExactKeys(entry)) {
      for (const w of key.split(/\s+/)) {
        if (w) words.add(w);
      }
    }
  }
  return words;
}

function hasNumericModifierContext(tokens: readonly string[], idx: number): boolean {
  const next = tokens[idx + 1];
  if (!next) return false;
  if (NUMERIC_PREFIX_TRIGGER.has(next)) return true;
  if (QUANTITY_FOLLOWERS.has(next)) {
    if (next === "साथ" || next === "डो" || next === "आट") {
      const next2 = tokens[idx + 2];
      return Boolean(next2 && (NUMERIC_PREFIX_TRIGGER.has(next2) || parseUnitToken(next2)));
    }
    return true;
  }
  if (isNumberToken(next)) {
    const next2 = tokens[idx + 2];
    if (next2 && Boolean(parseUnitToken(next2))) return true;
    if (/^\d{3,5}$/.test(next) && Number(next) % 100 === 0) return true;
  }
  return Boolean(parseUnitToken(next));
}

function applyCardinalPass(
  toks: readonly string[],
  catalogueTokens: ReadonlySet<string>,
): { out: string[]; changed: boolean } {
  let changed = false;
  const out = toks.map((tok, i) => {
    const prev = i > 0 ? toks[i - 1] : undefined;
    const next = toks[i + 1];
    if (
      tok === "साथ" &&
      next &&
      (NUMERIC_PREFIX_TRIGGER.has(next) || (prev && prev in MODIFIER_PHONETIC_MAP))
    ) {
      changed = true;
      return "सात";
    }
    if (tok === "डो" && next && !catalogueTokens.has(tok) && (NUMERIC_PREFIX_TRIGGER.has(next) || parseUnitToken(next) || catalogueTokens.has(next))) {
      changed = true;
      return "दो";
    }
    if (tok === "आट" && next && (NUMERIC_PREFIX_TRIGGER.has(next) || parseUnitToken(next))) {
      changed = true;
      return "आठ";
    }
    return tok;
  });
  return { out, changed };
}

function findPhoneticCatalogueReplacement(
  tokens: readonly string[],
  catalogue: readonly CatalogueEntry[],
): string[][] {
  if (catalogue.length === 0) return [];
  const hasDevanagariInput = tokens.some((t) => /[\u0900-\u097F]/u.test(t));
  const skeletonIndex = new Map<string, string[]>();
  for (const entry of catalogue) {
    const devAliases = entry.aliases.map((a) => a.alias).filter((a) => /[\u0900-\u097F]/u.test(a));
    const otherAliases = entry.aliases.map((a) => a.alias).filter((a) => !/[\u0900-\u097F]/u.test(a));
    const candidateNames = hasDevanagariInput
      ? [...devAliases, entry.name, entry.label, ...otherAliases]
      : [entry.name, entry.label, ...otherAliases, ...devAliases];
    for (const rawName of candidateNames) {
      const skel = phoneticSkeleton(rawName);
      if (!skel || skel.length < 3) continue;
      const list = skeletonIndex.get(skel) ?? [];
      const canonical = normalizeCatalogueKey(rawName);
      if (!list.includes(canonical)) {
        list.push(canonical);
        skeletonIndex.set(skel, list);
      }
    }
  }

  const out: string[][] = [];
  // Scan contiguous 1..3 token spans that aren't numbers/units/verbs and test phonetic skeleton against catalogue
  for (let start = 0; start < tokens.length; start += 1) {
    for (let len = 3; len >= 1; len -= 1) {
      if (start + len > tokens.length) continue;
      const slice = tokens.slice(start, start + len);
      if (slice.some((w) => isNumberToken(w) || Boolean(parseUnitToken(w)) || VERB_AUX_FOLLOWERS.has(w))) {
        continue;
      }
      const phrase = slice.join(" ");
      const skel = phoneticSkeleton(phrase);
      const matches = skeletonIndex.get(skel);
      if (matches && matches.length > 0 && matches[0] !== normalizeCatalogueKey(phrase)) {
        const repTokens = matches[0].split(" ").filter(Boolean);
        out.push([...tokens.slice(0, start), ...repTokens, ...tokens.slice(start + len)]);
        return out;
      }
    }
  }
  return out;
}

const CHECKOUT_CONVERSATIONAL_NOISE = new Set([
  "चलो",
  "चड़ो",
  "चडो",
  "अब",
  "आप",
  "अच्छा",
  "ठीक",
  "है",
  "भाई",
  "जी",
  "अरे",
  "यार",
  "तो",
  "chalo",
  "ab",
  "aap",
  "ok",
  "okay",
]);

const CHECKOUT_NOUN_NEAR_MISSES = new Set(["बेल", "बिल", "bill", "bell", "bil"]);
const CHECKOUT_VERB_TAILS = new Set(["बना", "कर", "निकाल", "bana", "banao", "banade", "banado", "kar", "kardo", "karde"]);
const CHECKOUT_AUX_TAILS = new Set(["दो", "दे", "दें", "देना", "ओ", "दीजिए", "दीजिये", "do", "de", "dena"]);

/**
 * Returns true when tokens express a probable malformed checkout request (e.g.
 * "चलो आप बेल बनादो") AND no item/alias in the active store catalogue uses that word
 * (preserving genuine products like "बेल फल").
 */
export function hasCheckoutPhoneticEvidence(
  rawText: string,
  catalogue: readonly CatalogueEntry[],
): boolean {
  const { tokens } = normalizeCommand(rawText);
  if (tokens.length === 0) return false;
  const words = tokens.map((t) => t.text);
  const hasStandaloneNumOrUnit = words.some((w, i) => {
    const afterVerb =
      i > 0 && CHECKOUT_VERB_TAILS.has(words[i - 1]) && CHECKOUT_AUX_TAILS.has(w);
    return !afterVerb && (isNumberToken(w) || Boolean(parseUnitToken(w)));
  });
  if (hasStandaloneNumOrUnit) return false;

  const catalogueWords = buildCatalogueEntryTokens(catalogue);
  const meaningful = words.filter((w) => !CHECKOUT_CONVERSATIONAL_NOISE.has(w));
  if (meaningful.length < 2 || meaningful.length > 4) return false;

  const noun = meaningful[0];
  if (!CHECKOUT_NOUN_NEAR_MISSES.has(noun)) return false;
  if (noun !== "बिल" && noun !== "bill" && catalogueWords.has(noun)) return false;

  const verb = meaningful[1];
  const rest = meaningful.slice(2);
  if (!CHECKOUT_VERB_TAILS.has(verb)) return false;
  return rest.every((w) => CHECKOUT_AUX_TAILS.has(w));
}

/**
 * Generates bounded, context-aware phonetic recovery candidates ONLY within valid
 * numerical/verb/checkout/catalogue slots. Never replaces unrelated product names globally.
 */
export function generatePhoneticRecoveryCandidates(
  rawText: string,
  catalogue: readonly CatalogueEntry[],
): string[] {
  const normalized = normalizeCommand(rawText);
  const tokens = normalized.tokens.map((t) => t.text);
  if (tokens.length === 0) return [];

  if (hasCheckoutPhoneticEvidence(rawText, catalogue)) {
    return ["बिल बना दो"];
  }

  const catalogueTokens = buildCatalogueEntryTokens(catalogue);
  const modifiedVariants: string[][] = [];

  // Build multi-error bounded passes: modifier + cardinal + verb + catalogue phonetic skeleton
  let modifierChanged = false;
  const modPass = tokens.map((tok, i) => {
    const replacement = MODIFIER_PHONETIC_MAP[tok];
    if (replacement && !catalogueTokens.has(tok) && hasNumericModifierContext(tokens, i)) {
      modifierChanged = true;
      return replacement;
    }
    return tok;
  });

  const applyVerbPass = (toks: readonly string[]): { out: string[]; changed: boolean } => {
    let verbChanged = false;
    const out = toks.map((tok, i) => {
      const rep = VERB_STEM_PHONETIC_MAP[tok];
      const next = toks[i + 1];
      if (rep && next && VERB_AUX_FOLLOWERS.has(next) && !catalogueTokens.has(tok)) {
        verbChanged = true;
        return rep;
      }
      return tok;
    });
    return { out, changed: verbChanged };
  };

  if (modifierChanged) {
    const modCard = applyCardinalPass(modPass, catalogueTokens);
    const modCardVerb = applyVerbPass(modCard.out);
    if (modCardVerb.changed) modifiedVariants.push(modCardVerb.out);
    if (modCard.changed) modifiedVariants.push(modCard.out);
    const combined = applyVerbPass(modPass);
    if (combined.changed) modifiedVariants.push(combined.out);
    modifiedVariants.push(modPass);
  }
  const cardOnly = applyCardinalPass(tokens, catalogueTokens);
  if (cardOnly.changed) {
    const cardVerb = applyVerbPass(cardOnly.out);
    if (cardVerb.changed) modifiedVariants.push(cardVerb.out);
    modifiedVariants.push(cardOnly.out);
  }
  const verbOnly = applyVerbPass(tokens);
  if (verbOnly.changed) {
    modifiedVariants.push(verbOnly.out);
  }
  modifiedVariants.push([...tokens]);

  // Apply dynamic live-catalogue phonetic skeleton matching (e.g. "काजू कत्री" -> "काजू कतली")
  const origJoined = tokens.join(" ");
  const candidateStrings = new Set<string>();
  for (const variant of modifiedVariants) {
    for (const prodFixed of findPhoneticCatalogueReplacement(variant, catalogue)) {
      const fixedStr = prodFixed.join(" ");
      if (fixedStr !== origJoined) {
        candidateStrings.add(fixedStr);
      }
    }
    const s = variant.join(" ");
    if (s !== origJoined) {
      candidateStrings.add(s);
    }
  }

  return [...candidateStrings].slice(0, 10);
}
