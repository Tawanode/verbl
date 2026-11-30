import { MAX_QTY } from "../domain/commerce";
import type { ParsedNumberResult, Rational } from "./contracts";

const CARDINALS: Record<string, number> = {
  // English 0..90
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,

  // Hinglish / Roman Hindi 0..99
  shunya: 0,
  ek: 1,
  do: 2,
  teen: 3,
  tin: 3,
  chaar: 4,
  char: 4,
  paanch: 5,
  panch: 5,
  chhe: 6,
  che: 6,
  chhah: 6,
  chha: 6,
  saat: 7,
  sat: 7,
  aath: 8,
  ath: 8,
  nau: 9,
  das: 10,
  gyarah: 11,
  barah: 12,
  terah: 13,
  chaudah: 14,
  chauda: 14,
  pandrah: 15,
  solah: 16,
  satrah: 17,
  atharah: 18,
  unnis: 19,
  bees: 20,
  bis: 20,
  ikkees: 21,
  ekis: 21,
  bais: 22,
  teis: 23,
  chaubis: 24,
  pachis: 25,
  pachchis: 25,
  chhabbis: 26,
  sattais: 27,
  atthais: 28,
  athais: 28,
  untis: 29,
  tees: 30,
  tis: 30,
  ikattis: 31,
  battis: 32,
  taintees: 33,
  chautees: 34,
  paintees: 35,
  chhattees: 36,
  saintees: 37,
  adtees: 38,
  untalis: 39,
  chalis: 40,
  chaalis: 40,
  iktalis: 41,
  bayalis: 42,
  taintalis: 43,
  chawalis: 44,
  paintalis: 45,
  chhiyalis: 46,
  saintalis: 47,
  adtalis: 48,
  unchas: 49,
  pachaas: 50,
  pachas: 50,
  pacchas: 50,
  pachass: 50,
  pachhas: 50,
  ikkyawan: 51,
  bawan: 52,
  tirpan: 53,
  chauwan: 54,
  pachpan: 55,
  chhappan: 56,
  sattawan: 57,
  atthawan: 58,
  unsath: 59,
  saath: 60,
  sath: 60,
  iksath: 61,
  basath: 62,
  tirsath: 63,
  chausath: 64,
  painsath: 65,
  chhiyasath: 66,
  sarsath: 67,
  adsath: 68,
  unhattar: 69,
  sattar: 70,
  ikhattar: 71,
  bahattar: 72,
  tihattar: 73,
  chauhattar: 74,
  pachhattar: 75,
  chhihattar: 76,
  sathattar: 77,
  athhattar: 78,
  unasi: 79,
  assi: 80,
  ikyasi: 81,
  bayasi: 82,
  tirasi: 83,
  chaurasi: 84,
  pachasi: 85,
  chhiyasi: 86,
  sattasi: 87,
  atthasi: 88,
  nawasi: 89,
  nabbe: 90,
  ikyanve: 91,
  banve: 92,
  tiranve: 93,
  chauranve: 94,
  pachanve: 95,
  chhiyanve: 96,
  sattanve: 97,
  atthanve: 98,
  ninyanve: 99,

  // Devanagari Hindi 0..99
  "शून्य": 0,
  "एक": 1,
  "दो": 2,
  "तीन": 3,
  "चार": 4,
  "पांच": 5,
  "पाँच": 5,
  "छह": 6,
  "छे": 6,
  "छः": 6,
  "सात": 7,
  "आठ": 8,
  "नौ": 9,
  "दस": 10,
  "ग्यारह": 11,
  "बारह": 12,
  "तेरह": 13,
  "चौदह": 14,
  "पंद्रह": 15,
  "पन्द्रह": 15,
  "सोलह": 16,
  "सत्रह": 17,
  "अठारह": 18,
  "अट्ठारह": 18,
  "उन्नीस": 19,
  "बीस": 20,
  "इक्कीस": 21,
  "बाईस": 22,
  "तेईस": 23,
  "चौबीस": 24,
  "पच्चीस": 25,
  "छब्बीस": 26,
  "सत्ताईस": 27,
  "अट्ठाईस": 28,
  "उनतीस": 29,
  "तीस": 30,
  "इकतीस": 31,
  "बत्तीस": 32,
  "तैंतीस": 33,
  "चौंतीस": 34,
  "पैंतीस": 35,
  "छत्तीस": 36,
  "सैंतीस": 37,
  "अड़तीस": 38,
  "उनतालीस": 39,
  "चालीस": 40,
  "इकतालीस": 41,
  "बयालीस": 42,
  "तैंतालीस": 43,
  "चवालीस": 44,
  "पैंतालीस": 45,
  "छियालीस": 46,
  "सैंतालीस": 47,
  "अड़तालीस": 48,
  "उनचास": 49,
  "पचास": 50,
  "इक्यावन": 51,
  "बावन": 52,
  "तिरपन": 53,
  "चौवन": 54,
  "पचपन": 55,
  "छप्पन": 56,
  "सत्तावन": 57,
  "अट्ठावन": 58,
  "उनसठ": 59,
  "साठ": 60,
  "इकसठ": 61,
  "बासठ": 62,
  "तिरसठ": 63,
  "चौंसठ": 64,
  "पैंसठ": 65,
  "छियासठ": 66,
  "सड़सठ": 67,
  "अड़सठ": 68,
  "उनहत्तर": 69,
  "सत्तर": 70,
  "इकहत्तर": 71,
  "बहत्तर": 72,
  "तिहत्तर": 73,
  "चौहत्तर": 74,
  "पचहत्तर": 75,
  "छिहत्तर": 76,
  "सतहत्तर": 77,
  "अठहत्तर": 78,
  "उन्यासी": 79,
  "अस्सी": 80,
  "इक्यासी": 81,
  "बयासी": 82,
  "तिरासी": 83,
  "चौरासी": 84,
  "पचासी": 85,
  "छियासी": 86,
  "सत्तासी": 87,
  "अट्ठासी": 88,
  "नवासी": 89,
  "नब्बे": 90,
  "इक्यानवे": 91,
  "बानवे": 92,
  "तिरानवे": 93,
  "चौरानवे": 94,
  "पचानवे": 95,
  "छियानवे": 96,
  "सत्तानवे": 97,
  "अट्ठानवे": 98,
  // Devanagari variant spellings without nukta
  "अडतीस": 38,
  "अडतालीस": 48,
  "सडसठ": 67,
  "अडसठ": 68,
  "निन्यानवे": 99,
  "निन्यानबे": 99,

  // English number words recognized in Devanagari (Browser STT hi-IN)
  "जीरो": 0,
  "ज़ीरो": 0,
  "वन": 1,
  "टू": 2,
  "थ्री": 3,
  "फोर": 4,
  "फ़ोर": 4,
  "फाइव": 5,
  "फ़ाइव": 5,
  "सिक्स": 6,
  "सेवन": 7,
  "एट": 8,
  "नाइन": 9,
  "टेन": 10,
  "इलेवन": 11,
  "ट्वेल्व": 12,
  "थर्टीन": 13,
  "फोर्टीन": 14,
  "फ़ोर्टीन": 14,
  "फिफ्टीन": 15,
  "फ़िफ़्टीन": 15,
  "सिक्सटीन": 16,
  "सेवनटीन": 17,
  "एटीन": 18,
  "नाइनटीन": 19,
  "ट्वेंटी": 20,
  "थर्टी": 30,
  "फोर्टी": 40,
  "फ़ोर्टी": 40,
  "फिफ्टी": 50,
  "फ़िफ्टी": 50,
  "सिक्स्टी": 60,
  "सेवंटी": 70,
  "एटी": 80,
  "नाइंटी": 90,
};

