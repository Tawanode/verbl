import type { CartSnapshot } from "../application/cart";
import type { CatalogueEntry } from "../application/repositories";
import { filterEntriesBySelector, matchCatalogue } from "./catalogue-matcher";
import type { ParsedClause } from "./contracts";
import { normalizeCommand } from "./normalizer";
import { isNumberToken } from "./numbers";
import { parseTranscript } from "./parser";
import { generatePhoneticRecoveryCandidates, hasCheckoutPhoneticEvidence } from "./phonetic-recovery";
import { parseUnitToken } from "./units";

export interface RecognitionAlternative {
  text: string;
  confidence?: number;
}

export type AlternativeEvaluation =
  | { status: "selected"; text: string; reason: "primary" | "alternative_matched" }
  | { status: "conflict"; candidates: RecognitionAlternative[] };

interface ClauseSignature {
  score: number;
  fingerprint: string;
}

function evaluateClause(
  clause: ParsedClause,
  catalogue: readonly CatalogueEntry[],
  cart: CartSnapshot | null,
): ClauseSignature {
  switch (clause.kind) {
    case "UNDO":
    case "PREPARE_CHECKOUT":
    case "DISCARD_PENDING":
    case "QUERY_CART":
    case "PRINT_INVOICE":
    case "START_NEW_BILL":
      return { score: 3, fingerprint: clause.kind };

    case "RESOLVE_VARIANT": {
      if (!cart || cart.pending.length === 0) {
        return { score: 0, fingerprint: `RESOLVE_NO_PENDING` };
      }
      const matches = cart.pending.flatMap((p) => {
        const entries = p.candidateIds
          .map((id) => catalogue.find((c) => c.variantId === id))
          .filter((e): e is CatalogueEntry => Boolean(e));
        return filterEntriesBySelector(entries, clause.selector);
      });
      if (matches.length === 1) {
        return { score: 4, fingerprint: `RESOLVE:${matches[0].variantId}` };
      }
      return { score: 1, fingerprint: `RESOLVE_AMBIG:${clause.selector.pricePoint ?? ""}` };
    }

    case "ADD_ITEM": {
      const m = matchCatalogue(clause.phrase, catalogue, clause.selector, clause.unit);
      const qtyKey = clause.quantity?.ok
        ? `${clause.quantity.value.numerator}/${clause.quantity.value.denominator}`
        : "none";
      if (clause.uncertainNumber) {
        return {
          score: 1,
          fingerprint: `UNCERTAIN:${m.kind === "EXACT" ? m.entry.variantId : clause.phrase}:${clause.uncertainNumber.rawToken}`,
        };
      }
      if (m.kind === "EXACT") {
        const hasQty = clause.quantity?.ok ? 1 : 0;
        return {
          score: hasQty ? 4 : 2,
          fingerprint: `ADD:${m.entry.variantId}:${qtyKey}:${clause.unit ?? m.entry.displayUnit}`,
        };
      }
      if (m.kind === "AMBIGUOUS") {
        return {
          score: 3,
          fingerprint: `AMBIG:${m.candidates.map((c) => c.variantId).join(",")}:${qtyKey}`,
        };
      }
      if (m.kind === "FUZZY") {
        return { score: 1, fingerprint: `FUZZY:${m.candidates[0].variantId}:${qtyKey}` };
      }
      return { score: 0, fingerprint: `UNKNOWN:${clause.phrase}` };
    }

    case "SET_QUANTITY":
    case "INCREMENT_QUANTITY":
    case "DECREMENT_QUANTITY": {
      if (clause.uncertainNumber) {
        return {
          score: 1,
          fingerprint: `UNCERTAIN_${clause.kind}:${clause.phrase}:${clause.uncertainNumber.rawToken}`,
        };
      }
      const qtyKey = clause.quantity?.ok
        ? `${clause.quantity.value.numerator}/${clause.quantity.value.denominator}`
        : clause.kind === "SET_QUANTITY" && clause.scaleMultiplier
          ? `scale:${clause.scaleMultiplier.numerator}/${clause.scaleMultiplier.denominator}`
          : "none";
      const lineMatch = cart?.items.find((l) =>
        l.label.toLowerCase().includes(clause.phrase) ||
        l.productName.toLowerCase().includes(clause.phrase),
      );
      const catMatch = clause.phrase ? matchCatalogue(clause.phrase, catalogue, clause.selector, clause.unit) : null;
      const hasMathOrQty = Boolean(
        clause.quantity?.ok ||
        (clause.kind === "SET_QUANTITY" && (clause.halfOfCurrent || clause.scaleMultiplier)) ||
        (clause.kind === "INCREMENT_QUANTITY" && clause.percentageDelta) ||
        (clause.kind === "DECREMENT_QUANTITY" && (clause.fractionOfCurrent || clause.percentageDelta)),
      );
      return {
        score: lineMatch && hasMathOrQty ? 4 : hasMathOrQty && catMatch?.kind === "EXACT" ? 3 : 2,
        fingerprint: `${clause.kind}:${lineMatch?.variant_id ?? clause.phrase}:${qtyKey}`,
      };
    }

    case "PROVIDE_QUANTITY":
      return {
        score: clause.quantity.ok ? 3 : 1,
        fingerprint: clause.quantity.ok
          ? `PROVIDE_QTY:${clause.quantity.value.numerator}/${clause.quantity.value.denominator}:${clause.unit ?? ""}`
          : "INVALID_QTY",
      };

    case "REMOVE_ITEM":
      return { score: 3, fingerprint: `REMOVE:${clause.phrase}` };

    case "REJECT":
      return { score: 0, fingerprint: `REJECT:${clause.reasonCode}` };
  }
}

