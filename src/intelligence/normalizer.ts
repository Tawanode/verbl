const DEVANAGARI_DIGITS: Record<string, string> = {
  "०": "0",
  "१": "1",
  "२": "2",
  "३": "3",
  "४": "4",
  "५": "5",
  "६": "6",
  "७": "7",
  "८": "8",
  "९": "9",
};

const COURTESY_WORDS = new Set([
  "please",
  "pls",
  "plz",
  "kindly",
  "bhai",
  "bhaiya",
  "ji",
  "sir",
  "madam",
]);

export interface NormalizedToken {
  text: string;
  original: string;
  start: number;
  end: number;
}

export interface NormalizedInput {
  original: string;
  normalized: string;
  tokens: NormalizedToken[];
}

export function convertDevanagariDigits(input: string): string {
  return input.replace(/[०-९]/g, (digit) => DEVANAGARI_DIGITS[digit] ?? digit);
}

/**
 * Normalizes Latin/Devanagari billing text for deterministic matching while
 * preserving decimals, hyphens inside product names, currency signs, and
 * negative signs on quantities.
 */
export function normalizeText(input: string): string {
  const nfkc = input.normalize("NFKC");
  const asciiDigits = convertDevanagariDigits(nfkc);
  // Preserve comma/semicolon as explicit clause separators surrounded by spaces.
  const separated = asciiDigits
    .replace(/([,;])/g, " $1 ")
    .replace(/₹/g, " ₹ ")
    .replace(/[!?\u0964"'()[\]{}]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Case-fold Latin runs without altering Devanagari codepoints.
  return separated.replace(/[A-Z]+/g, (segment) => segment.toLowerCase());
}

export function normalizeCatalogueKey(input: string): string {
  return convertDevanagariDigits(input.normalize("NFKC"))
    .replace(/₹/g, " ₹ ")
    .replace(/[-_/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[A-Z]+/g, (segment) => segment.toLowerCase());
}

export function tokenize(normalized: string): NormalizedToken[] {
  const tokens: NormalizedToken[] = [];
  const pattern = /[^\s]+/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(normalized)) !== null) {
    tokens.push({
      text: match[0],
      original: match[0],
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return tokens;
}

export function stripEdgeCourtesy(tokens: readonly NormalizedToken[]): NormalizedToken[] {
  let start = 0;
  let end = tokens.length;
  while (start < end && COURTESY_WORDS.has(tokens[start].text)) {
    start += 1;
  }
  while (end > start && COURTESY_WORDS.has(tokens[end - 1].text)) {
    end -= 1;
  }
  return tokens.slice(start, end);
}

export function normalizeCommand(input: string): NormalizedInput {
  const normalized = normalizeText(input);
  const tokens = tokenize(normalized);
  return { original: input, normalized, tokens };
}
