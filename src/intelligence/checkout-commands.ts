import type { CustomerRecord } from "@/features/counter/api-client";
import { normalizeBoundedCheckoutPhrase } from "./conversational-vocab";
import {
  canonicalCrossScriptKey,
  convertDevanagariDigits,
  normalizeCatalogueKey,
  normalizeText,
} from "./normalizer";
import { parseTranscript } from "./parser";

export type CheckoutSettlementMethod = "CASH" | "DIGITAL" | "CREDIT";

export type CheckoutCommand =
  | { kind: "SELECT_SETTLEMENT"; method: CheckoutSettlementMethod }
  | { kind: "AMBIGUOUS_SETTLEMENT_ACK"; method: CheckoutSettlementMethod }
  | { kind: "SELECT_WALK_IN_CUSTOMER" }
  | { kind: "SELECT_CUSTOMER"; query: string; setSettlement?: "CREDIT" }
  | { kind: "PICK_CUSTOMER_OPTION"; optionNumber?: number; detailQuery?: string }
  | { kind: "CONFIRM_CREATE_CUSTOMER"; targetName?: string }
  | { kind: "REQUEST_CREATE_CUSTOMER"; targetName?: string }
  | { kind: "CANCEL_CREATE_CUSTOMER"; targetName?: string }
  | { kind: "ACKNOWLEDGE_PAYMENT"; explicitMethod?: "CASH" | "DIGITAL" }
  | {
      kind: "REVOKE_PAYMENT_OR_CONFIRMATION";
      reason: "payment_not_received" | "do_not_confirm" | "future_payment" | "conditional_or_question";
    }
  | { kind: "CONFIRM_SALE" }
  | { kind: "GENERIC_AFFIRMATIVE" }
  | { kind: "QUERY_TOTAL" }
  | { kind: "REFRESH_QUOTE" }
  | { kind: "READ_STATUS" }
  | { kind: "RETURN_TO_CART" }
  | { kind: "CANCEL_CHECKOUT" }
  | { kind: "PRINT_RECEIPT" }
  | { kind: "START_NEW_BILL" }
  | { kind: "CART_MUTATION_IN_CHECKOUT" }
  | { kind: "NO_ACTION" };

export type CustomerMatchResult =
  | { kind: "EXACT"; customer: CustomerRecord }
  | { kind: "AMBIGUOUS"; candidates: CustomerRecord[] }
  | { kind: "UNKNOWN"; extractedName: string };

export interface CheckoutCommandContext {
  awaitingCustomerCreationConfirmation?: boolean;
  customerCandidates?: readonly CustomerRecord[];
  activeSettlement?: CheckoutSettlementMethod;
  hasValidQuote?: boolean;
}

function boundedEditDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Array<number>(n + 1);
  const curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;
  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j += 1) prev[j] = curr[j];
  }
  return prev[n];
}

function titleCaseName(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, " ");
  if (!cleaned) return "";
  if (/[\u0900-\u097F]/u.test(cleaned)) return cleaned;
  return cleaned
    .split(" ")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ""))
    .join(" ");
}

const OPTION_NUMBER_MAP: Record<string, number> = {
  "1": 1,
  one: 1,
  first: 1,
  "first one": 1,
  पहला: 1,
  एक: 1,
  वन: 1,
  "2": 2,
  two: 2,
  second: 2,
  "second one": 2,
  दूसरा: 2,
  दो: 2,
  टू: 2,
  "3": 3,
  three: 3,
  third: 3,
  "third one": 3,
  तीसरा: 3,
  तीन: 3,
  थ्री: 3,
  "4": 4,
  four: 4,
  fourth: 4,
  चौथा: 4,
  चार: 4,
  फोर: 4,
  "5": 5,
  five: 5,
  fifth: 5,
  पांचवा: 5,
  पांचवां: 5,
  पांच: 5,
  फाइव: 5,
};

const NON_CUSTOMER_PREFIXES = new Set([
  "cash",
  "upi",
  "digital",
  "credit",
  "payment",
  "confirm",
  "complete",
  "finalize",
  "yes",
  "ok",
  "okay",
  "no",
  "cancel",
  "back",
  "return",
  "walk",
  "total",
  "print",
  "hello",
  "hi",
  "hey",
  "good",
  "thanks",
  "thank",
]);