function intentFamily(c: ParsedClause): string {
  const kind = c.kind === "REJECT" ? c.intent : c.kind;
  return kind === "REMOVE_ITEM" || kind === "DECREMENT_QUANTITY" ? "REMOVE_OR_DEC" : kind;
}

function evaluateTranscript(
  text: string,
  catalogue: readonly CatalogueEntry[],
  cart: CartSnapshot | null,
) {
  const parsed = parseTranscript(text);
  if (parsed.tooManyClauses || parsed.clauses.length === 0) {
    return { mayRecover: false, intents: "", allResolved: false, key: "INVALID" };
  }
  const sigs = parsed.clauses.map((c) => evaluateClause(c, catalogue, cart));
  const allResolved = sigs.every((s) => s.score >= 3);
  return {
    mayRecover: parsed.clauses.every((c) => {
      if (c.kind === "ADD_ITEM") return Boolean(c.hasOrderCue || c.uncertainNumber);
      if (c.kind !== "REJECT") return true;
      // A damaged quantity + unit can still anchor a catalogue correction.
      const tokens = c.raw.split(" ");
      return c.intent === "ADD_ITEM" && tokens.some(isNumberToken) && tokens.some((t) => parseUnitToken(t));
    }),
    intents: parsed.clauses.map(intentFamily).join("|"),
    allResolved,
    key: sigs.map((s) => s.fingerprint).join("|"),
  };
}

/**
 * Evaluates recognition alternatives and bounded context-aware phonetic recovery
 * candidates without mutating cart state.
 * - Fast path: unambiguous primary resolution without numerical uncertainty returns at once.
 * - Verification/Recovery path: evaluates STT alternatives and bounded phonetic
 *   recovery candidates via non-mutating semantic scoring.
 * - Conflict guard: surfaces explicit choices whenever materially different
 *   quantities or products remain plausible.
 */
export function selectBestTranscriptAlternative(
  alternatives: readonly RecognitionAlternative[],
  catalogue: readonly CatalogueEntry[],
  cart: CartSnapshot | null,
  lowConfidenceNumeric = false,
): AlternativeEvaluation {
  const cleaned = alternatives
    .map((a) => ({ text: a.text.trim(), confidence: a.confidence }))
    .filter((a) => a.text.length > 0);

  if (cleaned.length === 0) {
    return { status: "selected", text: "", reason: "primary" };
  }

  const primary = cleaned[0];
  const primaryEval = evaluateTranscript(primary.text, catalogue, cart);
  if (!primaryEval.allResolved && !primaryEval.mayRecover) {
    return { status: "selected", text: primary.text, reason: "primary" };
  }

  const scored = cleaned.map((alt) => ({
    alt,
    eval: evaluateTranscript(alt.text, catalogue, cart),
  }));

  // An alternative may clarify an ordering slot. It cannot introduce a different
  // operation when the operator's primary transcript is unresolved.
  let exactResolved = scored.filter((item) => item.eval.allResolved &&
    (primaryEval.allResolved || item.eval.intents === primaryEval.intents));
  let distinctKeys = new Set(exactResolved.map((item) => item.eval.key));

  // If primary failed or had low numerical confidence and no clean alternative already matched,
  // try bounded context-sensitive phonetic recovery against the active store catalogue.
  if (!primaryEval.allResolved && exactResolved.length === 0) {
    const phoneticTexts = generatePhoneticRecoveryCandidates(primary.text, catalogue);
    if (phoneticTexts.length > 0) {
      const checkoutEvidence = hasCheckoutPhoneticEvidence(primary.text, catalogue);
      const phoneticScored = phoneticTexts.map((text) => ({
        alt: { text, confidence: undefined },
        eval: evaluateTranscript(text, catalogue, cart),
      }));
      const phoneticResolved = phoneticScored.filter(
        (item) =>
          item.eval.allResolved &&
          (item.eval.intents === primaryEval.intents ||
            (checkoutEvidence && item.eval.intents === "PREPARE_CHECKOUT")),
      );
      if (phoneticResolved.length > 0) {
        exactResolved = phoneticResolved;
        distinctKeys = new Set(exactResolved.map((item) => item.eval.key));
      }
    }
  }

  // If multiple alternatives imply materially different products or quantities -> ask operator
  if (distinctKeys.size > 1) {
    const seenTexts = new Set<string>();
    const candidates: RecognitionAlternative[] = [];
    for (const item of exactResolved) {
      const k = item.alt.text.toLowerCase();
      if (!seenTexts.has(k)) {
        seenTexts.add(k);
        candidates.push(item.alt);
      }
    }
    if (candidates.length > 1) {
      return { status: "conflict", candidates: candidates.slice(0, 3) };
    }
  }

  // Fast path: primary itself resolved cleanly and no conflicting exact alternative exists
  if (primaryEval.allResolved && distinctKeys.size <= 1) {
    if (/\d{1,2}:30\b/.test(primary.text)) {
      const cleanerAlt = exactResolved.find(
        (item) => item.eval.key === primaryEval.key && !/\d{1,2}:30\b/.test(item.alt.text),
      );
      if (cleanerAlt) {
        return { status: "selected", text: cleanerAlt.alt.text, reason: "alternative_matched" };
      }
    }
    // If Whisper flagged numerical uncertainty and provided a second differing alternative not already identical
    if (lowConfidenceNumeric && cleaned.length > 1) {
      const uniqueAlts = cleaned.filter(
        (c, idx, arr) => arr.findIndex((x) => x.text.toLowerCase() === c.text.toLowerCase()) === idx,
      );
      if (uniqueAlts.length > 1 && uniqueAlts.every((a) => evaluateTranscript(a.text, catalogue, cart).key !== primaryEval.key)) {
        return { status: "conflict", candidates: uniqueAlts.slice(0, 3) };
      }
    }
    return { status: "selected", text: primary.text, reason: "primary" };
  }

  // Primary was incomplete/fuzzy/unknown, while one unambiguous alternative or phonetic recovery matched cleanly
  if (!primaryEval.allResolved && exactResolved.length >= 1) {
    return {
      status: "selected",
      text: exactResolved[0].alt.text,
      reason: "alternative_matched",
    };
  }

  return { status: "selected", text: primary.text, reason: "primary" };
}

