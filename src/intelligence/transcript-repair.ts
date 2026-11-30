import { convertDevanagariDigits, normalizeDevanagariVariants } from "./normalizer";
import { parseUnitToken } from "./units";

export interface RepairCandidate {
  label: string;
  quantity: number;
  unit?: string;
}

export interface UncertainNumberProposal {
  kind: "time_format" | "homophone";
  rawToken: string;
  reasonCode: "UNCERTAIN_NUMBER";
  candidates: RepairCandidate[];
}

export interface RepairedTranscript {
  originalText: string;
  repairedTokens: string[];
  uncertainByMarker: Record<string, UncertainNumberProposal>;
}

const HUNDRED_MULTIPLIER_WORDS = new Set(["सौ", "sau", "sow", "hundred"]);
const PHONETIC_HUNDRED_TOKENS = new Set(["सो"]);
const THOUSAND_MULTIPLIER_WORDS = new Set(["हजार", "हज़ार", "hazaar", "hazar", "hajaar", "thousand"]);
const UNCERTAIN_SAWA_DISTORTIONS = new Set(["समा"]);
const LARGE_UNIT_CANONICAL = new Set(["kg", "L", "m"]);
const TIME_TEMPORAL_MARKERS = new Set(["am", "pm", "बजे", "baje", "oclock", "o'clock"]);

