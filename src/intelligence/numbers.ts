import { MAX_QTY } from "../domain/commerce";
import type { ParsedNumberResult, Rational } from "./contracts";

const SINGLE_NUMBERS: Record<string, number> = {
  // English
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
  hundred: 100,

  // Hinglish / Roman Hindi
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
  atthais: 28,
  athais: 28,
  tees: 30,
  chalis: 40,
  pachaas: 50,
  pachas: 50,
  saath: 60,
  sattar: 70,
  assi: 80,
  nabbe: 90,
  sau: 100,

  // Devanagari Hindi
  "शून्य": 0,
  "एक": 1,
  "दो": 2,
  "तीन": 3,
  "चार": 4,
  "पांच": 5,
  "पाँच": 5,
  "छह": 6,
  "छे": 6,
  "सात": 7,
  "आठ": 8,
  "नौ": 9,
  "दस": 10,
  "ग्यारह": 11,
  "बारह": 12,
  "तेरह": 13,
  "चौदह": 14,
  "पंद्रह": 15,
  "सोलह": 16,
  "सत्रह": 17,
  "अठारह": 18,
  "उन्नीस": 19,
  "बीस": 20,
  "अट्ठाईस": 28,
  "तीस": 30,
  "चालीस": 40,
  "पचास": 50,
  "साठ": 60,
  "सत्तर": 70,
  "अस्सी": 80,
  "नब्बे": 90,
  "सौ": 100,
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
]);

const SINGLE_FRACTIONS: Record<string, Rational> = {
  quarter: { numerator: 1, denominator: 4 },
  paav: { numerator: 1, denominator: 4 },
  pav: { numerator: 1, denominator: 4 },
  "पाव": { numerator: 1, denominator: 4 },

  half: { numerator: 1, denominator: 2 },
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
  "सवा": { numerator: 5, denominator: 4 },

  dedh: { numerator: 3, denominator: 2 },
  "डेढ़": { numerator: 3, denominator: 2 },
  "डेढ": { numerator: 3, denominator: 2 },

  dhai: { numerator: 5, denominator: 2 },
  "ढाई": { numerator: 5, denominator: 2 },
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
];

const HINDI_MODIFIERS = new Set([
  "sava",
  "sawa",
  "सवा",
  "pauna",
  "pona",
  "पौना",
  "dedh",
  "डेढ़",
  "डेढ",
  "dhai",
  "ढाई",
]);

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
  if (rawNumerator <= 0n || rawNumerator > BigInt(MAX_QTY) * rawDenominator) {
    return { ok: false, reasonCode: "INVALID_QUANTITY", raw: token };
  }
  const factor = gcd(rawNumerator, rawDenominator);
  const num = rawNumerator / factor;
  const den = rawDenominator / factor;
  if (num > BigInt(Number.MAX_SAFE_INTEGER) || den > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { ok: false, reasonCode: "INVALID_QUANTITY", raw: token };
  }
  return {
    ok: true,
    value: { numerator: Number(num), denominator: Number(den) },
    raw: token,
  };
}

export interface NumberMatch {
  consumed: number;
  result: ParsedNumberResult;
}

export function isNumberToken(token: string): boolean {
  return (
    token in SINGLE_NUMBERS ||
    token in SINGLE_FRACTIONS ||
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

/**
 * Matches a number or documented fraction starting at `index` in `tokens`.
 * Rejects unsupported compound Hindi phrases such as "sawa teen" rather than
 * guessing a value.
 */
export function matchNumberAt(tokens: readonly string[], index: number): NumberMatch | undefined {
  if (index >= tokens.length) return undefined;
  const first = tokens[index];

  // Unsupported compound Hindi modifier + cardinal (e.g. "sawa teen", "pauna do").
  if (HINDI_MODIFIERS.has(first) && index + 1 < tokens.length) {
    const next = tokens[index + 1];
    if (next in SINGLE_NUMBERS || /^\d+(?:\.\d+)?$/.test(next)) {
      return {
        consumed: 2,
        result: { ok: false, reasonCode: "UNSUPPORTED_NUMBER", raw: `${first} ${next}` },
      };
    }
  }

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

  // English compound tens + ones (e.g. "twenty eight", "twenty-eight").
  if (first.includes("-")) {
    const [tens, ones] = first.split("-");
    if (TENS_WORDS.has(tens) && ONES_WORDS.has(ones)) {
      return {
        consumed: 1,
        result: {
          ok: true,
          value: { numerator: SINGLE_NUMBERS[tens] + SINGLE_NUMBERS[ones], denominator: 1 },
          raw: first,
        },
      };
    }
  }

  if (TENS_WORDS.has(first) && index + 1 < tokens.length && ONES_WORDS.has(tokens[index + 1])) {
    const sum = SINGLE_NUMBERS[first] + SINGLE_NUMBERS[tokens[index + 1]];
    return {
      consumed: 2,
      result: { ok: true, value: { numerator: sum, denominator: 1 }, raw: `${first} ${tokens[index + 1]}` },
    };
  }

  if (first in SINGLE_NUMBERS) {
    const n = SINGLE_NUMBERS[first];
    if (n <= 0) {
      return {
        consumed: 1,
        result: { ok: false, reasonCode: "INVALID_QUANTITY", raw: first },
      };
    }
    return {
      consumed: 1,
      result: { ok: true, value: { numerator: n, denominator: 1 }, raw: first },
    };
  }

  const literal = parseNumericLiteral(first);
  if (literal) {
    return { consumed: 1, result: literal };
  }

  return undefined;
}

export function rationalToIntegerIfWhole(r: Rational): number | undefined {
  if (r.numerator <= 0 || r.denominator <= 0) return undefined;
  if (r.numerator % r.denominator !== 0) return undefined;
  return r.numerator / r.denominator;
}