const MULTIPLIERS: Record<string, number> = {
  hundred: 100,
  "हंड्रेड": 100,
  sau: 100,
  sow: 100,
  "सौ": 100,
  thousand: 1000,
  "थाउजेंड": 1000,
  "थाउज़ेंड": 1000,
  hazaar: 1000,
  hazar: 1000,
  hajaar: 1000,
  "हजार": 1000,
  "हज़ार": 1000,
  lakh: 100000,
  lakhs: 100000,
  lac: 100000,
  "लाख": 100000,
};

const TENS_WORDS = new Set([
  "twenty",
  "thirty",
  "forty",
  "fifty",
  "sixty",
  "seventy",
  "eighty",
  "ninety",
  "ट्वेंटी",
  "थर्टी",
  "फोर्टी",
  "फ़ोर्टी",
  "फिफ्टी",
  "फ़िफ्टी",
  "सिक्स्टी",
  "सेवंटी",
  "एटी",
  "नाइंटी",
]);

const ONES_WORDS = new Set([
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "वन",
  "टू",
  "थ्री",
  "फोर",
  "फ़ोर",
  "फाइव",
  "फ़ाइव",
  "सिक्स",
  "सेवन",
  "एट",
  "नाइन",
]);

const SINGLE_FRACTIONS: Record<string, Rational> = {
  quarter: { numerator: 1, denominator: 4 },
  "क्वार्टर": { numerator: 1, denominator: 4 },
  paav: { numerator: 1, denominator: 4 },
  pav: { numerator: 1, denominator: 4 },
  "पाव": { numerator: 1, denominator: 4 },

  half: { numerator: 1, denominator: 2 },
  "हाफ": { numerator: 1, denominator: 2 },
  "हाफ़": { numerator: 1, denominator: 2 },
  adha: { numerator: 1, denominator: 2 },
  aadha: { numerator: 1, denominator: 2 },
  adhaa: { numerator: 1, denominator: 2 },
  aadhi: { numerator: 1, denominator: 2 },
  "आधा": { numerator: 1, denominator: 2 },
  "आधी": { numerator: 1, denominator: 2 },

  pauna: { numerator: 3, denominator: 4 },
  pona: { numerator: 3, denominator: 4 },
  "पौना": { numerator: 3, denominator: 4 },

  sava: { numerator: 5, denominator: 4 },
  sawa: { numerator: 5, denominator: 4 },
  savva: { numerator: 5, denominator: 4 },
  "सवा": { numerator: 5, denominator: 4 },
  "सव्वा": { numerator: 5, denominator: 4 },

  dedh: { numerator: 3, denominator: 2 },
  derh: { numerator: 3, denominator: 2 },
  "डेढ़": { numerator: 3, denominator: 2 },
  "डेढ": { numerator: 3, denominator: 2 },

  dhai: { numerator: 5, denominator: 2 },
  dhaai: { numerator: 5, denominator: 2 },
  "ढाई": { numerator: 5, denominator: 2 },
};

