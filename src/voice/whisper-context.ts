import type { CatalogueEntry } from "../application/repositories";

export interface WhisperContextVocabulary {
  initialPrompt: string;
  hotwords: string;
}

const FRACTIONAL_NUMERAL_WORDS = [
  "सवा",
  "साढ़े",
  "पौने",
  "डेढ़",
  "ढाई",
  "आधा",
  "चौथाई",
  "सौ",
  "हजार",
];

const MEASUREMENT_UNIT_WORDS = ["ग्राम", "किलो", "लीटर", "पीस", "पैकेट", "बॉक्स"];

const BILLING_ACTION_WORDS = [
  "डाल दो",
  "निकाल दो",
  "हटा दो",
  "कम कर दो",
  "बढ़ा दो",
  "कर दो",
  "बिल बना दो",
];

/**
 * Dynamically extracts bounded Whisper contextual prompt and hotwords from ANY store's
 * active catalogue plus core Hindi fractional/unit/billing vocabulary.
 * Does not hardcode Sweet House products and omits synthetic sample quantities.
 */
export function buildWhisperContextVocabulary(
  catalogue: readonly CatalogueEntry[],
  maxChars = 360,
): WhisperContextVocabulary {
  const hindiAliases: string[] = [];
  const latinNames: string[] = [];
  const seenHindi = new Set<string>();
  const seenLatin = new Set<string>();

  for (const entry of catalogue) {
    const label = entry.label.trim();
    const name = entry.name.trim();
    for (const candidate of [name, label]) {
      const k = candidate.toLowerCase();
      if (candidate && !seenLatin.has(k)) {
        seenLatin.add(k);
        latinNames.push(candidate);
      }
    }
    for (const a of entry.aliases) {
      const alias = a.alias.trim();
      if (!alias) continue;
      if (/[\u0900-\u097F]/u.test(alias)) {
        if (!seenHindi.has(alias)) {
          seenHindi.add(alias);
          hindiAliases.push(alias);
        }
      } else {
        const k = alias.toLowerCase();
        if (!seenLatin.has(k)) {
          seenLatin.add(k);
          latinNames.push(alias);
        }
      }
    }
  }

  // Interleave numerical vocabulary, Devanagari product aliases, units, verbs, and Latin names
  // within strict token/character caps without adding specific example numbers (e.g. never "750").
  const orderedTokens: string[] = [
    ...FRACTIONAL_NUMERAL_WORDS,
    ...hindiAliases.slice(0, 14),
    ...MEASUREMENT_UNIT_WORDS,
    ...BILLING_ACTION_WORDS,
    ...latinNames.slice(0, 14),
  ];

  const promptParts: string[] = [];
  let promptLen = 0;
  for (const tok of orderedTokens) {
    const nextLen = promptLen + (promptParts.length > 0 ? 2 : 0) + tok.length;
    if (nextLen > maxChars) break;
    promptParts.push(tok);
    promptLen = nextLen;
  }

  const hotwordItems = [
    ...FRACTIONAL_NUMERAL_WORDS.slice(0, 7),
    ...hindiAliases.slice(0, 12),
    ...latinNames.slice(0, 10),
    "डाल दो",
    "निकाल दो",
    "हटा दो",
    "बिल बना दो",
  ];
  const hotParts: string[] = [];
  let hotLen = 0;
  for (const hw of hotwordItems) {
    const nextLen = hotLen + (hotParts.length > 0 ? 2 : 0) + hw.length;
    if (nextLen > maxChars) break;
    hotParts.push(hw);
    hotLen = nextLen;
  }

  return {
    initialPrompt: promptParts.join(", "),
    hotwords: hotParts.join(", "),
  };
}

/**
 * Compact catalogue-name prompt for Local Faster Whisper decoding.
 * Sends active store product names and Hindi aliases without sample quantities.
 */
export function buildWhisperCataloguePrompt(
  catalogue: readonly CatalogueEntry[],
  maxChars = 160,
): string {
  const hindiAliases: string[] = [];
  const latinNames: string[] = [];
  const seenHindi = new Set<string>();
  const seenLatin = new Set<string>();

  for (const entry of catalogue) {
    for (const a of entry.aliases) {
      const alias = a.alias.trim();
      if (!alias) continue;
      if (/[\u0900-\u097F]/u.test(alias)) {
        if (!seenHindi.has(alias)) {
          seenHindi.add(alias);
          hindiAliases.push(alias);
        }
      } else {
        const key = alias.toLowerCase();
        if (!seenLatin.has(key)) {
          seenLatin.add(key);
          latinNames.push(alias);
        }
      }
    }
    for (const candidate of [entry.label.trim(), entry.name.trim()]) {
      const key = candidate.toLowerCase();
      if (candidate && !seenLatin.has(key)) {
        seenLatin.add(key);
        latinNames.push(candidate);
      }
    }
  }

  const parts: string[] = [];
  let len = 0;
  for (const item of [...hindiAliases, ...latinNames]) {
    const nextLen = len + (parts.length > 0 ? 2 : 0) + item.length;
    if (nextLen > maxChars) continue;
    parts.push(item);
    len = nextLen;
  }
  return parts.join(", ");
}