/**
 * Determines whether a finalized speech fragment looks incomplete (e.g. only
 * "750 gram", "साढ़े सात सौ ग्राम", or trailing conjunction "aur") so the
 * session controller can briefly coalesce a natural pause before dispatching.
 */
export function isLikelyIncompleteFragment(
  text: string,
  catalogue: readonly CatalogueEntry[],
  hasPending: boolean,
): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;

  const { tokens } = normalizeCommand(trimmed);
  if (tokens.length === 0) return false;
  const last = tokens[tokens.length - 1].text;

  // Ends with an unfinished conjunction, postposition, or bare action stem
  if (
    last === "aur" ||
    last === "and" ||
    last === "और" ||
    last === "add" ||
    last === "daalo" ||
    last === "में" ||
    last === "से" ||
    last === "mein" ||
    last === "se" ||
    last === "बना" ||
    last === "हटा" ||
    last === "कम" ||
    last === "डाल" ||
    last === "निकाल" ||
    last === "कर" ||
    last === "bill" ||
    last === "बिल"
  ) {
    return true;
  }

  // Only a leading modifier like "साढ़े" or "साड़े" or "nahi"
  if (
    tokens.length === 1 &&
    (last === "साढ़े" ||
      last === "साढे" ||
      last === "साड़े" ||
      last === "साडे" ||
      last === "sadhe" ||
      last === "saade" ||
      last === "sade" ||
      last === "सवा" ||
      last === "सव्वा" ||
      last === "sawa" ||
      last === "पौने" ||
      last === "paune" ||
      last === "nahi" ||
      last === "नहीं")
  ) {
    return true;
  }

  const parsed = parseTranscript(trimmed);
  if (parsed.clauses.length === 1) {
    const c = parsed.clauses[0];
    // Standalone number+unit with no product ("750 gram", "साढ़े सात सौ ग्राम") when no slot awaits quantity
    if (
      !hasPending &&
      ((c.kind === "PROVIDE_QUANTITY") || (c.kind === "REJECT" && c.reasonCode === "NO_ACTION"))
    ) {
      if (tokens.some((t) => isNumberToken(t.text) || Boolean(parseUnitToken(t.text)))) {
        return true;
      }
    }
    // Single bare number when NO clarification is pending might be the start of "750 ... gram kaju katli"
    if (c.kind === "RESOLVE_VARIANT" && !hasPending && tokens.length <= 2) {
      return true;
    }
    // Product with no quantity when it's not a pending clarification resolution
    if (c.kind === "ADD_ITEM" && !c.quantity && !c.selector && !hasPending) {
      const m = matchCatalogue(c.phrase, catalogue);
      if (m.kind === "EXACT" || m.kind === "AMBIGUOUS") {
        return true;
      }
    }
  }

  return false;
}