type ModifierKind = "SAWA" | "SADHE" | "PAUNE" | "DEDH" | "DHAI";
const COMPOUND_MODIFIERS: Record<string, ModifierKind> = {
  sava: "SAWA",
  sawa: "SAWA",
  savva: "SAWA",
  "सवा": "SAWA",
  "सव्वा": "SAWA",
  sadhe: "SADHE",
  saadhe: "SADHE",
  saade: "SADHE",
  sade: "SADHE",
  "साढ़े": "SADHE",
  "साढे": "SADHE",
  "साड़े": "SADHE",
  "साडे": "SADHE",
  pauna: "PAUNE",
  paune: "PAUNE",
  pona: "PAUNE",
  pone: "PAUNE",
  "पौना": "PAUNE",
  "पौने": "PAUNE",
  dedh: "DEDH",
  derh: "DEDH",
  "डेढ़": "DEDH",
  "डेढ": "DEDH",
  dhai: "DHAI",
  dhaai: "DHAI",
  "ढाई": "DHAI",
};

const MULTI_WORD_FRACTIONS: [string[], Rational][] = [
  [["one", "and", "a", "quarter"], { numerator: 5, denominator: 4 }],
  [["one", "and", "quarter"], { numerator: 5, denominator: 4 }],
  [["one", "and", "a", "half"], { numerator: 3, denominator: 2 }],
  [["one", "and", "half"], { numerator: 3, denominator: 2 }],
  [["two", "and", "a", "half"], { numerator: 5, denominator: 2 }],
  [["two", "and", "half"], { numerator: 5, denominator: 2 }],
  [["three", "quarters"], { numerator: 3, denominator: 4 }],
  [["three", "quarter"], { numerator: 3, denominator: 4 }],
  [["one", "quarter"], { numerator: 1, denominator: 4 }],
  [["a", "quarter"], { numerator: 1, denominator: 4 }],
  [["one", "half"], { numerator: 1, denominator: 2 }],
  [["a", "half"], { numerator: 1, denominator: 2 }],
  [["वन", "एंड", "ए", "क्वार्टर"], { numerator: 5, denominator: 4 }],
  [["वन", "एंड", "अ", "क्वार्टर"], { numerator: 5, denominator: 4 }],
  [["वन", "एंड", "क्वार्टर"], { numerator: 5, denominator: 4 }],
  [["वन", "एंड", "ए", "हाफ"], { numerator: 3, denominator: 2 }],
  [["वन", "एंड", "अ", "हाफ"], { numerator: 3, denominator: 2 }],
  [["वन", "एंड", "हाफ"], { numerator: 3, denominator: 2 }],
  [["टू", "एंड", "ए", "हाफ"], { numerator: 5, denominator: 2 }],
  [["टू", "एंड", "अ", "हाफ"], { numerator: 5, denominator: 2 }],
  [["टू", "एंड", "हाफ"], { numerator: 5, denominator: 2 }],
  [["थ्री", "क्वार्टर्स"], { numerator: 3, denominator: 4 }],
  [["थ्री", "क्वार्टर"], { numerator: 3, denominator: 4 }],
  [["वन", "क्वार्टर"], { numerator: 1, denominator: 4 }],
  [["ए", "क्वार्टर"], { numerator: 1, denominator: 4 }],
  [["अ", "क्वार्टर"], { numerator: 1, denominator: 4 }],
  [["वन", "हाफ"], { numerator: 1, denominator: 2 }],
  [["ए", "हाफ"], { numerator: 1, denominator: 2 }],
  [["अ", "हाफ"], { numerator: 1, denominator: 2 }],
];

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x === 0n ? 1n : x;
}

