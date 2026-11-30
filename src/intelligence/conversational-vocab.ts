/**
 * Shared bounded multilingual vocabulary & phrase-level normalization helpers.
 *
 * Strictly pattern-scoped: never globally replaces Hindi grammatical words (e.g. "इस", "द", "कम", "हाँ")
 * and never alters extracted customer names or arbitrary product phrases.
 */

const BOUNDED_DEVANAGARI_ENGLISH_TOTAL_QUERIES = new Set([
  "व्हाट इस द टोटल",
  "व्हाट इज द टोटल",
  "व्हाट इज़ द टोटल",
  "व्हाट इस टोटल",
  "व्हाट इज टोटल",
  "व्हाट इज़ टोटल",
  "व्हाट्स द टोटल",
  "व्हाट्स टोटल",
  "टेल मी द टोटल",
  "टेल मी टोटल",
  "हाउ मच इस द टोटल",
  "हाउ मच इज द टोटल",
  "हाउ मच इज़ द टोटल",
  "टोटल अमाउंट",
  "टोटल कितना है",
  "टोटल कितना हुआ",
]);

/**
 * Normalizes clean total-query utterances across English, Hindi, and Devanagari-transcribed English
 * into canonical forms without touching product or contextual words elsewhere.
 */
export function normalizeBoundedTotalQuery(cleanQuery: string): string {
  const trimmed = cleanQuery.trim();
  if (BOUNDED_DEVANAGARI_ENGLISH_TOTAL_QUERIES.has(trimmed)) {
    if (trimmed === "टोटल कितना है" || trimmed === "टोटल कितना हुआ") {
      return trimmed;
    }
    if (trimmed === "टोटल अमाउंट") {
      return "total amount";
    }
    if (trimmed.startsWith("टेल मी")) {
      return "tell me the total";
    }
    if (trimmed.startsWith("हाउ मच")) {
      return "how much is the total";
    }
    return "what is the total";
  }
  return trimmed;
}

/**
 * Strips leading English/Devanagari definite article ("the" / "द") ONLY within explicit
 * transformation/query verb templates (e.g. "make the Kaju Katli half" / "मेक द काजू कतली हाफ").
 */
export function stripBoundedLeadingArticle(tokens: readonly string[]): string[] {
  if (tokens.length > 0 && (tokens[0] === "the" || tokens[0] === "द")) {
    return tokens.slice(1);
  }
  return [...tokens];
}

/**
 * Normalizes bounded English/Devanagari-English checkout phrases at phrase boundaries while keeping
 * customer name payloads and uncertain mixed settlement confirmations intact.
 */
export function normalizeBoundedCheckoutPhrase(clean: string): string {
  return clean
    .replace(/\bconfirm\s+the\s+sale\b/gi, "confirm sale")
    .replace(/^क[ंन]्?[फफ़]र्म\s+(?:द\s+)?(?:सेल|बिल|ऑर्डर|पेमेंट)$/u, (m) => {
      if (m.includes("बिल")) return "बिल कन्फर्म कर दो";
      return "कंफर्म सेल";
    })
    .replace(/^(?:बिल|सेल)\s+क[ंन]्?[फफ़]र्म(?:\s*(?:कर\s*दो|करो|कीजिए))?$/u, (m) =>
      m.startsWith("बिल") ? "बिल कन्फर्म कर दो" : "सेल कन्फर्म कर दो",
    )
    .replace(/^फाइनलाइ[जज़]\s+(?:द\s+)?(?:बिल|सेल)$/u, "finalize the bill");
}