function extractCustomerQuery(rawClean: string): { query: string; setSettlement?: "CREDIT" } | null {
  const trimmed = rawClean.trim();

  // Combined customer + credit ledger instruction (e.g. "रमेश के खाते में डाल दो", "Credit sale for Ramesh", "Put on Ramesh's account")
  const creditCustPatterns: RegExp[] = [
    /^(.+?)\s+(?:के|का)\s+खाते\s+में\s+(?:डाल\s*दो|लिख\s*(?:दो|लो)|कर\s*दो)$/u,
    /^(.+?)\s+(?:ke|ka)\s+khate\s+me(?:in)?\s+(?:daal\s*do|dal\s*do|likh\s*(?:do|lo)|kar\s*do)$/i,
    /^(?:credit(?:\s+(?:sale|bill|payment))?|on\s+credit)\s+(?:for|to)\s+(.+)$/i,
    /^(?:put(?:\s+(?:it|this|the\s+bill))?\s+on|add(?:\s+(?:it|this|the\s+bill))?\s+to|charge(?:\s+(?:it|this))?\s+to)\s+(.+?)(?:'s|\s+s)?\s+(?:account|credit(?:\s+account)?|tab|khata)$/i,
  ];
  for (const re of creditCustPatterns) {
    const match = trimmed.match(re);
    const cand = match?.[1]
      ?.replace(/(?:'s|\s+s)$/i, "")
      .replace(/^(?:the\s+|a\s+)/i, "")
      .trim();
    if (
      cand &&
      cand !== "ग्राहक" &&
      cand !== "कस्टमर" &&
      cand.toLowerCase() !== "customer" &&
      cand !== "खाते" &&
      !NON_CUSTOMER_PREFIXES.has(cand.toLowerCase().split(" ")[0] ?? "")
    ) {
      return { query: cand, setSettlement: "CREDIT" };
    }
  }

  const patterns: RegExp[] = [
    /^customer\s+ka\s+naam\s+(.+?)(?:\s+hai)?$/i,
    /^(?:the\s+)?customer(?:'s|\s+s)?\s+name\s+is\s+(.+)$/i,
    /^(?:select\s+)?customer(?:\s+(?:name|is))?\s+(.+)$/i,
    /^(?:make\s+(?:the\s+)?|put\s+(?:the\s+)?)?(?:bill|invoice)\s+in\s+(.+?)(?:'s|\s+s)?\s+name$/i,
    /^(?:make\s+(?:the\s+)?)?(?:bill|invoice)\s+(?:for|to)\s+(.+)$/i,
    /^select\s+(.+)$/i,
    /^(.+?)\s+ke\s+naam\s+se(?:\s+bill|\s+bil)?\s+(?:banao|bana\s+do|banaiye)$/i,
    /^(.+?)\s+ka\s+bill\s+(?:banao|bana\s+do|banaiye)$/i,
    /^(.+?)\s+ka\s+khata\s+(?:chuno|lagao|select\s+karo)$/i,
    /^(?:कस्टमर|ग्राहक)\s+का\s+नाम\s+(.+?)(?:\s+है)?$/u,
    /^(?:कस्टमर|ग्राहक)(?:\s+(?:का\s+नाम|नेम))?\s+(.+?)(?:\s+(?:है|सेलेक्ट\s+करो|चुनो))?$/u,
    /^(.+?)\s+के\s+नाम\s+से(?:\s+बिल)?\s+(?:बनाओ|बना\s+दो|बनाइए)$/u,
    /^(.+?)\s+का\s+बिल\s+(?:बनाओ|बना\s+दो|बनाइए)$/u,
    /^(.+?)\s+का\s+खाता\s+(?:चुनो|चुनें|लगाओ|सेलेक्ट\s+करो)$/u,
    /^नाम\s+(.+?)(?:\s+है)?$/u,
  ];
  for (const re of patterns) {
    const match = trimmed.match(re);
    if (match && match[1]) {
      const candidate = match[1]
        .replace(/^(?:is|hai|है|name|naam|नाम)\s+/i, "")
        .replace(/(?:'s|\s+s)$/i, "")
        .replace(/\s+(?:hai|है|please|ji|जी)$/i, "")
        .trim();
      const firstTok = candidate.toLowerCase().split(/\s+/)[0] ?? "";
      if (candidate && !NON_CUSTOMER_PREFIXES.has(firstTok) && !/^(?:option|number|choice)$/i.test(firstTok)) {
        return { query: candidate };
      }
    }
  }
  return null;
}

/**
 * Deterministic voice command parser dedicated to active checkout review/confirmation contexts.
 * Reuses normalized text rules and rejects item mutations cleanly instead of altering the cart underneath a quote.
 */
const NON_CREATION_TARGETS = new Set([
  "sale",
  "bill",
  "new bill",
  "a new bill",
  "the bill",
  "another bill",
  "transaction",
  "new transaction",
  "a new transaction",
  "order",
  "cart",
  "checkout",
  "payment",
  "quote",
  "invoice",
  "an invoice",
  "receipt",
  "it",
  "customer",
  "this customer",
  "a",
  "the",
  "new",
  "new customer",
  "a customer",
  "the customer",
  "a new customer",
  "the new customer",
]);

function sanitizeCreationTarget(rawTarget: string | undefined): string | undefined {
  if (!rawTarget) return undefined;
  const cleaned = rawTarget
    .replace(/^(?:named|called|naam|नाम)\s+/i, "")
    .replace(/\s+(?:please|ji|जी|ko|को)$/i, "")
    .trim();
  if (!cleaned) return undefined;
  if (NON_CREATION_TARGETS.has(cleaned.toLowerCase())) return undefined;
  return titleCaseName(cleaned);
}

function parseNegativeCustomerCreate(clean: string): { targetName?: string } | null {
  if (
    /^(?:(?:please\s+)?(?:do\s+not|don\s+t|don'?t)\s+(?:create|add)\s+(?:(?:the|a)\s+)?(?:new\s+)?(?:customer|it)|cancel\s+(?:customer\s+creation|creating\s+(?:(?:the|a)\s+)?(?:new\s+)?customer|new\s+customer)|skip\s+(?:creating\s+)?(?:(?:the|a)\s+)?(?:new\s+)?customer|(?:नया|न्यू)?\s*(?:ग्राहक|कस्टमर)(?:\s+(?:क्रिएट|ऐड))?\s*(?:मत\s+(?:बनाओ|बनाना|जोड़ो|जोडो|करो)|नहीं\s+(?:बनाना|बनाओ|चाहिए)|कैंसल(?:\s+करो)?|रद्द(?:\s+करो)?)|(?:customer|new\s+customer|naya\s+customer)\s+(?:mat\s+(?:banao|banana|karo)|nahi\s+(?:banana|banao)|cancel(?:\s+karo|\s+kar\s+do)?))$/u.test(
      clean,
    )
  ) {
    return {};
  }

  const namedNegPatterns: RegExp[] = [
    /^(?:please\s+)?(?:do\s+not|don\s+t|don'?t)\s+(?:create|add)\s+(.+?)(?:\s+as\s+(?:a\s+)?customer)?$/u,
    /^cancel\s+(?:creating|adding)\s+(.+?)(?:\s+as\s+(?:a\s+)?customer)?$/u,
    /^(.+?)\s+(?:को|के\s+नाम\s+से)\s+(?:नया\s+)?(?:ग्राहक|कस्टमर)\s+मत\s+(?:बनाओ|बनाना|जोड़ो|जोडो)$/u,
  ];
  for (const re of namedNegPatterns) {
    const m = clean.match(re);
    const target = sanitizeCreationTarget(m?.[1]);
    if (target && !NON_CUSTOMER_PREFIXES.has(target.toLowerCase().split(" ")[0] ?? "")) {
      return { targetName: target };
    }
  }
  return null;
}

function parseExplicitCustomerCreate(clean: string): { targetName?: string } | null {
  if (
    /^(?:(?:yes|yeah|ok|okay|please|haan|han|हाँ|हां)\s+)?(?:confirm\s+customer\s+creation|go\s+ahead(?:\s+and\s+create(?:\s+it|\s+(?:the|a|this)\s+(?:new\s+)?customer)?)?|create\s+it|(?:create|add)(?:\s+(?:the|a|this))?(?:\s+new)?\s+customer|(?:हाँ|हां)?\s*(?:नया|न्यू)?\s*(?:ग्राहक|कस्टमर)\s*(?:बना\s*दो|बनाओ|जोड़\s*दो|जोड\s*दो|ऐड\s*कर\s*दो|क्रिएट\s*कर\s*दो)|(?:new|naya)\s+customer\s+(?:bana\s*do|banao|create\s+kar\s*do)|(?:customer\s+)?create\s+kar\s*do|haan\s+(?:create\s+kar\s*do|bana\s*do)|कस्टमर\s+क्रिएट\s+कर\s*दो|न्यू\s+कस्टमर\s+बना\s*दो|क्रिएट\s+कर\s*दो|हाँ\s+क्रिएट\s+कर\s*दो)$/u.test(
      clean,
    )
  ) {
    return {};
  }

  const namedPatterns: RegExp[] = [
    /^(?:(?:yes|yeah|ok|please)\s+)?(?:create|add)\s+(?:(?:the|a)\s+)?(?:new\s+)?customer\s+(?:named|called)\s+(.+)$/u,
    /^(?:(?:yes|yeah|ok|please)\s+)?(?:create|add)\s+(.+?)\s+as\s+(?:a\s+)?(?:new\s+)?customer$/u,
    /^(?:(?:yes|yeah|ok|please)\s+)?(?:create|add)\s+(?:(?:the|a)\s+)?(?:new\s+)?customer\s+(.+)$/u,
    /^(?:(?:yes|yeah|ok|please)\s+)?create\s+(.+)$/u,
    /^(?:हाँ\s+)?(.+?)\s+(?:के\s+नाम\s+से|को)\s+(?:नया\s+)?(?:ग्राहक|कस्टमर)\s+(?:बना\s*दो|बनाओ|जोड़\s*दो|जोड\s*दो|क्रिएट\s*कर\s*दो)$/u,
    /^(?:haan\s+)?(.+?)\s+(?:ko|ke\s+naam\s+se)\s+(?:new\s+|naya\s+)?customer\s+(?:bana\s*do|banao|create\s+kar\s*do|add\s+kar\s*do)$/u,
    /^(?:नया|न्यू)\s*(?:ग्राहक|कस्टमर)\s+(.+?)\s+(?:बना\s*दो|बनाओ|जोड़\s*दो|जोड\s*दो)$/u,
    // Name-only creation request ("नया ग्राहक राहुल", "new customer Rahul") when no verb is spoken.
    /^(?:नया|न्यू)\s*(?:ग्राहक|कस्टमर)\s+(.+)$/u,
    /^(?:new|naya)\s+customer\s+(.+)$/i,
  ];
  for (const re of namedPatterns) {
    const m = clean.match(re);
    const target = sanitizeCreationTarget(m?.[1]);
    if (target && !NON_CUSTOMER_PREFIXES.has(target.toLowerCase().split(" ")[0] ?? "")) {
      return { targetName: target };
    }
  }
  return null;
}

export function parseCheckoutVoiceCommand(
  rawText: string,
  context: CheckoutCommandContext = {},
): CheckoutCommand {
  const normalizedClean = normalizeBoundedCheckoutPhrase(
    normalizeText(rawText)
      .replace(/,/g, " ")
      .replace(/[?!।.]+$/g, "")
      .replace(/\s+/g, " ")
      .trim(),
  );
  const clean = normalizedClean.replace(/^(?:please\s+)+|(?:\s+please)+$/gi, "").trim();
  if (!clean) return { kind: "NO_ACTION" };

  // 0. Explicit negative, future/hypothetical, conditional & question instructions MUST evaluate BEFORE positive matchers
  // so they also revoke any prior payment acknowledgement or confirmation target safely.
  if (
    /^(?:(?:the\s+)?(?:payment|cash|upi(?:\s+payment)?|digital\s+payment|money|funds)\s+(?:has\s+not|have\s+not|was\s+not|is\s+not|has\s+n?t|have\s+n?t|was\s+n?t|is\s+n?t|hasn\s+t|haven\s+t|wasn\s+t|isn\s+t)\s+(?:been\s+)?(?:received|arrived|come|settled|paid|completed)|(?:payment|cash|upi|money)\s+not\s+received|(?:payment|cash|upi(?:\s+payment)?|digital\s+payment|transaction)\s+(?:failed|is\s+pending|pending)|(?:i\s+)?(?:haven\s+t|have\s+not|did\s+not|didn\s+t|didn\s+not)\s+received?\s+(?:the\s+)?(?:payment|cash|upi(?:\s+payment)?|money|funds)|(?:cash|payment|upi)\s+(?:nahi\s+(?:mila|mili|hua|hui)(?:\s+hai)?|pending\s+hai|fail\s+ho\s+(?:gayi|gaya))|paise\s+(?:abhi\s+)?nahi\s+mile(?:\s+hain)?|payment\s+(?:fail\s+ho\s+gayi|abhi\s+baaki\s+hai)|(?:पेमेंट|कैश|नकद|यूपीआई(?:\s+(?:पेमेंट|भुगतान))?)\s+(?:अभी\s+)?नहीं\s+(?:मिली|मिला|हुआ|हुई)(?:\s+है)?|(?:payment|cash|upi)\s+नहीं\s+(?:आई|आया|मिली|मिला)(?:\s+है)?|पैसे\s+(?:अभी\s+)?नहीं\s+(?:मिले|मिली)(?:\s+हैं)?|पेमेंट\s+(?:फेल\s+हो\s+(?:गई|गया)|अभी\s+बाकी\s+है)|(?:अभी\s+)?(?:भुगतान|पेमेंट|पैसे|कैश|यूपीआई)\s+(?:अभी\s+)?बाकी\s+(?:है|हैं))$/u.test(
      clean,
    )
  ) {
    return { kind: "REVOKE_PAYMENT_OR_CONFIRMATION", reason: "payment_not_received" };
  }
  if (
    /^(?:(?:कैश|पैसे|रकम|पेमेंट)\s+(?:मिल\s+(?:जाएगा|जाएंगे|जायेगा|जायेंगे)|बाद\s+में\s+(?:मिलेगा|देंगे|देगा))|ग्राहक\s+(?:पैसे|कैश)\s+देगा|यूपीआई\s+(?:बाद\s+में\s+)?करेगा|(?:cash|payment)\s+mil\s+jayega|paise\s+(?:baad\s+mein\s+)?dega|upi\s+baad\s+mein\s+karega|baad\s+mein\s+(?:paise|cash|payment)\s+(?:dega|denge|milega|milenge|ayega)|बाद\s+में\s+पैसे\s+(?:देंगे|देगा|मिलेंगे)|पैसे\s+बाद\s+में\s+(?:मिलेंगे|देंगे|देगा)|(?:i|we|customer|he|she)\s+will\s+pay(?:\s+later)?|will\s+pay\s+later|(?:the\s+)?(?:payment|cash|upi(?:\s+payment)?|money)\s+will\s+(?:arrive|come|be\s+paid|be\s+received)(?:\s+later)?)$/u.test(
      clean,
    )
  ) {
    return { kind: "REVOKE_PAYMENT_OR_CONFIRMATION", reason: "future_payment" };
  }
  if (
    /^(?:(?:please\s+)?(?:do\s+not|don\s+t|don'?t)\s+(?:confirm|finalize|complete)(?:\s+the)?\s+(?:sale|bill|order|checkout)|(?:do\s+not|don\s+t|don'?t)\s+confirm|बिल\s+(?:क[ंन]्?[फफ़]र्म|फाइनल|पक्का|पूरा)\s+मत\s+(?:करो|करना|करिए|कीजिए)|बिल\s+मत\s+(?:क[ंन]्?[फफ़]र्म|फाइनल|पक्का)\s*(?:करो|करना|करिए|कीजिए)|सेल\s+क[ंन]्?[फफ़]र्म\s+मत\s+(?:करो|करना|करिए|कीजिए)|क[ंन]्?[फफ़]र्म\s+मत\s+(?:करो|करना|करिए|कीजिए)|अभी\s+(?:बिल\s+)?(?:क[ंन]्?[फफ़]र्म|फाइनल|पक्का)\s+(?:मत\s+(?:करो|करना)|नहीं\s+करना(?:\s+है)?)|अभी\s+मत\s+(?:क[ंन]्?[फफ़]र्म|फाइनल|पक्का)\s*(?:करो|करना|करिए|कीजिए)|(?:अभी\s+)?(?:क[ंन]्?[फफ़]र्म|फाइनल|पक्का)\s+नहीं\s+(?:करना|करो|करिए|कीजिए)(?:\s+है)?|(?:bill|sale|order)\s+(?:confirm|final)\s+nahi\s+(?:karna|karo|karna\s+hai))$/u.test(
      clean,
    )
  ) {
    return { kind: "REVOKE_PAYMENT_OR_CONFIRMATION", reason: "do_not_confirm" };
  }
  if (
    (/^(?:if|when|once|agar|yadi|अगर|यदि)\s+.+$/u.test(clean) &&
      /(?:payment|cash|upi|money|funds|confirm|finalize|bill|sale|पैसे|कैश|पेमेंट|यूपीआई|भुगतान|बिल|कन्फर्म|कनफर्म)/u.test(
        clean,
      )) ||
    /^(?:did|has|have|is|was|क्या|kya)\s+.*(?:payment|cash|upi|money|funds|paid|received|arrived|confirm|confirmed|पैसे|कैश|पेमेंट|यूपीआई|भुगतान|मिला|मिले|मिली|आया|आए|आई|हुआ|हुई|कन्फर्म|कनफर्म)/u.test(
      clean,
    ) ||
    (rawText.trim().endsWith("?") &&
      /(?:received|arrived|mil\s+gaya|mil\s+gayi|mil\s+gaye|aa\s+gaya|aa\s+gaye|ho\s+gaya|ho\s+gayi|confirm|finalize|pakka|कन्फर्म|कनफर्म|फाइनल|पक्का|मिल\s+गया|मिल\s+गए|मिली|प्राप्त)/u.test(
        clean,
      ))
  ) {
    return { kind: "REVOKE_PAYMENT_OR_CONFIRMATION", reason: "conditional_or_question" };
  }

  // 1. Explicit final sale confirmation phrases (NEVER generic "yes"/"ok"/"हाँ"/"कर दो")
  if (
    /^(?:confirm(?:\s+the|\s+this)?\s+(?:sale|bill|order|checkout|payment|transaction|invoice)|complete(?:\s+the|\s+this)?\s+(?:sale|bill|transaction|invoice)|finalize(?:\s+the|\s+this)?\s+(?:sale|bill|order|transaction|invoice)|finish(?:\s+the|\s+this)?\s+(?:sale|bill|transaction)|(?:bill|sale|transaction|invoice)\s+(?:confirm|final|finalize|complete|pakka)\s*(?:kar\s*do|karo|karde)?|बिल\s+(?:क[ंन]्?[फफ़]र्म|फाइनल|पक्का|पूरा)\s*(?:कर\s*दो|करो|कीजिए)?|बिक्री\s+(?:पूरी|क[ंन]्?[फफ़]र्म)\s*(?:कर\s*दो|करो|कीजिए)?|सेल\s+(?:क[ंन]्?[फफ़]र्म|फाइनल|पूरा)\s*(?:कर\s*दो|करो|कीजिए)?|लेन[\s-]?देन\s+(?:पूरा|क[ंन]्?[फफ़]र्म)\s*(?:कर\s*दो|करो|कीजिए)?|पेमेंट\s+क[ंन]्?[फफ़]र्म\s+करके\s+बिल\s+पूरा\s*(?:करो|कर\s*दो)|क[ंन]्?[फफ़]र्म(?:\s+द)?\s+सेल)$/u.test(
      clean,
    )
  ) {
    return { kind: "CONFIRM_SALE" };
  }

  // 2. Explicit negative customer creation ALWAYS evaluates before positive creation or customer matching
  const negativeCreate = parseNegativeCustomerCreate(clean);
  if (negativeCreate) {
    return {
      kind: "CANCEL_CREATE_CUSTOMER",
      ...(negativeCreate.targetName ? { targetName: negativeCreate.targetName } : {}),
    };
  }

  // 3. Explicit customer creation phrases (contextual confirmation vs context-free name request)
  const explicitCreate = parseExplicitCustomerCreate(clean);
  if (explicitCreate) {
    return {
      kind: context.awaitingCustomerCreationConfirmation
        ? "CONFIRM_CREATE_CUSTOMER"
        : "REQUEST_CREATE_CUSTOMER",
      ...(explicitCreate.targetName ? { targetName: explicitCreate.targetName } : {}),
    };
  }

  // 4. Short contextual confirmation/cancellation when explicitly waiting for create confirmation
  if (context.awaitingCustomerCreationConfirmation) {
    if (
      /^(?:yes|yeah|ok|okay|confirm|create|yes\s+create|haan|han|हाँ|हां|हाँ\s+बना\s+दो|बना\s+दो)$/u.test(
        clean,
      )
    ) {
      return { kind: "CONFIRM_CREATE_CUSTOMER" };
    }
    if (/^(?:no|nope|cancel|don\s+t\s+create|don'?t\s+create|skip|nahi|नहीं|मत\s+बनाओ|कैंसल|रहने\s+दो)$/u.test(clean)) {
      return { kind: "CANCEL_CREATE_CUSTOMER" };
    }
  }

  // 5. Cancel checkout / return to cart
  if (
    /^(?:back\s+to\s+(?:the\s+)?(?:cart|billing|bill)|return\s+to\s+(?:the\s+)?(?:cart|billing|bill)|go\s+back(?:\s+to\s+(?:the\s+)?(?:cart|billing|bill))?|edit\s+(?:the\s+)?(?:cart|bill|order)|(?:i\s+(?:want|need)\s+to\s+)?change\s+(?:the\s+)?(?:items|order|bill)|वापस\s+(?:(?:कार्ट|बिलिंग)\s+(?:पर|में)\s*(?:चलो|जाओ|आओ|जाना)|चलो)|(?:कार्ट|बिलिंग)\s+(?:पर|में)\s+वापस\s*(?:चलो|जाओ|आओ)|वापस\s+कार्ट\s*(?:में\s+जाओ|खोलो|चलो)|बिल\s+अभी\s+मत\s+बनाओ|बिल\s+बदलो|सामान\s+बदलो|wapas\s+chalo|wapas\s+kart\s+par\s+(?:chalo|jao)|cart\s+par\s+wapas\s+jao|kart\s+par\s+wapas\s+chalo|cart\s+(?:पर|में)\s+वापस\s+(?:चलो|जाओ))$/u.test(
      clean,
    )
  ) {
    return { kind: "RETURN_TO_CART" };
  }
  if (
    /^(?:cancel\s+checkout|close\s+checkout|cancel\s+bill|cancel|checkout\s+cancel(?:\s+karo|\s+kar\s+do)?|चेकआउट\s+(?:कैंसल|कैंस[िी]ल|रद्द)\s*(?:करो|कर\s*दो)?|बिल\s+कैंसल\s*(?:करो|कर\s*दो))$/u.test(
      clean,
    )
  ) {
    return { kind: "CANCEL_CHECKOUT" };
  }

  // 5b. Print receipt is only possible after the sale is committed; guide instead of silently ignoring.
  if (
    /^(?:print(?:\s+(?:the|this|my))?(?:\s+(?:last|previous))?\s+(?:bill|receipt|invoice)|print\s+(?:receipt|bill)|(?:(?:last|previous)\s+)?(?:bill|receipt|invoice)\s+print(?:\s+(?:kar\s*do|karo|kardo|do))?|bill\s+ki\s+copy\s+(?:nikal\s*do|print(?:\s+(?:kar\s*do|karo))?)|प्रिंट(?:\s+(?:द|लास्ट|प्रीवियस))?\s+(?:बिल|रसीद|रिसीट|इनवॉइस)|(?:(?:पिछला|पिछली|लास्ट)\s+)?(?:(?:बिल|रसीद|रिसीट|इनवॉइस)\s*प्रिंट(?:\s*(?:कर\s*दो|करो|करदे|कर\s*दे|कीजिए|करें))?|बिल\s+की\s+कॉपी\s+(?:निकाल\s*(?:दो|ओ)|प्रिंट(?:\s*(?:कर\s*दो|करो))?)|(?:रसीद|रिसीट|इनवॉइस)\s*निकाल\s*(?:दो|ओ)?))$/u.test(
      clean,
    )
  ) {
    return { kind: "PRINT_RECEIPT" };
  }

  // 5c. A new bill must never replace an unconfirmed review implicitly.
  if (
    /^(?:start(?:\s+a|\s+another)?\s*(?:new\s+bill|another\s+bill|new\s+transaction|(?:new|next)\s+order)|create\s+(?:a\s+)?new\s+bill|(?:new|next)\s+(?:bill|order)(?:\s+(?:banao|shuru\s*karo|shuru\s*kar\s*do))?|next\s+customer|naya\s+(?:bill|order)(?:\s+(?:shuru\s*karo|shuru\s*kar\s*do|banao))?|agla\s+(?:(?:bill|order)(?:\s+(?:shuru\s*karo|banao))?|grahak)|agle\s+grahak\s+ka\s+bill(?:\s+(?:banao|shuru\s*karo))?|नया\s+(?:बिल|ऑर्डर)(?:\s+(?:शुरू\s*करो|शुरू\s*कर\s*दो|बनाओ|बना\s*दो))?|अगला\s+(?:बिल|ऑर्डर)(?:\s+(?:शुरू\s*करो|शुरू\s*कर\s*दो|बनाओ|बना\s*दो))?|अगला\s+ग्राहक|अगले\s+ग्राहक\s+का\s+बिल(?:\s+(?:बनाओ|बना\s*दो|शुरू\s*करो|शुरू\s*कर\s*दो))?|न्यू\s+(?:बिल|ऑर्डर)(?:\s+(?:शुरू\s*करो|शुरू\s*कर\s*दो|बनाओ|बना\s*दो))?)$/u.test(
      clean,
    )
  ) {
    return { kind: "START_NEW_BILL" };
  }

  // 6. Ambiguous mixed cues or context-dependent completion ("कैश पेमेंट हाँ कर दो", or "कैश हो गया" without CASH quote context)
  if (
    /^(?:cash(?:\s+payment)?|कैश(?:\s+पेमेंट)?|नकद(?:\s+पेमेंट)?)\s+(?:हाँ|हां|ओके|ठीक\s+है|yes|ok|okay)(?:\s+(?:कर\s*दो|करो|है))?$/u.test(
      clean,
    )
  ) {
    return { kind: "AMBIGUOUS_SETTLEMENT_ACK", method: "CASH" };
  }
  if (/^(?:कैश\s+हो\s+गया(?:\s+है)?|कैश\s+पेमेंट\s+हो\s+गई(?:\s+है)?|cash\s+ho\s+gaya(?:\s+hai)?|cash\s+payment\s+ho\s+gayi(?:\s+hai)?)$/u.test(clean)) {
    if (context.activeSettlement === "CASH" && context.hasValidQuote) {
      return { kind: "ACKNOWLEDGE_PAYMENT", explicitMethod: "CASH" };
    }
    return { kind: "AMBIGUOUS_SETTLEMENT_ACK", method: "CASH" };
  }
  if (
    /^(?:(?:upi|digital)(?:\s+payment)?|यूपीआई(?:\s+पेमेंट)?|डिजिटल\s+पेमेंट)\s+(?:हाँ|हां|ओके|ठीक\s+है|yes|ok|okay)(?:\s+(?:कर\s*दो|करो|है))?$/u.test(
      clean,
    )
  ) {
    return { kind: "AMBIGUOUS_SETTLEMENT_ACK", method: "DIGITAL" };
  }
  if (
    /^(?:credit(?:\s+payment)?|उधार|क्रेडिट(?:\s+पेमेंट)?)\s+(?:हाँ|हां|ओके|ठीक\s+है|yes|ok|okay)(?:\s+(?:कर\s*दो|करो|है))?$/u.test(
      clean,
    )
  ) {
    return { kind: "AMBIGUOUS_SETTLEMENT_ACK", method: "CREDIT" };
  }

  // 7. Generic affirmatives detected separately so confirmation never fires silently on "yes"/"हाँ"/"कर दो"
  if (/^(?:yes|yeah|yep|ok|okay|sure|haan|han|haan\s+ji|कर\s*दो|kar\s*do|हाँ|हां|हाँ\s+जी|ठीक\s+है|अच्छा)$/u.test(clean)) {
    return { kind: "GENERIC_AFFIRMATIVE" };
  }

  // 8. Unambiguous payment acknowledgement (preserving explicit method cue when stated)
  if (
    /^(?:(?:(?:i|we)(?:\s+(?:ve|have))?\s+)?received\s+(?:the\s+)?cash(?:\s+payment)?|(?:the\s+)?cash(?:\s+payment)?\s+(?:has\s+been\s+)?received|(?:customer\s+(?:has\s+)?)?paid\s+(?:in|by)\s+cash|cash\s+(?:mil|aa)\s+gaya(?:\s+hai)?|customer\s+ne\s+cash\s+de\s+diya(?:\s+hai)?|कैश\s+(?:मिल|आ)\s+गया(?:\s+है)?|कैश\s+प्राप्त\s+हो\s+गया(?:\s+है)?|कैश\s+(?:पेमेंट\s+)?रिसीव्ड|कैश\s+पेमेंट\s+मिल\s+गई(?:\s+है)?|नकद(?:\s+भुगतान)?\s+(?:मिल\s+गया|प्राप्त\s+हो\s+गया)(?:\s+है)?|(?:ग्राहक|कस्टमर)\s+ने\s+(?:कैश|नकद)\s+दे\s+दिया(?:\s+है)?)$/u.test(
      clean,
    )
  ) {
    return { kind: "ACKNOWLEDGE_PAYMENT", explicitMethod: "CASH" };
  }
  if (
    /^(?:(?:(?:i|we)(?:\s+(?:ve|have))?\s+)?received\s+(?:the\s+)?(?:upi|digital|online)(?:\s+payment)?|(?:the\s+)?(?:upi|digital|online|qr)(?:\s+payment)?\s+(?:has\s+been\s+)?received|(?:customer\s+(?:has\s+)?)?paid\s+(?:by|via|through|in)\s+(?:upi|online|digital)|online\s+payment\s+ho\s+(?:gaya|gayi)(?:\s+hai)?|online\s+paise\s+(?:aa|mil)\s+gaye(?:\s+hain)?|upi\s+(?:ho\s+gaya|payment\s+mil\s+gayi)(?:\s+hai)?|upi\s+se\s+(?:paise|payment)\s+(?:aa|mil)\s+(?:gaye|gayi|gaya)(?:\s+hain|\s+hai)?|यूपीआई\s+(?:का\s+भुगतान|पेमेंट)\s+(?:मिल\s+(?:गया|गई)(?:\s+है)?|हो\s+(?:गई|गया)(?:\s+है)?|रिसीव्ड)|यूपीआई\s+से\s+(?:पैसे|पेमेंट)\s+(?:आ|मिल)\s+(?:गए|गई|गया)(?:\s+हैं|\s+है)?|यूपीआई\s+(?:मिल\s+(?:गया|गई)(?:\s+है)?|हो\s+गया(?:\s+है)?|रिसीव्ड)|ऑनलाइन\s+(?:पेमेंट\s+(?:मिल\s+(?:गया|गई)(?:\s+है)?|हो\s+(?:गई|गया)(?:\s+है)?|रिसीव्ड)|पैसे\s+(?:आ|मिल)\s+गए(?:\s+हैं)?)|डिजिटल\s+(?:पेमेंट|भुगतान)\s+(?:मिल\s+(?:गया|गई)(?:\s+है)?|हो\s+(?:गई|गया)(?:\s+है)?|प्राप्त\s+हो\s+गया(?:\s+है)?|रिसीव्ड))$/u.test(
      clean,
    )
  ) {
    return { kind: "ACKNOWLEDGE_PAYMENT", explicitMethod: "DIGITAL" };
  }
  if (
    /^(?:(?:(?:i|we)(?:\s+(?:ve|have))?\s+)?received\s+(?:the\s+)?(?:payment|money|funds)|(?:the\s+)?(?:payment|money|funds)\s+(?:has\s+been\s+)?received|payment\s+done|payment\s+completed|paid|received(?:\s+payment)?|payment\s+(?:mil\s+gaya|mil\s+gayi|aa\s+gayi|ho\s+gayi)(?:\s+hai)?|paise\s+(?:mil\s+gaye|aa\s+gaye)(?:\s+hain)?|पेमेंट\s+रिसीव्ड?|पेमेंट\s+(?:मिल|आ)\s+(?:गया|गई)(?:\s+है)?|(?:पूरे\s+)?पैसे\s+(?:मिल|आ)\s+गए(?:\s+हैं)?|पैसे\s+खाते\s+में\s+आ\s+गए(?:\s+हैं)?|पेमेंट\s+हो\s+(?:गया|गई)(?:\s+है)?|पेमेंट\s+प्राप्त\s+हुआ|रकम\s+प्राप्त\s+हुई)$/u.test(
      clean,
    )
  ) {
    return { kind: "ACKNOWLEDGE_PAYMENT" };
  }

  // 9. Settlement method selection
  if (
    /^(?:cash|cash\s+payment|(?:select|choose|use)\s+cash(?:\s+payment)?|pay(?:ment)?\s+(?:by|via|in)\s+cash|cash\s+(?:me(?:in)?\s+(?:payment\s+hai|kar\s+do|bill\s+(?:banao|bana\s+do))|payment\s+select\s+karo)|कैश|नकद|कैश\s+पेमेंट(?:\s+(?:है|कर\s*दो))?|कैश\s+में\s+(?:बिल\s+(?:बना\s*दो|बनाओ)|पेमेंट\s+है|कर\s*दो)|नकद\s+(?:भुगतान|कर\s*दो|में\s+(?:बिल\s+(?:बना\s*दो|बनाओ)|कर\s*दो))|पैसे\s+नकद\s+देंगे)$/u.test(
      clean,
    )
  ) {
    return { kind: "SELECT_SETTLEMENT", method: "CASH" };
  }
  if (
    /^(?:upi|digital|online|digital\s+payment|qr\s+payment|(?:select|choose|use)\s+(?:upi|digital|online)(?:\s+payment)?|pay(?:ment)?\s+(?:by|via|on)?\s*(?:upi|digital|online)|payment\s+online|online\s+(?:payment|kar\s+do)|upi\s+(?:payment|se\s+(?:payment(?:\s+hai)?|kar\s+do)|me(?:in)?\s+kar\s+do)|digital\s+payment\s+select\s+karo|यूपीआई|यू\s+पी\s+आई|ऑनलाइन|डिजिटल(?:\s+(?:पेमेंट|भुगतान))?|यूपीआई\s+(?:पेमेंट|भुगतान|से\s+(?:पेमेंट(?:\s+(?:है|कर\s*दो))?|कर\s*दो)|में\s+कर\s*दो)|ऑनलाइन\s+(?:पेमेंट|भुगतान|कर\s*दो)|क्यूआर\s+पेमेंट)$/u.test(
      clean,
    )
  ) {
    return { kind: "SELECT_SETTLEMENT", method: "DIGITAL" };
  }
  if (
    /^(?:credit|credit\s+payment|(?:select|choose|use)\s+credit(?:\s+payment)?|put(?:\s+it)?\s+on\s+(?:credit|(?:the\s+)?(?:customer(?:\s+s)?\s+)?tab)|add(?:\s+it)?\s+to\s+(?:the\s+)?(?:customer(?:\s+s)?\s+)?account|on\s+credit|udhar|udhaar|credit\s+(?:me(?:in)?\s+(?:bill\s+(?:banao|bana\s+do)|chalao|chala\s*do|kar\s*do|lagao)|pe\s+kar\s+do)|udha?ar\s+(?:kar\s+do|likh\s+(?:do|lo))|khate\s+me(?:in)?\s+(?:daal\s+do|dal\s+do|likh\s+(?:do|lo))|उधार|उधार\s+(?:कर\s*दो|लिख\s*(?:दो|लो)|में\s+(?:डाल\s+दो|बिल\s+बना\s+दो|कर\s*दो))|(?:ग्राहक\s+के\s+)?खाते\s+में\s+(?:डाल|लिख)\s+(?:दो|लो)|बाकी\s+लिख\s+(?:दो|लो)|क्रेडिट(?:\s+(?:पेमेंट|पर\s+कर\s*दो))?)$/u.test(
      clean,
    )
  ) {
    return { kind: "SELECT_SETTLEMENT", method: "CREDIT" };
  }

  // 7. Walk-in / clear customer selection
  if (
    /^(?:walk[\s-]+in(?:\s+customer)?|no\s+customer(?:\s+name)?|walk[\s-]+in\s+bill\s+(?:banao|bana\s+do)|बिना\s+(?:नाम|कस्टमर)\s+का\s+बिल|वॉक[\s-]+इन(?:\s+कस्टमर)?|कस्टमर\s+नहीं)$/u.test(
      clean,
    )
  ) {
    return { kind: "SELECT_WALK_IN_CUSTOMER" };
  }

  // 8. Candidate disambiguation pick (only when candidates exist)
  if (context.customerCandidates && context.customerCandidates.length > 0) {
    const optClean = convertDevanagariDigits(clean)
      .replace(/^(?:option|number|choice|ऑप्शन|नंबर)\s+/i, "")
      .trim();
    if (optClean in OPTION_NUMBER_MAP) {
      return { kind: "PICK_CUSTOMER_OPTION", optionNumber: OPTION_NUMBER_MAP[optClean] };
    }
    const digitsOnly = optClean.replace(/\D/g, "");
    if (digitsOnly.length >= 4) {
      return { kind: "PICK_CUSTOMER_OPTION", detailQuery: digitsOnly };
    }
  }

  // 9. Explicit customer name extraction (including combined "<name> के खाते में डाल दो" credit cues)
  const customerMatch = extractCustomerQuery(clean);
  if (customerMatch) {
    return {
      kind: "SELECT_CUSTOMER",
      query: customerMatch.query,
      ...(customerMatch.setSettlement ? { setSettlement: customerMatch.setSettlement } : {}),
    };
  }

  // 10. Query total, refresh quote, and checkout status queries
  if (
    /^(?:refresh(?:\s+(?:the\s+)?quote|\s+(?:the\s+)?bill)?|recalculate(?:\s+(?:the\s+)?quote)?|quote\s+refresh(?:\s+karo|\s+kar\s+do)?|कोट्स?\s+रिफ्रेश\s*(?:करो|कर\s*दो)?|रिफ्रेश\s*(?:कोट|बिल)?)$/u.test(
      clean,
    )
  ) {
    return { kind: "REFRESH_QUOTE" };
  }
  if (
    /^(?:(?:read|check)\s+(?:checkout\s+)?status|checkout\s+status|what(?:\s+is|\s+s|'s|s)\s+(?:missing|pending|left|next)|status(?:\s+batao|\s+बताओ)?)$/u.test(
      clean,
    )
  ) {
    return { kind: "READ_STATUS" };
  }
  if (
    /^(?:total(?:\s+amount)?|final\s+total|what(?:\s+is|\s+s|'s|s)\s+the\s+total|tell\s+me\s+the\s+total|how\s+much(?:\s+is\s+(?:the\s+)?(?:total|bill))?|(?:total|bill)\s+kitn(?:a|e)\s+(?:hai|ka\s+hai|hua)|kitn(?:e|a)\s+(?:paise\s+hue|dena\s+hai|bill\s+hua)|व्हाट\s+(?:इस|इज|इज़)\s+(?:द\s+)?टोटल|व्हाट्स\s+द\s+टोटल|टेल\s+मी\s+द\s+टोटल|टोटल\s+अमाउंट|कुल\s+(?:कितना(?:\s+(?:हुआ|है))?|रकम\s+कितनी\s+है)|टोटल\s+(?:कितना\s+(?:है|हुआ)|बताओ)|बिल\s+(?:कितना\s+हुआ|कितने\s+का\s+है)|कितने\s+पैसे\s+हुए|कितना\s+देना\s+है)$/u.test(
      clean,
    )
  ) {
    return { kind: "QUERY_TOTAL" };
  }

  // 11. Detect cart item mutation attempts so they are explicitly rejected rather than lost or applied quietly
  const firstWord = clean.split(/\s+/)[0] ?? "";
  const cartParsed = parseTranscript(rawText);
  if (
    !cartParsed.tooManyClauses &&
    cartParsed.clauses.some(
      (c) =>
        (c.kind === "ADD_ITEM" && (c.hasOrderCue || Boolean(c.quantity))) ||
        c.kind === "REMOVE_ITEM" ||
        c.kind === "INCREMENT_QUANTITY" ||
        c.kind === "DECREMENT_QUANTITY" ||
        c.kind === "SET_QUANTITY" ||
        c.kind === "UNDO",
    )
  ) {
    return { kind: "CART_MUTATION_IN_CHECKOUT" };
  }

  // 12. When customer disambiguation is active, allow speaking the distinguishing customer name directly
  if (
    context.customerCandidates &&
    context.customerCandidates.length > 0 &&
    !NON_CUSTOMER_PREFIXES.has(firstWord) &&
    !/^(?:hello|hi|good\s+morning|good\s+evening|thanks|thank\s+you)$/i.test(clean)
  ) {
    return { kind: "SELECT_CUSTOMER", query: clean };
  }

  return { kind: "NO_ACTION" };
}

export function doCustomerNamesMatch(spokenName: string, pendingName: string): boolean {
  const normA = normalizeCatalogueKey(spokenName);
  const normB = normalizeCatalogueKey(pendingName);
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  const crossA = canonicalCrossScriptKey(normA);
  const crossB = canonicalCrossScriptKey(normB);
  if (!crossA || !crossB) return false;
  if (crossA === crossB) return true;
  if (crossA.length >= 4 && crossB.length >= 4 && boundedEditDistance(crossA, crossB) <= 1) {
    return true;
  }
  return false;
}

/**
 * Matches a spoken customer name against active store customers using cross-script normalization.
 * Never selects an arbitrary customer when multiple candidates match or on a low-confidence fuzzy match.
 */
export function matchCustomerForCheckout(
  query: string,
  customers: readonly CustomerRecord[],
): CustomerMatchResult {
  const normQuery = normalizeCatalogueKey(query);
  const crossQuery = canonicalCrossScriptKey(normQuery);
  const extractedName = titleCaseName(query);

  if (!normQuery) {
    return { kind: "UNKNOWN", extractedName };
  }

  // 1. Exact full-name match (direct or cross-script)
  const exact = customers.filter((c) => {
    const normName = normalizeCatalogueKey(c.name);
    const crossName = canonicalCrossScriptKey(normName);
    return normName === normQuery || (crossQuery.length >= 2 && crossName === crossQuery);
  });
  if (exact.length === 1) return { kind: "EXACT", customer: exact[0] };
  if (exact.length > 1) return { kind: "AMBIGUOUS", candidates: exact.slice(0, 5) };

  // 2. Prefix / token match (only unambiguous when a single customer matches cleanly)
  const qTokens = crossQuery.split(" ").filter((t) => t.length >= 2);
  const tokenMatches = customers.filter((c) => {
    const crossName = canonicalCrossScriptKey(normalizeCatalogueKey(c.name));
    if (!crossName) return false;
    const nameTokens = crossName.split(" ").filter(Boolean);
    return (
      qTokens.length > 0 &&
      qTokens.every((qt) => nameTokens.some((nt) => nt === qt || (qt.length >= 3 && nt.startsWith(qt))))
    );
  });
  if (tokenMatches.length === 1) return { kind: "EXACT", customer: tokenMatches[0] };
  if (tokenMatches.length > 1) return { kind: "AMBIGUOUS", candidates: tokenMatches.slice(0, 5) };

  // 3. Bounded cross-script phonetic similarity -> require operator confirmation (never auto-select)
  const fuzzy: { customer: CustomerRecord; dist: number }[] = [];
  if (crossQuery.length >= 4) {
    for (const c of customers) {
      const crossName = canonicalCrossScriptKey(normalizeCatalogueKey(c.name));
      if (crossName.length < 4) continue;
      const dist = boundedEditDistance(crossQuery, crossName);
      const maxLen = Math.max(crossQuery.length, crossName.length);
      if (dist <= 2 && dist / maxLen <= 0.3) {
        fuzzy.push({ customer: c, dist });
      }
    }
  }
  if (fuzzy.length > 0) {
    fuzzy.sort((a, b) => a.dist - b.dist || a.customer.name.localeCompare(b.customer.name));
    return {
      kind: "AMBIGUOUS",
      candidates: fuzzy.slice(0, 5).map((f) => f.customer),
    };
  }

  return { kind: "UNKNOWN", extractedName };
}

/**
 * Concise human-readable intent label rendered alongside raw transcript inside CheckoutDialog.
 */
export function describeCheckoutCommandIntent(cmd: CheckoutCommand): string | null {
  switch (cmd.kind) {
    case "SELECT_SETTLEMENT":
      return `Settlement -> ${cmd.method === "DIGITAL" ? "Digital / UPI" : cmd.method === "CREDIT" ? "Credit" : "Cash"}`;
    case "AMBIGUOUS_SETTLEMENT_ACK":
      return `Settlement cue (${cmd.method}) — payment receipt not marked`;
    case "SELECT_WALK_IN_CUSTOMER":
      return "Customer -> Walk-in";
    case "SELECT_CUSTOMER":
      return cmd.setSettlement === "CREDIT"
        ? `Credit + Customer -> ${cmd.query}`
        : `Find customer: ${cmd.query}`;
    case "PICK_CUSTOMER_OPTION":
      return cmd.optionNumber ? `Select customer option ${cmd.optionNumber}` : `Filter customer: ${cmd.detailQuery}`;
    case "CONFIRM_CREATE_CUSTOMER":
      return cmd.targetName
        ? `Create & select customer (${cmd.targetName})`
        : "Create & select customer";
    case "REQUEST_CREATE_CUSTOMER":
      return cmd.targetName
        ? `Check customer before creating (${cmd.targetName})`
        : "Request new customer name";
    case "CANCEL_CREATE_CUSTOMER":
      return "Cancel creating customer";
    case "ACKNOWLEDGE_PAYMENT":
      return cmd.explicitMethod
        ? `Payment acknowledgement (${cmd.explicitMethod === "DIGITAL" ? "UPI" : "Cash"})`
        : "Payment acknowledgement";
    case "REVOKE_PAYMENT_OR_CONFIRMATION":
      return cmd.reason === "payment_not_received"
        ? "Payment not received — authorization cleared"
        : cmd.reason === "future_payment"
          ? "Future payment not marked received — authorization cleared"
          : cmd.reason === "conditional_or_question"
            ? "Question or conditional — payment/sale not confirmed"
            : "Sale confirmation withheld — authorization cleared";
    case "CONFIRM_SALE":
      return "Explicit sale confirmation";
    case "GENERIC_AFFIRMATIVE":
      return "Generic affirmative (requires explicit confirmation)";
    case "QUERY_TOTAL":
      return "Read-only total query";
    case "REFRESH_QUOTE":
      return "Refresh quote";
    case "READ_STATUS":
      return "Read checkout status";
    case "RETURN_TO_CART":
      return "Back to cart";
    case "CANCEL_CHECKOUT":
      return "Cancel checkout";
    case "PRINT_RECEIPT":
      return "Print receipt (after committing the bill)";
    case "START_NEW_BILL":
      return "Start new bill (after committing the bill)";
    case "CART_MUTATION_IN_CHECKOUT":
      return "Item change blocked during checkout";
    case "NO_ACTION":
    default:
      return null;
  }
}