function reduceRational(rawNumerator: bigint, rawDenominator: bigint, raw: string): ParsedNumberResult {
  if (rawDenominator <= 0n || rawNumerator <= 0n || rawNumerator > BigInt(MAX_QTY) * rawDenominator) {
    return { ok: false, reasonCode: "INVALID_QUANTITY", raw };
  }
  const factor = gcd(rawNumerator, rawDenominator);
  const num = rawNumerator / factor;
  const den = rawDenominator / factor;
  if (num > BigInt(Number.MAX_SAFE_INTEGER) || den > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { ok: false, reasonCode: "INVALID_QUANTITY", raw };
  }
  return {
    ok: true,
    value: { numerator: Number(num), denominator: Number(den) },
    raw,
  };
}

export function parseNumericLiteral(token: string): ParsedNumberResult | undefined {
  if (!/^-?\d+(?:\.\d+)?$/.test(token)) return undefined;
  if (token.startsWith("-")) {
    return { ok: false, reasonCode: "INVALID_QUANTITY", raw: token };
  }
  const [whole, decimals = ""] = token.split(".");
  if (decimals.length > 9) {
    return { ok: false, reasonCode: "INVALID_QUANTITY", raw: token };
  }
  const rawNumerator = BigInt(whole + decimals);
  const rawDenominator = 10n ** BigInt(decimals.length);
  return reduceRational(rawNumerator, rawDenominator, token);
}