// Strictly separated by fractional meaning — NEVER cross-map सवा (1.25) <-> साढ़े (+0.5) <-> पौने (-0.25).
const MODIFIER_PHONETIC_CANONICAL: Record<string, string> = {
  "सादे": "साढ़े",
  "सार्धे": "साढ़े",
  "शार्धे": "साढ़े",
  "साड़े": "साढ़े",
  "साढे": "साढ़े",
  "शादे": "साढ़े",
  "शाधे": "साढ़े",
  "शदे": "साढ़े",
  "सधे": "साढ़े",
  "सढे": "साढ़े",
  "शडे": "साढ़े",
  "साथे": "साढ़े",
  sardhe: "साढ़े",
  sadhe: "साढ़े",
  saadhe: "साढ़े",
  saade: "साढ़े",
  sade: "साढ़े",
  shade: "साढ़े",
  sadhey: "साढ़े",
  shave: "साढ़े",
  "शवा": "सवा",
  "सबा": "सवा",
  "सावा": "सवा",
  shava: "सवा",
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

const CANONICAL_MODIFIER_STEMS = new Set([
  "साढ़े",
  "सवा",
  "सव्वा",
  "पौने",
  "पौना",
  "डेढ़",
  "डेढ",
  "ढाई",
  "sawa",
  "sava",
  "savva",
  "paune",
  "pauna",
  "pona",
  "pone",
  "dedh",
  "derh",
  "dhai",
  "dhaai",
]);

const MODIFIER_TARGET_CARDINALS = new Set([
  "एक",
  "दो",
  "तीन",
  "चार",
  "पांच",
  "पाँच",
  "छह",
  "छे",
  "सात",
  "आठ",
  "नौ",
  "दस",
  "ek",
  "do",
  "teen",
  "chaar",
  "char",
  "paanch",
  "panch",
  "chhe",
  "saat",
  "aath",
  "nau",
  "das",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
]);

export function isFractionalModifierStem(token: string): boolean {
  const clean = convertDevanagariDigits(normalizeDevanagariVariants(token)).toLowerCase();
  return CANONICAL_MODIFIER_STEMS.has(clean) || clean in MODIFIER_PHONETIC_CANONICAL;
}

const NON_HOMOPHONE_FOLLOWERS = new Set([
  "में",
  "मे",
  "mein",
  "me",
  "ही",
  "hi",
  "है",
  "hai",
  "और",
  "aur",
  "कर",
  "करो",
  "करना",
  "दो",
  "दे",
  "नहीं",
  "nahi",
  "के",
  "की",
  "का",
  "से",
  "पर",
]);

const PROBABLE_ACTION_OR_UNIT_OR_COUNT_HINTS = new Set([
  "सौ",
  "sau",
  "hundred",
  "हजार",
  "हज़ार",
  "hazaar",
  "किलो",
  "kilo",
  "kg",
  "ग्राम",
  "gram",
  "grams",
  "g",
  "लीटर",
  "litre",
  "litres",
  "l",
  "ml",
  "मीटर",
  "metre",
  "metres",
  "m",
  "cm",
  "पीस",
  "piece",
  "pieces",
  "पैकेट",
  "packet",
  "packets",
  "बॉक्स",
  "box",
  "boxes",
]);

function normalizeRepairTok(raw: string | undefined): string | undefined {
  return raw !== undefined ? convertDevanagariDigits(normalizeDevanagariVariants(raw)) : undefined;
}

function isHundredMultiplierContext(
  tokens: readonly string[],
  index: number,
  prevRepaired: string | undefined,
  prevWasMod: boolean,
): boolean {
  const token = normalizeRepairTok(tokens[index]);
  if (!token) return false;
  if (HUNDRED_MULTIPLIER_WORDS.has(token)) return true;
  if (!PHONETIC_HUNDRED_TOKENS.has(token)) return false;
  const next = normalizeRepairTok(tokens[index + 1]);
  const prevClean = prevRepaired ? normalizeRepairTok(prevRepaired) : undefined;
  const prevIsSmallNum =
    prevWasMod ||
    (prevClean !== undefined &&
      (MODIFIER_TARGET_CARDINALS.has(prevClean) || /^[1-9]$/.test(prevClean)));
  const nextIsUnit = next !== undefined && Boolean(parseUnitToken(next));
  return prevIsSmallNum || nextIsUnit;
}

function repairCardinalTokenInContext(
  tokens: readonly string[],
  index: number,
  previousAlreadyModifier: boolean,
): string | undefined {
  const token = normalizeRepairTok(tokens[index]);
  if (!token) return undefined;
  const prev = index > 0 ? normalizeRepairTok(tokens[index - 1]) : undefined;
  const next = normalizeRepairTok(tokens[index + 1]);
  const next2 = normalizeRepairTok(tokens[index + 2]);
  const prevIsMod = previousAlreadyModifier || (prev !== undefined && isFractionalModifierStem(prev));

  if (token === "साथ") {
    const nextIsScaleMult =
      next !== undefined &&
      (HUNDRED_MULTIPLIER_WORDS.has(next) ||
        THOUSAND_MULTIPLIER_WORDS.has(next) ||
        (PHONETIC_HUNDRED_TOKENS.has(next) &&
          (prevIsMod || (next2 !== undefined && Boolean(parseUnitToken(next2))))));
    if (
      nextIsScaleMult ||
      (prevIsMod && next !== undefined && !NON_HOMOPHONE_FOLLOWERS.has(next))
    ) {
      return "सात";
    }
    return undefined;
  }

  if (token === "डो") {
    if (
      prev !== "के" &&
      prev !== "इसके" &&
      prev !== "उसके" &&
      ((prevIsMod && next !== undefined && !NON_HOMOPHONE_FOLLOWERS.has(next)) ||
        (next !== undefined &&
          !NON_HOMOPHONE_FOLLOWERS.has(next) &&
          !TIME_TEMPORAL_MARKERS.has(next) &&
          next !== "," &&
          next !== ";"))
    ) {
      return "दो";
    }
    return undefined;
  }

  if (token === "आट") {
    const nextIsScaleOrUnit =
      next !== undefined &&
      (HUNDRED_MULTIPLIER_WORDS.has(next) ||
        THOUSAND_MULTIPLIER_WORDS.has(next) ||
        (PHONETIC_HUNDRED_TOKENS.has(next) &&
          (prevIsMod || (next2 !== undefined && Boolean(parseUnitToken(next2))))) ||
        Boolean(parseUnitToken(next)));
    if (prevIsMod || nextIsScaleOrUnit) {
      return "आठ";
    }
  }
  return undefined;
}

function isValidNumericTargetToken(token: string | undefined): boolean {
  if (!token) return false;
  if (/^\d+(?:\.\d+)?$/.test(token)) return true;
  if (MODIFIER_TARGET_CARDINALS.has(token)) return true;
  if (HUNDRED_MULTIPLIER_WORDS.has(token) || THOUSAND_MULTIPLIER_WORDS.has(token)) return true;
  return Boolean(parseUnitToken(token));
}

/**
 * Layer 3: Speech Transcript Validation and Repair Proposals.
 * Detects common Hindi/Hinglish ASR formatting & phonetic numerical errors
 * (e.g. "7:30 सौ ग्राम", "सादे साथ सौ ग्राम", "सबा साथ सो ग्राम", "सार्धे 800 ग्राम", "डो समोसे हटा देना")
 * strictly within valid numerical spans without leaking modifiers into product names.
 */
export function repairSpeechTranscript(
  rawText: string,
  normalizedTokens: readonly string[],
): RepairedTranscript {
  const repairedTokens: string[] = [];
  const uncertainByMarker: Record<string, UncertainNumberProposal> = {};
  let repairSeq = 0;

  for (let i = 0; i < normalizedTokens.length; i += 1) {
    const token = normalizeRepairTok(normalizedTokens[i])!;
    const next = normalizeRepairTok(normalizedTokens[i + 1]);
    const next2 = normalizeRepairTok(normalizedTokens[i + 2]);
    const prev = i > 0 ? normalizeRepairTok(normalizedTokens[i - 1]) : undefined;
    const prevRepaired = repairedTokens.length > 0 ? repairedTokens[repairedTokens.length - 1] : undefined;
    const prevWasMod = prevRepaired !== undefined && isFractionalModifierStem(prevRepaired);

    // 0a. Nasal/ambiguous modifier distortion ("समा 700 ग्राम"): never leak into product name;
    // preserve exact product while asking concise numeric confirmation (725 vs 700) without guessing.
    if (UNCERTAIN_SAWA_DISTORTIONS.has(token) && next !== undefined) {
      if (/^[1-9]00$/.test(next) && next2 !== undefined && parseUnitToken(next2)) {
        const base = Number(next);
        const marker = `__verbl_repair_${repairSeq++}__`;
        uncertainByMarker[marker] = {
          kind: "homophone",
          rawToken: `${token} ${next}`,
          reasonCode: "UNCERTAIN_NUMBER",
          candidates: [
            { label: `${base + 25}`, quantity: base + 25 },
            { label: `${base}`, quantity: base },
          ],
        };
        repairedTokens.push(marker);
        i += 1; // consume round hundred token cleanly
        continue;
      }
      if (isValidNumericTargetToken(next)) {
        repairedTokens.push("सवा");
        continue;
      }
    }

    // 0b. Bounded phonetic fractional-modifier & cardinal repair within numerical spans
    const modCanonical = MODIFIER_PHONETIC_CANONICAL[token];
    if (modCanonical) {
      const lookaheadCardinal =
        repairCardinalTokenInContext(normalizedTokens, i + 1, true) ?? next;
      if (isValidNumericTargetToken(lookaheadCardinal)) {
        repairedTokens.push(modCanonical);
        continue;
      }
    }

    const contextualCardinal = repairCardinalTokenInContext(normalizedTokens, i, prevWasMod);
    if (contextualCardinal) {
      repairedTokens.push(contextualCardinal);
      continue;
    }

    // 0c. Phonetic hundred multiplier ("सो" -> "सौ") strictly within numerical construction
    if (isHundredMultiplierContext(normalizedTokens, i, prevRepaired, prevWasMod) && PHONETIC_HUNDRED_TOKENS.has(token)) {
      repairedTokens.push("सौ");
      continue;
    }

    // 1. Bounded ASR Time-Format Repair
    // Do NOT touch genuine clock times ("at 7:45", "7:45 pm", "7:45 बजे") or genuine decimals ("7.45 kg").
    const colonMatch = token.match(/^([1-9]|1[0-2]):(15|30|45)$/);
    const dotMatch = token.match(/^([1-9])\.(15|30|45)$/);
    const matchedMinutes = Number((colonMatch ?? dotMatch)?.[2] ?? 0);
    const fracHundred = matchedMinutes === 15 ? 25 : matchedMinutes === 30 ? 50 : 75;
    const fracThousand = matchedMinutes === 15 ? 250 : matchedMinutes === 30 ? 500 : 750;
    const fracDecimal = matchedMinutes === 15 ? "25" : matchedMinutes === 30 ? "5" : "75";
    const nextIsTemporal = next !== undefined && TIME_TEMPORAL_MARKERS.has(next);
    const prevIsTemporalPrep = prev === "at" || prev === "बजे";
    const nextIsHundred = next !== undefined && HUNDRED_MULTIPLIER_WORDS.has(next);
    const nextIsThousand = next !== undefined && THOUSAND_MULTIPLIER_WORDS.has(next);
    const nextUnit = next !== undefined ? parseUnitToken(next) : undefined;
    const nextIsUnit = Boolean(nextUnit);
    const next2Unit = next2 !== undefined ? parseUnitToken(next2) : undefined;
    const next2IsUnit = Boolean(next2Unit);

    if (!nextIsTemporal && !prevIsTemporalPrep) {
      // Unambiguous: "7:30 सौ [ग्राम|context]" -> 750, "7:45 सौ [ग्राम|context]" -> 775, "7:30 हजार" -> 7500
      if (colonMatch && nextIsHundred && (next2IsUnit || normalizedTokens.length >= 3)) {
        const hour = Number(colonMatch[1]);
        repairedTokens.push(`${hour * 100 + fracHundred}`);
        i += 1; // consume misplaced "सौ"
        continue;
      }
      if (dotMatch && nextIsHundred && (next2IsUnit || normalizedTokens.length >= 3)) {
        const hour = Number(dotMatch[1]);
        repairedTokens.push(`${hour * 100 + fracHundred}`);
        i += 1;
        continue;
      }
      if ((colonMatch || dotMatch) && nextIsThousand && (next2IsUnit || normalizedTokens.length >= 3)) {
        const hour = Number((colonMatch ?? dotMatch)![1]);
        repairedTokens.push(`${hour * 1000 + fracThousand}`);
        i += 1;
        continue;
      }
      if (colonMatch && nextUnit && LARGE_UNIT_CANONICAL.has(nextUnit)) {
        const hour = Number(colonMatch[1]);
        repairedTokens.push(`${hour}.${fracDecimal}`);
        continue;
      }

      // Genuinely ambiguous time artifact without explicit scale ("7:45 ग्राम काजू कतली"): ask clarification cleanly
      if (colonMatch && (nextIsUnit || next2IsUnit)) {
        const hour = Number(colonMatch[1]);
        const fracVal = matchedMinutes === 15 ? 0.25 : matchedMinutes === 30 ? 0.5 : 0.75;
        const marker = `__verbl_repair_${repairSeq++}__`;
        uncertainByMarker[marker] = {
          kind: "time_format",
          rawToken: token,
          reasonCode: "UNCERTAIN_NUMBER",
          candidates: [
            { label: `${hour * 100 + fracHundred}`, quantity: hour * 100 + fracHundred },
            { label: `${hour}.${fracDecimal}`, quantity: hour + fracVal },
          ],
        };
        repairedTokens.push(marker);
        continue;
      }
    }

    // 2. Hindi Homophone Candidate ("साथ" vs "सात" / "साठ" in a quantity slot)
    // Never replace grammatical uses like "साथ में", "इसके साथ", or clause-final "साथ".
    if (
      token === "साथ" &&
      next !== undefined &&
      !NON_HOMOPHONE_FOLLOWERS.has(next) &&
      prev !== "के" &&
      prev !== "इसके" &&
      prev !== "उसके" &&
      (i === 0 ||
        normalizedTokens[i - 1] === "," ||
        normalizedTokens[i - 1] === ";" ||
        normalizedTokens[i - 1] === "और" ||
        normalizedTokens[i - 1] === "फिर" ||
        PROBABLE_ACTION_OR_UNIT_OR_COUNT_HINTS.has(next))
    ) {
      const marker = `__verbl_repair_${repairSeq++}__`;
      uncertainByMarker[marker] = {
        kind: "homophone",
        rawToken: token,
        reasonCode: "UNCERTAIN_NUMBER",
        candidates: [
          { label: "7", quantity: 7 },
          { label: "60", quantity: 60 },
        ],
      };
      repairedTokens.push(marker);
      continue;
    }

    repairedTokens.push(normalizedTokens[i]);
  }

  return {
    originalText: rawText,
    repairedTokens,
    uncertainByMarker,
  };
}
