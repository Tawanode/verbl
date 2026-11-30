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

const NUKTA_PRECOMPOSED: Record<string, string> = {
  "क़": "क",
  "ख़": "ख",
  "ग़": "ग",
  "ज़": "ज",
  "ड़": "ड",
  "ढ़": "ढ",
  "फ़": "फ",
  "य़": "य",
  "ऱ": "र",
  "ऴ": "ळ",
  "ऩ": "न",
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
  "zara",
  "jara",
  "kripya",
  "krpya",
  "dijiye",
  "dejiye",
  "भाई",
  "भैया",
  "जी",
  "कृपया",
  "ज़रा",
  "जरा",
  "दीजिए",
  "दीजिये",
  "लीजिए",
  "लीजिये",
]);

const DEVANAGARI_CONSONANTS: Record<string, string> = {
  क: "k",
  ख: "kh",
  ग: "g",
  घ: "gh",
  ङ: "ng",
  च: "ch",
  छ: "chh",
  ज: "j",
  झ: "jh",
  ञ: "n",
  ट: "t",
  ठ: "th",
  ड: "d",
  ढ: "dh",
  ण: "n",
  त: "t",
  थ: "th",
  द: "d",
  ध: "dh",
  न: "n",
  प: "p",
  फ: "f",
  ब: "b",
  भ: "bh",
  म: "m",
  य: "y",
  र: "r",
  ल: "l",
  व: "v",
  श: "sh",
  ष: "sh",
  स: "s",
  ह: "h",
};

const DEVANAGARI_INDEPENDENT_VOWELS: Record<string, string> = {
  अ: "a",
  आ: "aa",
  इ: "i",
  ई: "ee",
  उ: "u",
  ऊ: "oo",
  ऋ: "ri",
  ए: "e",
  ऐ: "ai",
  ओ: "o",
  औ: "au",
};

const DEVANAGARI_MATRAS: Record<string, string> = {
  "ा": "a",
  "ि": "i",
  "ी": "i",
  "ु": "u",
  "ू": "u",
  "ृ": "ri",
  "े": "e",
  "ै": "ai",
  "ो": "o",
  "ौ": "au",
};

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

export function normalizeDevanagariVariants(input: string): string {
  const withoutPrecomposedNukta = input.replace(
    /[\u0958-\u095F\u0929\u0931\u0934]/g,
    (ch) => NUKTA_PRECOMPOSED[ch] ?? ch,
  );
  // Strip combining nukta (U+093C) and zero-width joiners/non-joiners from STT output.
  return withoutPrecomposedNukta.replace(/[\u093C\u200C\u200D]/g, "");
}

/**
 * Normalizes Latin/Devanagari billing text for deterministic matching while
 * preserving decimals, hyphens inside product names, currency signs, and
 * negative signs on quantities.
 */