export interface NumberMatch {
  consumed: number;
  result: ParsedNumberResult;
}

function toAsciiDigits(token: string): string {
  return token.replace(/[०-९]/g, (ch) => String(ch.charCodeAt(0) - 0x0966));
}

function matchSmallCardinal(tokens: readonly string[], index: number): { value: number; consumed: number } | undefined {
  if (index >= tokens.length) return undefined;
  const first = toAsciiDigits(tokens[index]);

  if (first.includes("-")) {
    const [tens, ones] = first.split("-");
    if (TENS_WORDS.has(tens) && ONES_WORDS.has(ones)) {
      return { value: CARDINALS[tens] + CARDINALS[ones], consumed: 1 };
    }
  }

  if (TENS_WORDS.has(first) && index + 1 < tokens.length && ONES_WORDS.has(tokens[index + 1])) {
    return { value: CARDINALS[first] + CARDINALS[tokens[index + 1]], consumed: 2 };
  }

  if (first in CARDINALS) {
    return { value: CARDINALS[first], consumed: 1 };
  }

  if (/^\d{1,3}$/.test(first)) {
    const n = Number(first);
    if (n <= 999) return { value: n, consumed: 1 };
  }

  return undefined;
}

function matchModifierTarget(tokens: readonly string[], index: number): { value: number; consumed: number } | undefined {
  const small = matchSmallCardinal(tokens, index);
  if (small) return small;
  if (index >= tokens.length) return undefined;
  const ascii = toAsciiDigits(tokens[index]);
  if (/^\d{1,6}$/.test(ascii)) {
    const value = Number(ascii);
    if (value > 0 && value <= 999999) {
      return { value, consumed: 1 };
    }
  }
  return undefined;
}

/**
 * Matches compositional English, Hinglish, and Devanagari numbers,
 * multipliers (hundred/sau, thousand/hazaar), and fractional modifiers
 * (sawa, sadhe, paune, dedh, dhai).
 */
function matchCompositionalInteger(tokens: readonly string[], index: number): { value: number; consumed: number } | undefined {
  if (index >= tokens.length) return undefined;

  // Standalone "hundred" / "sau" / "thousand" / "hazaar" -> 100 / 1000
  if (tokens[index] in MULTIPLIERS) {
    let total = MULTIPLIERS[tokens[index]];
    let consumed = 1;
    // Optional trailing "and" + sub-unit (e.g. "hundred and fifty")
    let subIdx = index + consumed;
    if (tokens[subIdx] === "and" || tokens[subIdx] === "एंड") subIdx += 1;
    if (total === 1000) {
      const sub = matchCompositionalInteger(tokens, subIdx);
      if (sub && sub.value > 0 && sub.value < 1000) {
        total += sub.value;
        consumed = subIdx - index + sub.consumed;
      }
    } else {
      const ones = matchSmallCardinal(tokens, subIdx);
      if (ones && ones.value > 0 && ones.value < 100) {
        total += ones.value;
        consumed = subIdx - index + ones.consumed;
      }
    }
    return { value: total, consumed };
  }

  const head = matchSmallCardinal(tokens, index);
  if (!head) return undefined;

  let cursor = index + head.consumed;
  const multToken = tokens[cursor];

  if (multToken && multToken in MULTIPLIERS) {
    const mult = MULTIPLIERS[multToken];
    if (head.value <= 0) return { value: 0, consumed: head.consumed };
    let total = head.value * mult;
    cursor += 1;

    if (tokens[cursor] === "and" || tokens[cursor] === "एंड") cursor += 1;

    if (mult === 1000) {
      const rest = matchCompositionalInteger(tokens, cursor);
      if (rest && rest.value > 0 && rest.value < 1000) {
        total += rest.value;
        cursor += rest.consumed;
      }
    } else {
      const tail = matchSmallCardinal(tokens, cursor);
      if (tail && tail.value > 0 && tail.value < 100) {
        total += tail.value;
        cursor += tail.consumed;
      }
    }
    return { value: total, consumed: cursor - index };
  }

  return head;
}

export function isNumberToken(token: string): boolean {
  return (
    token in CARDINALS ||
    token in MULTIPLIERS ||
    token in SINGLE_FRACTIONS ||
    token in COMPOUND_MODIFIERS ||
    /^-?\d+(?:\.\d+)?$/.test(token) ||
    isHyphenatedEnglishNumber(token)
  );
}

function isHyphenatedEnglishNumber(token: string): boolean {
  const parts = token.split("-");
  if (parts.length !== 2) return false;
  if (token === "three-quarters" || token === "three-quarter") return true;
  return TENS_WORDS.has(parts[0]) && ONES_WORDS.has(parts[1]);
}

export function matchNumberAt(tokens: readonly string[], index: number): NumberMatch | undefined {
  if (index >= tokens.length) return undefined;
  const first = tokens[index];

  // 1. Multi-word English fractions ("one and a half", "three quarters", etc.)
  for (const [phrase, rational] of MULTI_WORD_FRACTIONS) {
    if (index + phrase.length <= tokens.length) {
      let matched = true;
      for (let i = 0; i < phrase.length; i += 1) {
        if (tokens[index + i] !== phrase[i]) {
          matched = false;
          break;
        }
      }
      if (matched) {
        return {
          consumed: phrase.length,
          result: { ok: true, value: rational, raw: phrase.join(" ") },
        };
      }
    }
  }

  // 2. Compositional Hindi modifiers ("साढ़े सात सौ", "पौने दो", "सवा तीन", "डेढ़ हजार", etc.)
  if (first in COMPOUND_MODIFIERS) {
    const mod = COMPOUND_MODIFIERS[first];
    const next = tokens[index + 1];

    // Modifier followed directly by multiplier ("सवा सौ" = 125, "डेढ़ सौ" = 150, "ढाई सौ" = 250, "डेढ़ हजार" = 1500)
    if (next && next in MULTIPLIERS) {
      const mult = BigInt(MULTIPLIERS[next]);
      if (mod === "SADHE") {
        return {
          consumed: 2,
          result: { ok: false, reasonCode: "UNSUPPORTED_NUMBER", raw: `${first} ${next}` },
        };
      }
      const frac =
        mod === "SAWA"
          ? [5n, 4n]
          : mod === "PAUNE"
            ? [3n, 4n]
            : mod === "DEDH"
              ? [3n, 2n]
              : [5n, 2n];
      const raw = `${first} ${next}`;
      return { consumed: 2, result: reduceRational(frac[0] * mult, frac[1], raw) };
    }

    // Modifier followed by cardinal (+ optional multiplier: "साढ़े सात सौ" -> 750)
    // Also handles mixed-script/digit round scales: "साढ़े 700" -> 750, "सवा 700" -> 725, "पौने 800" -> 775, "साढ़े 3000" -> 3500
    const target = matchModifierTarget(tokens, index + 1);
    if (target) {
      let consumed = 1 + target.consumed;
      const multToken = tokens[index + consumed];
      const explicitMult = multToken && multToken in MULTIPLIERS ? BigInt(MULTIPLIERS[multToken]) : undefined;
      if (explicitMult !== undefined) consumed += 1;
      const raw = tokens.slice(index, index + consumed).join(" ");

      if (mod === "DEDH" || mod === "DHAI") {
        // "dedh do" or "dhai teen" is invalid syntax
        return {
          consumed,
          result: { ok: false, reasonCode: "UNSUPPORTED_NUMBER", raw },
        };
      }

      let baseValue: number;
      let scale: bigint;
      if (explicitMult !== undefined) {
        baseValue = target.value;
        scale = explicitMult;
      } else if (target.value >= 100 && target.value <= 900 && target.value % 100 === 0) {
        baseValue = target.value / 100;
        scale = 100n;
      } else if (target.value >= 1000 && target.value <= 99000 && target.value % 1000 === 0) {
        baseValue = target.value / 1000;
        scale = 1000n;
      } else if (target.value > 0 && target.value < 100) {
        baseValue = target.value;
        scale = 1n;
      } else {
        // Scale cannot be uniquely inferred (e.g. "साढ़े 1500" or "साढ़े 750") -> do not guess
        return {
          consumed,
          result: { ok: false, reasonCode: "UNSUPPORTED_NUMBER", raw },
        };
      }

      if (mod === "SADHE" && baseValue < 3) {
        return {
          consumed,
          result: { ok: false, reasonCode: "UNSUPPORTED_NUMBER", raw },
        };
      }
      if (mod === "PAUNE" && baseValue < 2) {
        return {
          consumed,
          result: { ok: false, reasonCode: "UNSUPPORTED_NUMBER", raw },
        };
      }
      if (mod === "SAWA" && baseValue < 1) {
        return {
          consumed,
          result: { ok: false, reasonCode: "UNSUPPORTED_NUMBER", raw },
        };
      }

      const quarterNum =
        mod === "SAWA"
          ? BigInt(baseValue) * 4n + 1n
          : mod === "SADHE"
            ? BigInt(baseValue) * 4n + 2n
            : BigInt(baseValue) * 4n - 1n;

      return {
        consumed,
        result: reduceRational(quarterNum * scale, 4n, raw),
      };
    }

    // Standalone modifier before unit ("सवा किलो" = 1.25, "पौना किलो" = 0.75, "डेढ़" = 1.5, "ढाई" = 2.5)
    if (first in SINGLE_FRACTIONS) {
      return {
        consumed: 1,
        result: { ok: true, value: SINGLE_FRACTIONS[first], raw: first },
      };
    }

    // Bare "साढ़े" / "sadhe" without a following number is incomplete/unsupported
    return {
      consumed: 1,
      result: { ok: false, reasonCode: "UNSUPPORTED_NUMBER", raw: first },
    };
  }

  if (first === "three-quarters" || first === "three-quarter") {
    return {
      consumed: 1,
      result: { ok: true, value: { numerator: 3, denominator: 4 }, raw: first },
    };
  }

  if (first in SINGLE_FRACTIONS) {
    return {
      consumed: 1,
      result: { ok: true, value: SINGLE_FRACTIONS[first], raw: first },
    };
  }

  // 3. Exact decimal/negative/large numeric literals (e.g. "0.75", "-2", "9999999999999")
  if (/^-?\d+\.\d+$/.test(first) || first.startsWith("-") || (/^\d+$/.test(first) && first.length > 3)) {
    const literal = parseNumericLiteral(first);
    if (literal) {
      return { consumed: 1, result: literal };
    }
  }

  // 4. Compositional integer ("750", "सात सौ पचास", "seven hundred fifty", "एक हजार पांच सौ")
  const comp = matchCompositionalInteger(tokens, index);
  if (comp) {
    const raw = tokens.slice(index, index + comp.consumed).join(" ");
    if (comp.value <= 0) {
      return {
        consumed: comp.consumed,
        result: { ok: false, reasonCode: "INVALID_QUANTITY", raw },
      };
    }
    return {
      consumed: comp.consumed,
      result: reduceRational(BigInt(comp.value), 1n, raw),
    };
  }

  return undefined;
}

export function rationalToIntegerIfWhole(r: Rational): number | undefined {
  if (r.numerator <= 0 || r.denominator <= 0) return undefined;
  if (r.numerator % r.denominator !== 0) return undefined;
  return r.numerator / r.denominator;
}