export function normalizeText(input: string): string {
  const nfkc = input.normalize("NFKC");
  const cleanDevanagari = normalizeDevanagariVariants(nfkc);
  const asciiDigits = convertDevanagariDigits(cleanDevanagari);
  // Preserve comma/semicolon as explicit clause separators surrounded by spaces.
  const separated = asciiDigits
    .replace(/([,;])/g, " $1 ")
    .replace(/₹/g, " ₹ ")
    .replace(/%/g, " % ")
    .replace(/[!?\u0964"'()[\]{}]+/g, " ")
    .replace(/\.+(?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Case-fold Latin runs without altering Devanagari codepoints.
  return separated.replace(/[A-Z]+/g, (segment) => segment.toLowerCase());
}

export function normalizeCatalogueKey(input: string): string {
  return convertDevanagariDigits(normalizeDevanagariVariants(input.normalize("NFKC")))
    .replace(/₹/g, " ₹ ")
    .replace(/[-_/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[A-Z]+/g, (segment) => segment.toLowerCase());
}

/**
 * Deterministic Devanagari-to-Latin transliteration for cross-script catalogue
 * alias lookup (e.g. "काजू कतली" -> "kaju katli", "समोसा" -> "samosa").
 */
export function transliterateDevanagariWord(word: string): string {
  let out = "";
  const chars = [...normalizeDevanagariVariants(word)];
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    if (ch in DEVANAGARI_INDEPENDENT_VOWELS) {
      out += DEVANAGARI_INDEPENDENT_VOWELS[ch];
      continue;
    }
    if (ch in DEVANAGARI_CONSONANTS) {
      out += DEVANAGARI_CONSONANTS[ch];
      const next = chars[i + 1];
      if (next === "्") {
        i += 1;
      } else if (next && next in DEVANAGARI_MATRAS) {
        out += DEVANAGARI_MATRAS[next];
        i += 1;
      } else if (i < chars.length - 1) {
        // Inherent schwa inside words (including before anusvara/chandrabindu, e.g. कलाकंद -> kalakand)
        out += "a";
      }
      continue;
    }
    if (ch === "ं" || ch === "ँ") {
      out += "n";
      continue;
    }
    if (ch === "ः") {
      out += "h";
      continue;
    }
    if (ch === "ॉ" || ch === "ऑ") {
      out += "o";
      continue;
    }
    if (ch === "ॅ" || ch === "ऍ") {
      out += "e";
      continue;
    }
    out += ch;
  }
  return out
    .replace(/aa/g, "a")
    .replace(/w/g, "v")
    .replace(/samos(e|on)?$/i, "samosa");
}

export function canonicalCrossScriptKey(input: string): string {
  const key = normalizeCatalogueKey(input);
  if (!/[\u0900-\u097F]/u.test(key)) return key;
  return key
    .split(" ")
    .map((word) => (/[\u0900-\u097F]/u.test(word) ? transliterateDevanagariWord(word) : word))
    .join(" ");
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

const JOINED_DEV_COMPOUND_RE =
  /^(आधा|आधी|आधे|आथा|आदा|आथी|आदी|कम|ज़्यादा|ज्यादा|दुगना|दुगनी|दोगुना|दोगुनी|तिगुना|तिगुनी|चौगुना|माइनस)(कर(?:दो|दे|दें|देना|दीजिए|दीजिये|ो)?)$/;
const JOINED_DEV_STEM_RE =
  /^(कर|डाल|हटा|निकाल|बना|जोड़|जोड|घटा|बढ़ा|बढा|रख|लगा|खोल|छोड़|छोड|दे|ले)(दो|दे|दें|देना|दीजिए|दीजिये|लो|ले|लें|लेना|लीजिए|लीजिये)$/;
const JOINED_ROMAN_COMPOUND_RE =
  /^(kam|jyada|zyada|aadha|adha|aadhi|dugna|dugni|minus)(kar(?:o|do|de|dena|dijiye|dejiye)?)$/;
const JOINED_ROMAN_STEM_RE =
  /^(kar|daal|dal|hata|nikal|bana|jod|ghata|badha|rakh|laga|khol|chhod)(do|de|dena|dijiye|dejiye|lo|le|lena|lijiye)$/;

function splitSingleJoinedToken(word: string): string[] {
  if (word === "औरहाँ" || word === "औरहां") {
    return ["और", word.slice(2)];
  }
  if (word.startsWith("रहने")) {
    const rest = word.slice(4);
    if (
      rest === "दो" ||
      rest === "दे" ||
      rest === "देना" ||
      rest === "दीजिए" ||
      rest === "दीजिये"
    ) {
      return ["रहने", rest];
    }
  }
  if (word === "rehnedo") return ["rehne", "do"];
  if (word === "chhoddo") return ["chhod", "do"];

  const devComp = JOINED_DEV_COMPOUND_RE.exec(word);
  if (devComp) {
    return [devComp[1], ...splitSingleJoinedToken(devComp[2])];
  }
  const devStem = JOINED_DEV_STEM_RE.exec(word);
  if (devStem) {
    return [devStem[1], devStem[2]];
  }
  const romanComp = JOINED_ROMAN_COMPOUND_RE.exec(word);
  if (romanComp) {
    return [romanComp[1], ...splitSingleJoinedToken(romanComp[2])];
  }
  const romanStem = JOINED_ROMAN_STEM_RE.exec(word);
  if (romanStem) {
    return [romanStem[1], romanStem[2]];
  }
  return [word];
}

export function splitJoinedVerbTokens(tokens: readonly NormalizedToken[]): NormalizedToken[] {
  const result: NormalizedToken[] = [];
  for (const tok of tokens) {
    const parts = splitSingleJoinedToken(tok.text);
    if (parts.length === 1) {
      result.push(tok);
      continue;
    }
    for (const part of parts) {
      result.push({
        text: part,
        original: tok.original,
        start: tok.start,
        end: tok.end,
      });
    }
  }
  return result;
}

export function normalizeCommand(input: string): NormalizedInput {
  const normalized = normalizeText(input);
  const tokens = splitJoinedVerbTokens(tokenize(normalized));
  return { original: input, normalized, tokens };
}
