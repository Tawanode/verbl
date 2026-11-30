import type { CartSnapshot, LanguageStep } from "../application/cart";
import { storedProposal, type Outcome, type PendingProposal } from "../application/cart-contracts";
import type { CatalogueEntry } from "../application/repositories";
import { normalizeQuantity, type Quantity } from "../domain/commerce";
import {
  filterEntriesBySelector,
  matchCatalogue,
  matchScopedCandidatesFuzzy,
  phraseMatchesCatalogueEntry,
} from "./catalogue-matcher";
import type {
  ContextualRefKind,
  ParsedClause,
  ParsedNumberResult,
  ScaleRatio,
  TargetSelector,
  UncertainNumberSpec,
} from "./contracts";
import { normalizeCatalogueKey } from "./normalizer";
import { isNonProductGrammaticalPhrase } from "./parser";
import { unitDimension } from "./units";

function toDomainQuantity(parsed: ParsedNumberResult, unit: string): Quantity {
  if (!parsed.ok) {
    throw new Error("Cannot convert invalid parsed number to domain quantity.");
  }
  return {
    numerator: parsed.value.numerator,
    denominator: parsed.value.denominator,
    unit,
  };
}

function canonicalBaseUnit(dimension: string, displayUnit: string): string {
  if (dimension === "MASS") return "g";
  if (dimension === "VOLUME") return "mL";
  if (dimension === "LENGTH") return "cm";
  return displayUnit;
}

function defaultEntryUnit(entry: CatalogueEntry): string {
  if (entry.dimension === "COUNT") return entry.displayUnit;
  if (entry.dimension === "MASS") return "g";
  if (entry.dimension === "VOLUME") return "mL";
  if (entry.dimension === "LENGTH") return "cm";
  return entry.displayUnit;
}

function formatQtyLabel(qty: number, unit?: string): string {
  if (!unit) return String(qty);
  if (unit === "g") return `${qty} ग्राम`;
  if (unit === "kg") return `${qty} किलो`;
  if (unit === "L") return `${qty} लीटर`;
  if (unit === "mL") return `${qty} ml`;
  if (unit === "cm") return `${qty} cm`;
  if (unit === "m") return `${qty} m`;
  return String(qty);
}

function buildRepairOptions(spec: UncertainNumberSpec, unit: string): PendingProposal["repairOptions"] {
  return spec.candidates.map((c) => {
    const candidateUnit = c.unit ?? unit;
    const isWhole = Number.isInteger(c.quantity);
    const quantity: Quantity = isWhole
      ? { value: c.quantity, unit: candidateUnit }
      : { value: String(c.quantity), unit: candidateUnit };
    return {
      label: formatQtyLabel(c.quantity, candidateUnit),
      quantity,
    };
  });
}

function selectorMatchesCartLine(
  line: CartSnapshot["items"][number],
  catalogueById: Map<string, CatalogueEntry>,
  selector?: TargetSelector,
): boolean {
  if (!selector) return true;
  const entry = catalogueById.get(line.variant_id);
  if (!entry) return false;
  return filterEntriesBySelector([entry], selector).length === 1;
}

function matchCartLines(
  phrase: string,
  cart: CartSnapshot,
  catalogueById: Map<string, CatalogueEntry>,
  options: {
    selector?: TargetSelector;
    unitHint?: string;
    contextualRef?: ContextualRefKind;
    previous?: readonly Outcome[];
    focusVariantId?: string | null;
  } = {},
): CartSnapshot["items"] {
  const { selector, unitHint, contextualRef, previous = [], focusVariantId = null } = options;
  const key = normalizeCatalogueKey(phrase);
  if (!key) {
    let candidates = selector
      ? cart.items.filter((line) => selectorMatchesCartLine(line, catalogueById, selector))
      : [...cart.items];

    if (unitHint) {
      const dim = unitDimension(unitHint);
      if (dim) {
        const dimFiltered = candidates.filter((line) => line.dimension === dim);
        candidates = dimFiltered;
      }
    }

    if (candidates.length > 1) {
      if (contextualRef === "ordinal_first") {
        return [candidates[0]];
      }
      if (contextualRef === "pronoun_it" || contextualRef === "same_last") {
        // 1. Prefer intra-utterance previous single affected item
        const recentVariantIds = [
          ...new Set(
            previous
              .filter((o) => o.status === "applied")
              .flatMap((o) => o.affectedVariantIds),
          ),
        ];
        if (recentVariantIds.length === 1) {
          const anchored = candidates.filter((line) => line.variant_id === recentVariantIds[0]);
          if (anchored.length === 1) {
            return anchored;
          }
        }
        // 2. Otherwise use bounded transactional conversational focus for explicit pronouns
        if (focusVariantId) {
          const focused = candidates.filter((line) => line.variant_id === focusVariantId);
          if (focused.length === 1) {
            return focused;
          }
        }
      }
    }
    return candidates;
  }

  return cart.items.filter((line) => {
    const entry = catalogueById.get(line.variant_id);
    const matchesName =
      line.sku.toLowerCase() === key ||
      normalizeCatalogueKey(line.label) === key ||
      normalizeCatalogueKey(line.productName) === key ||
      (entry ? phraseMatchesCatalogueEntry(phrase, entry, unitHint) : false);
    if (!matchesName) return false;
    return selectorMatchesCartLine(line, catalogueById, selector);
  });
}

function matchPendingByPhrase(
  phrase: string,
  cart: CartSnapshot,
  catalogueById: Map<string, CatalogueEntry>,
): CartSnapshot["pending"] {
  const key = normalizeCatalogueKey(phrase);
  if (!key) return [];
  const direct = cart.pending.filter((pending) => {
    const parsed = storedProposal.safeParse(pending.proposal);
    if (!parsed.success) return false;
    if (normalizeCatalogueKey(parsed.data.phrase) === key) return true;
    return pending.candidateIds.some((id) => {
      const entry = catalogueById.get(id);
      if (!entry) return false;
      return phraseMatchesCatalogueEntry(phrase, entry);
    });
  });
  if (direct.length > 0 || key.length < 4) return direct;

  // Allow clear word-level/prefix reference to a suggested product name (e.g. "Confirm Motichoor")
  const words = key.split(/\s+/).filter(Boolean);
  return cart.pending.filter((pending) =>
    pending.candidateIds.some((id) => {
      const entry = catalogueById.get(id);
      if (!entry) return false;
      const entryTokens = normalizeCatalogueKey(`${entry.name} ${entry.label}`).split(/\s+/);
      return words.every((w) =>
        entryTokens.some((et) => et === w || (w.length >= 4 && et.startsWith(w))),
      );
    }),
  );
}

function resolvePendingSelection(
  cart: CartSnapshot,
  catalogueById: Map<string, CatalogueEntry>,
  selector: TargetSelector,
  phrase?: string,
  contextualRef?: ContextualRefKind,
  suppliedUnit?: string,
  optionIndex?: number,
  activeClarificationId?: string | null,
): LanguageStep {
  if (!cart.pending.length) {
    return {
      kind: "REJECT",
      intent: contextualRef === "confirm_pending" ? "NO_ACTION" : "RESOLVE_VARIANT",
      reasonCode: contextualRef === "confirm_pending" ? "NO_ACTION" : "NO_PENDING_CLARIFICATION",
    };
  }

  const singleCandidateConfirmables = cart.pending.filter((p) => {
    const parsed = storedProposal.safeParse(p.proposal);
    return (
      parsed.success &&
      p.candidateIds.length === 1 &&
      (parsed.data.missingSlot === "TARGET" || parsed.data.reasonCode === "FUZZY_MATCH")
    );
  });

  if (optionIndex !== undefined && optionIndex >= 1 && !phrase && Object.keys(selector).length === 0) {
    if (cart.pending.length === 1 && cart.pending[0].candidateIds.length >= optionIndex) {
      return {
        kind: "RESOLVE_VARIANT",
        clarificationId: cart.pending[0].id,
        variantId: cart.pending[0].candidateIds[optionIndex - 1],
      };
    }
    if (singleCandidateConfirmables.length >= optionIndex) {
      const picked = singleCandidateConfirmables[optionIndex - 1];
      return {
        kind: "RESOLVE_VARIANT",
        clarificationId: picked.id,
        variantId: picked.candidateIds[0],
      };
    }
    return {
      kind: "REJECT",
      intent: "RESOLVE_VARIANT",
      reasonCode: "NO_MATCHING_PENDING",
    };
  }

  if (contextualRef === "confirm_pending" && !phrase && Object.keys(selector).length === 0) {
    if (singleCandidateConfirmables.length === 1) {
      return {
        kind: "RESOLVE_VARIANT",
        clarificationId: singleCandidateConfirmables[0].id,
        variantId: singleCandidateConfirmables[0].candidateIds[0],
      };
    }
    if (singleCandidateConfirmables.length > 1) {
      if (activeClarificationId) {
        const focused = singleCandidateConfirmables.find((p) => p.id === activeClarificationId);
        if (focused) {
          return {
            kind: "RESOLVE_VARIANT",
            clarificationId: focused.id,
            variantId: focused.candidateIds[0],
          };
        }
      }
      return {
        kind: "REJECT",
        intent: "RESOLVE_VARIANT",
        reasonCode: "AMBIGUOUS_TARGET",
      };
    }
    if (cart.pending.some((p) => p.candidateIds.length > 1)) {
      return {
        kind: "REJECT",
        intent: "RESOLVE_VARIANT",
        reasonCode: "AMBIGUOUS_TARGET",
      };
    }
    return {
      kind: "REJECT",
      intent: "NO_ACTION",
      reasonCode: "NO_ACTION",
    };
  }

  // Resolve open UNIT slot clarification when operator supplies a unit ("kg", "grams", "किलो")
  if (suppliedUnit && !phrase && Object.keys(selector).length === 0) {
    const unitPending = cart.pending.filter((p) => {
      const parsed = storedProposal.safeParse(p.proposal);
      return parsed.success && parsed.data.missingSlot === "UNIT";
    });
    if (unitPending.length === 1) {
      const parsed = storedProposal.safeParse(unitPending[0].proposal);
      if (parsed.success && unitPending[0].candidateIds.length === 1) {
        const variantId = unitPending[0].candidateIds[0];
        const entry = catalogueById.get(variantId);
        const baseQty =
          parsed.data.quantity ??
          parsed.data.repairOptions?.[0]?.quantity;
        if (entry && baseQty) {
          const qtyValue = "value" in baseQty ? { value: baseQty.value, unit: suppliedUnit } : { numerator: baseQty.numerator, denominator: baseQty.denominator, unit: suppliedUnit };
          const qty = qtyValue;
          try {
            normalizeQuantity(entry.dimension, qty, entry.displayUnit);
            return {
              kind: "RESOLVE_VARIANT",
              clarificationId: unitPending[0].id,
              variantId,
              quantity: qty,
            };
          } catch {
            return { kind: "REJECT", intent: "RESOLVE_VARIANT", reasonCode: "INVALID_UNIT" };
          }
        }
      }
    }
  }

  // First check open NUMBER_CONFIRM or MISSING_QUANTITY pending items if bare integer selector arrives (e.g. "7", "850")
  if (!phrase && selector.pricePoint) {
    const slotPending = cart.pending.filter((p) => {
      const parsed = storedProposal.safeParse(p.proposal);
      return parsed.success && (parsed.data.missingSlot === "NUMBER_CONFIRM" || parsed.data.missingSlot === "QUANTITY");
    });
    if (slotPending.length === 1) {
      const parsed = storedProposal.safeParse(slotPending[0].proposal);
      if (parsed.success && slotPending[0].candidateIds.length >= 1) {
        const variantId = slotPending[0].candidateIds[0];
        const entry = catalogueById.get(variantId);
        if (entry) {
          const val = Number(selector.pricePoint);
          if (parsed.data.repairOptions && parsed.data.repairOptions.length > 0) {
            const matchedOpt = parsed.data.repairOptions.find((o) => {
              const q = o.quantity;
              if ("value" in q) return Number(q.value) === val;
              return q.numerator / q.denominator === val;
            });
            if (matchedOpt) {
              return {
                kind: "RESOLVE_VARIANT",
                clarificationId: slotPending[0].id,
                variantId,
                quantity: matchedOpt.quantity,
              };
            }
          } else {
            return {
              kind: "RESOLVE_VARIANT",
              clarificationId: slotPending[0].id,
              variantId,
              quantity: { value: val, unit: parsed.data.unitHint ?? defaultEntryUnit(entry) },
            };
          }
        }
      }
    }
  }

  const scopedPending = phrase
    ? matchPendingByPhrase(phrase, cart, catalogueById)
    : cart.pending;

  if (phrase && scopedPending.length === 0) {
    return { kind: "REJECT", intent: "RESOLVE_VARIANT", reasonCode: "NO_MATCHING_PENDING" };
  }

  const compatibleMatches: { pendingId: string; variantId: string }[] = [];
  for (const pending of scopedPending) {
    const entries = pending.candidateIds
      .map((id) => catalogueById.get(id))
      .filter((entry): entry is CatalogueEntry => entry !== undefined);
    const matching = filterEntriesBySelector(entries, selector);
    if (matching.length === 1) {
      compatibleMatches.push({ pendingId: pending.id, variantId: matching[0].variantId });
    } else if (matching.length > 1) {
      return { kind: "REJECT", intent: "RESOLVE_VARIANT", reasonCode: "AMBIGUOUS_TARGET" };
    }
  }

  if (compatibleMatches.length === 0) {
    return { kind: "REJECT", intent: "RESOLVE_VARIANT", reasonCode: "NO_MATCHING_VARIANT" };
  }
  if (compatibleMatches.length > 1) {
    return { kind: "REJECT", intent: "RESOLVE_VARIANT", reasonCode: "AMBIGUOUS_TARGET" };
  }

  return {
    kind: "RESOLVE_VARIANT",
    clarificationId: compatibleMatches[0].pendingId,
    variantId: compatibleMatches[0].variantId,
  };
}

function hasPreviousUnresolvedForPhrase(
  phrase: string,
  previous: readonly Outcome[],
  cart: CartSnapshot,
  catalogueById: Map<string, CatalogueEntry>,
): boolean {
  if (previous.length === 0) return false;
  const unresolvedClauses = previous.filter((o) => o.status !== "applied");
  if (unresolvedClauses.length === 0) return false;
  return matchPendingByPhrase(phrase, cart, catalogueById).length > 0;
}

function applyScaleRatio(
  line: CartSnapshot["items"][number],
  ratio: ScaleRatio,
  intent: "SET_QUANTITY" | "DECREMENT_QUANTITY",
): LanguageStep {
  const scaledNum = line.qty_base * ratio.numerator;
  if (scaledNum <= 0 || scaledNum % ratio.denominator !== 0) {
    return { kind: "REJECT", intent, reasonCode: "INVALID_QUANTITY" };
  }
  const baseUnit = canonicalBaseUnit(line.dimension, line.displayUnit);
  return {
    kind: intent,
    lineId: line.id,
    quantity: { numerator: scaledNum, denominator: ratio.denominator, unit: baseUnit },
  };
}

function applyPercentageDelta(
  line: CartSnapshot["items"][number],
  delta: ScaleRatio,
  intent: "INCREMENT_QUANTITY" | "DECREMENT_QUANTITY",
): LanguageStep {
  const deltaNum = line.qty_base * delta.numerator;
  if (deltaNum <= 0 || deltaNum % delta.denominator !== 0) {
    return { kind: "REJECT", intent, reasonCode: "INVALID_QUANTITY" };
  }
  const baseUnit = canonicalBaseUnit(line.dimension, line.displayUnit);
  return {
    kind: intent,
    lineId: line.id,
    quantity: { numerator: deltaNum / delta.denominator, denominator: 1, unit: baseUnit },
  };
}

function buildCartTargetClarificationOrReject(
  intent: "SET_QUANTITY" | "INCREMENT_QUANTITY" | "DECREMENT_QUANTITY" | "REMOVE_ITEM",
  phrase: string,
  cart: CartSnapshot,
  catalogueById: Map<string, CatalogueEntry>,
  options: {
    selector?: TargetSelector;
    unitHint?: string;
    parsedQuantity?: ParsedNumberResult;
    oldQuantity?: ParsedNumberResult;
    oldUnit?: string;
    scaleMultiplier?: ScaleRatio;
    percentageDelta?: ScaleRatio;
  } = {},
): LanguageStep {
  if (!phrase.trim() || cart.items.length === 0) {
    return { kind: "REJECT", intent, reasonCode: "LINE_NOT_FOUND" };
  }
  const dim = options.unitHint ? unitDimension(options.unitHint) : undefined;
  const cartEntries = cart.items
    .filter((line) => !dim || line.dimension === dim)
    .map((line) => catalogueById.get(line.variant_id))
    .filter((entry): entry is CatalogueEntry => entry !== undefined);
  const candidates = matchScopedCandidatesFuzzy(phrase, cartEntries, options.selector, options.unitHint);
  if (candidates.length === 0) {
    return { kind: "REJECT", intent, reasonCode: "LINE_NOT_FOUND" };
  }
  const candidateLines = candidates
    .map((c) => cart.items.find((l) => l.variant_id === c.variantId))
    .filter((l): l is CartSnapshot["items"][number] => Boolean(l));
  if (candidateLines.length === 0) {
    return { kind: "REJECT", intent, reasonCode: "LINE_NOT_FOUND" };
  }
  const primaryLine = candidateLines[0];
  const resolvedUnit = options.unitHint ?? primaryLine.displayUnit;
  const domainQty = options.parsedQuantity?.ok
    ? toDomainQuantity(options.parsedQuantity, resolvedUnit)
    : undefined;
  const domainOldQty = options.oldQuantity?.ok
    ? toDomainQuantity(options.oldQuantity, options.oldUnit ?? primaryLine.displayUnit)
    : undefined;
  const single = candidateLines.length === 1;
  return {
    kind: "PENDING_CLARIFICATION",
    reason: single ? "OTHER" : "AMBIGUOUS_TARGET",
    proposal: {
      intent,
      phrase,
      missingSlot: "TARGET",
      ...(options.unitHint ? { unitHint: options.unitHint } : {}),
      ...(domainQty ? { quantity: domainQty } : {}),
      ...(domainOldQty ? { oldQuantity: domainOldQty } : {}),
      ...(options.scaleMultiplier ? { scaleMultiplier: options.scaleMultiplier } : {}),
      ...(options.percentageDelta ? { percentageDelta: options.percentageDelta } : {}),
      ...(options.selector ? { selector: options.selector } : {}),
      ...(single ? { targetLineId: primaryLine.id } : {}),
      reasonCode: single ? "FUZZY_MATCH" : "AMBIGUOUS_TARGET",
    },
    candidateIds: candidateLines.map((l) => l.variant_id),
  };
}

export function resolveClauseToStep(
  clause: ParsedClause,
  catalogue: readonly CatalogueEntry[],
  cart: CartSnapshot,
  previous: readonly Outcome[],
  focusVariantId: string | null = null,
  activeClarificationId: string | null = null,
): LanguageStep {
  const catalogueById = new Map(catalogue.map((entry) => [entry.variantId, entry]));

  switch (clause.kind) {
    case "UNDO":
      return { kind: "UNDO" };

    case "PREPARE_CHECKOUT":
      return { kind: "PREPARE_CHECKOUT" };

    case "QUERY_CART": {
      if (clause.queryType === "item_price") {
        const match = matchCatalogue(clause.phrase ?? "", catalogue, clause.selector);
        if (match.kind === "EXACT") {
          return { kind: "QUERY_CART", queryType: "item_price", affectedVariantIds: [match.entry.variantId] };
        }
        if (match.kind === "AMBIGUOUS" || match.kind === "FUZZY") {
          return {
            kind: "QUERY_CART",
            queryType: "item_price",
            affectedVariantIds: match.candidates.slice(0, 3).map((c) => c.variantId),
          };
        }
        return {
          kind: "QUERY_CART",
          queryType: "item_price",
          affectedVariantIds: [],
          reasonCode: "UNKNOWN_PRODUCT",
        };
      }
      if (clause.queryType !== "item_quantity") {
        return { kind: "QUERY_CART", queryType: clause.queryType, affectedVariantIds: [] };
      }
      const lines = matchCartLines(clause.phrase ?? "", cart, catalogueById, {
        selector: clause.selector,
        contextualRef: clause.contextualRef,
        previous,
        focusVariantId,
      });
      return {
        kind: "QUERY_CART",
        queryType: "item_quantity",
        affectedVariantIds: lines.map((l) => l.variant_id),
        ...(lines.length === 0 ? { reasonCode: "ITEM_NOT_IN_CART" } : {}),
      };
    }

    case "PRINT_INVOICE": {
      if (cart.items.length > 0 || cart.pending.length > 0 || clause.target === "current") {
        return { kind: "REJECT", intent: "PRINT_INVOICE", reasonCode: "UNCOMMITTED_BILL" };
      }
      return { kind: "PRINT_INVOICE" };
    }

    case "START_NEW_BILL": {
      if (cart.items.length > 0 || cart.pending.length > 0) {
        return { kind: "REJECT", intent: "START_NEW_BILL", reasonCode: "NON_EMPTY_DRAFT" };
      }
      return { kind: "START_NEW_BILL" };
    }

    case "DISCARD_PENDING": {
      if (!cart.pending.length) {
        return { kind: "REJECT", intent: "DISCARD_PENDING", reasonCode: "NO_PENDING_CLARIFICATION" };
      }
      if (clause.targetActive) {
        const focused = activeClarificationId
          ? cart.pending.find((p) => p.id === activeClarificationId)
          : cart.pending[0];
        const chosen = focused ?? cart.pending[0];
        return { kind: "DISCARD_PENDING", clarificationId: chosen.id };
      }
      if (clause.discardAll && !clause.phrase) {
        if (cart.pending.length === 1) {
          return { kind: "DISCARD_PENDING", clarificationId: cart.pending[0].id };
        }
        return { kind: "DISCARD_ALL_PENDING", clarificationIds: cart.pending.map((p) => p.id) };
      }
      const target = clause.phrase
        ? matchPendingByPhrase(clause.phrase, cart, catalogueById)
        : cart.pending;
      if (target.length === 1) {
        return { kind: "DISCARD_PENDING", clarificationId: target[0].id };
      }
      if (target.length > 1 && clause.discardAll) {
        return { kind: "DISCARD_ALL_PENDING", clarificationIds: target.map((p) => p.id) };
      }
      return {
        kind: "REJECT",
        intent: "DISCARD_PENDING",
        reasonCode: target.length === 0 ? "NO_MATCHING_PENDING" : "AMBIGUOUS_TARGET",
      };
    }

    case "RESOLVE_VARIANT":
      return resolvePendingSelection(
        cart,
        catalogueById,
        clause.selector,
        clause.phrase,
        clause.contextualRef,
        clause.unit,
        clause.optionIndex,
        activeClarificationId,
      );

    case "PROVIDE_QUANTITY": {
      if (!clause.quantity.ok) {
        return { kind: "REJECT", intent: "ADD_ITEM", reasonCode: clause.quantity.reasonCode };
      }
      const awaitingQty = cart.pending.filter((p) => {
        const parsed = storedProposal.safeParse(p.proposal);
        return (
          parsed.success &&
          (parsed.data.missingSlot === "QUANTITY" ||
            parsed.data.missingSlot === "NUMBER_CONFIRM" ||
            parsed.data.missingSlot === "UNIT")
        );
      });
      if (awaitingQty.length === 0) {
        return { kind: "REJECT", intent: "NO_ACTION", reasonCode: "NO_ACTION" };
      }
      if (awaitingQty.length > 1) {
        return { kind: "REJECT", intent: "RESOLVE_VARIANT", reasonCode: "AMBIGUOUS_TARGET" };
      }
      const pending = awaitingQty[0];
      const parsed = storedProposal.safeParse(pending.proposal);
      if (!parsed.success || pending.candidateIds.length !== 1) {
        return { kind: "REJECT", intent: "RESOLVE_VARIANT", reasonCode: "AMBIGUOUS_TARGET" };
      }
      const variantId = pending.candidateIds[0];
      const entry = catalogueById.get(variantId);
      if (!entry) {
        return { kind: "REJECT", intent: "RESOLVE_VARIANT", reasonCode: "NO_MATCHING_VARIANT" };
      }
      const unit = clause.unit ?? parsed.data.unitHint ?? defaultEntryUnit(entry);
      const qty = toDomainQuantity(clause.quantity, unit);
      try {
        normalizeQuantity(entry.dimension, qty, entry.displayUnit);
      } catch {
        return { kind: "REJECT", intent: parsed.data.intent, reasonCode: "INVALID_UNIT" };
      }
      return {
        kind: "RESOLVE_VARIANT",
        clarificationId: pending.id,
        variantId,
        quantity: qty,
      };
    }

    case "REJECT":
      return { kind: "REJECT", intent: clause.intent, reasonCode: clause.reasonCode };

    case "REMOVE_ITEM": {
      if (clause.phrase && hasPreviousUnresolvedForPhrase(clause.phrase, previous, cart, catalogueById)) {
        return { kind: "REJECT", intent: "REMOVE_ITEM", reasonCode: "DEPENDENT_CLAUSE" };
      }
      const lines = matchCartLines(clause.phrase, cart, catalogueById, {
        selector: clause.selector,
        contextualRef: clause.contextualRef,
        previous,
        focusVariantId,
      });
      if (lines.length === 0) {
        return buildCartTargetClarificationOrReject("REMOVE_ITEM", clause.phrase, cart, catalogueById, {
          selector: clause.selector,
        });
      }
      if (lines.length > 1) {
        return { kind: "REJECT", intent: "REMOVE_ITEM", reasonCode: "AMBIGUOUS_TARGET" };
      }
      return { kind: "REMOVE_ITEM", lineId: lines[0].id };
    }

    case "DECREMENT_QUANTITY": {
      if (clause.phrase && hasPreviousUnresolvedForPhrase(clause.phrase, previous, cart, catalogueById)) {
        return { kind: "REJECT", intent: "DECREMENT_QUANTITY", reasonCode: "DEPENDENT_CLAUSE" };
      }
      const lines = matchCartLines(clause.phrase, cart, catalogueById, {
        selector: clause.selector,
        unitHint: clause.unit,
        contextualRef: clause.contextualRef,
        previous,
        focusVariantId,
      });
      if (lines.length === 0) {
        if (clause.phrase && !clause.vagueQuantity && !clause.uncertainNumber) {
          return buildCartTargetClarificationOrReject("DECREMENT_QUANTITY", clause.phrase, cart, catalogueById, {
            selector: clause.selector,
            unitHint: clause.unit,
            parsedQuantity: clause.quantity,
            scaleMultiplier: clause.fractionOfCurrent,
            percentageDelta: clause.percentageDelta,
          });
        }
        return { kind: "REJECT", intent: "DECREMENT_QUANTITY", reasonCode: "LINE_NOT_FOUND" };
      }
      if (lines.length > 1) {
        return { kind: "REJECT", intent: "DECREMENT_QUANTITY", reasonCode: "AMBIGUOUS_TARGET" };
      }
      const line = lines[0];
      if (clause.uncertainNumber) {
        const unit = clause.unit ?? canonicalBaseUnit(line.dimension, line.displayUnit);
        return {
          kind: "PENDING_CLARIFICATION",
          reason: "OTHER",
          proposal: {
            intent: "DECREMENT_QUANTITY",
            phrase: line.label,
            missingSlot: "NUMBER_CONFIRM",
            unitHint: unit,
            targetLineId: line.id,
            repairOptions: buildRepairOptions(clause.uncertainNumber, unit),
            reasonCode: "UNCERTAIN_NUMBER",
          },
          candidateIds: [line.variant_id],
        };
      }
      if (clause.fractionOfCurrent) {
        return applyScaleRatio(line, clause.fractionOfCurrent, "DECREMENT_QUANTITY");
      }
      if (clause.percentageDelta) {
        return applyPercentageDelta(line, clause.percentageDelta, "DECREMENT_QUANTITY");
      }
      if (clause.vagueQuantity || !clause.quantity) {
        return {
          kind: "REJECT",
          intent: "DECREMENT_QUANTITY",
          reasonCode: "MISSING_DECREMENT_QUANTITY",
        };
      }
      if (!clause.quantity.ok) {
        if (clause.quantity.reasonCode === "UNSUPPORTED_NUMBER") {
          const unit = clause.unit ?? canonicalBaseUnit(line.dimension, line.displayUnit);
          return {
            kind: "PENDING_CLARIFICATION",
            reason: "OTHER",
            proposal: {
              intent: "DECREMENT_QUANTITY",
              phrase: line.label,
              missingSlot: "QUANTITY",
              unitHint: unit,
              targetLineId: line.id,
              reasonCode: "MISSING_QUANTITY",
            },
            candidateIds: [line.variant_id],
          };
        }
        return { kind: "REJECT", intent: "DECREMENT_QUANTITY", reasonCode: clause.quantity.reasonCode };
      }
      const unit = clause.unit ?? line.displayUnit;
      return {
        kind: "DECREMENT_QUANTITY",
        lineId: line.id,
        quantity: toDomainQuantity(clause.quantity, unit),
      };
    }

    case "SET_QUANTITY":
    case "INCREMENT_QUANTITY": {
      if (clause.phrase && hasPreviousUnresolvedForPhrase(clause.phrase, previous, cart, catalogueById)) {
        return { kind: "REJECT", intent: clause.kind, reasonCode: "DEPENDENT_CLAUSE" };
      }

      if (clause.kind === "SET_QUANTITY" && (clause.scaleMultiplier || clause.halfOfCurrent)) {
        const lines = matchCartLines(clause.phrase, cart, catalogueById, {
          selector: clause.selector,
          contextualRef: clause.contextualRef,
          previous,
          focusVariantId,
        });
        if (lines.length === 0) {
          return buildCartTargetClarificationOrReject("SET_QUANTITY", clause.phrase, cart, catalogueById, {
            selector: clause.selector,
            scaleMultiplier: clause.scaleMultiplier ?? { numerator: 1, denominator: 2 },
          });
        }
        if (lines.length > 1) {
          return { kind: "REJECT", intent: "SET_QUANTITY", reasonCode: "AMBIGUOUS_TARGET" };
        }
        return applyScaleRatio(
          lines[0],
          clause.scaleMultiplier ?? { numerator: 1, denominator: 2 },
          "SET_QUANTITY",
        );
      }

      const lines = matchCartLines(clause.phrase, cart, catalogueById, {
        selector: clause.selector,
        unitHint: clause.unit,
        contextualRef: clause.contextualRef,
        previous,
        focusVariantId,
      });

      if (clause.kind === "INCREMENT_QUANTITY" && clause.percentageDelta) {
        if (lines.length === 0) return { kind: "REJECT", intent: "INCREMENT_QUANTITY", reasonCode: "LINE_NOT_FOUND" };
        if (lines.length > 1) return { kind: "REJECT", intent: "INCREMENT_QUANTITY", reasonCode: "AMBIGUOUS_TARGET" };
        return applyPercentageDelta(lines[0], clause.percentageDelta, "INCREMENT_QUANTITY");
      }

      // Uncertain homophone / time repair on INCREMENT/SET
      if (clause.uncertainNumber) {
        if (lines.length === 1) {
          const line = lines[0];
          const unit = clause.unit ?? line.displayUnit;
          return {
            kind: "PENDING_CLARIFICATION",
            reason: "OTHER",
            proposal: {
              intent: clause.kind,
              phrase: line.label,
              missingSlot: "NUMBER_CONFIRM",
              unitHint: unit,
              targetLineId: line.id,
              repairOptions: buildRepairOptions(clause.uncertainNumber, unit),
              reasonCode: "UNCERTAIN_NUMBER",
            },
            candidateIds: [line.variant_id],
          };
        }
        if (lines.length === 0 && clause.phrase) {
          const match = matchCatalogue(clause.phrase, catalogue, clause.selector, clause.unit);
          if (match.kind === "EXACT") {
            const unit = clause.unit ?? match.entry.displayUnit;
            return {
              kind: "PENDING_CLARIFICATION",
              reason: "OTHER",
              proposal: {
                intent: "ADD_ITEM",
                phrase: match.entry.label,
                missingSlot: "NUMBER_CONFIRM",
                unitHint: unit,
                repairOptions: buildRepairOptions(clause.uncertainNumber, unit),
                reasonCode: "UNCERTAIN_NUMBER",
              },
              candidateIds: [match.entry.variantId],
            };
          }
        }
      }

      // Slot filling when INCREMENT has quantity+unit ("आधा किलो और डाल दो") and no target in cart
      if (clause.kind === "INCREMENT_QUANTITY" && !clause.phrase && lines.length === 0 && clause.quantity?.ok && clause.unit) {
        const dim = unitDimension(clause.unit);
        const compatible = dim
          ? catalogue.filter((c) => c.dimension === dim).slice(0, 40)
          : catalogue.slice(0, 40);
        if (compatible.length > 0) {
          return {
            kind: "PENDING_CLARIFICATION",
            reason: "AMBIGUOUS_TARGET",
            proposal: {
              intent: "INCREMENT_QUANTITY",
              phrase: clause.raw,
              quantity: toDomainQuantity(clause.quantity, clause.unit),
              missingSlot: "PRODUCT",
              unitHint: clause.unit,
              reasonCode: "MISSING_PRODUCT",
            },
            candidateIds: compatible.map((c) => c.variantId),
          };
        }
      }

      if (!clause.quantity || !clause.quantity.ok) {
        return {
          kind: "REJECT",
          intent: clause.kind,
          reasonCode: clause.quantity && !clause.quantity.ok ? clause.quantity.reasonCode : "INVALID_QUANTITY",
        };
      }
      if (clause.kind === "SET_QUANTITY" && clause.oldQuantity && !clause.oldQuantity.ok) {
        return { kind: "REJECT", intent: clause.kind, reasonCode: clause.oldQuantity.reasonCode };
      }

      if (lines.length === 0) {
        if (clause.phrase) {
          return buildCartTargetClarificationOrReject(clause.kind, clause.phrase, cart, catalogueById, {
            selector: clause.selector,
            unitHint: clause.unit,
            parsedQuantity: clause.quantity,
            oldQuantity: clause.kind === "SET_QUANTITY" ? clause.oldQuantity : undefined,
            oldUnit: clause.kind === "SET_QUANTITY" ? clause.oldUnit : undefined,
          });
        }
        return { kind: "REJECT", intent: clause.kind, reasonCode: "LINE_NOT_FOUND" };
      }
      if (lines.length > 1) {
        return { kind: "REJECT", intent: clause.kind, reasonCode: "AMBIGUOUS_TARGET" };
      }
      const line = lines[0];
      const unit = clause.unit ?? line.displayUnit;
      const oldUnit = (clause.kind === "SET_QUANTITY" ? clause.oldUnit : undefined) ?? line.displayUnit;
      return {
        kind: clause.kind,
        lineId: line.id,
        quantity: toDomainQuantity(clause.quantity, unit),
        ...(clause.kind === "SET_QUANTITY" && clause.oldQuantity
          ? { oldQuantity: toDomainQuantity(clause.oldQuantity, oldUnit) }
          : {}),
      };
    }

    case "ADD_ITEM": {
      if (!clause.phrase && clause.contextualRef === "same_last") {
        if (cart.pending.length > 0 && clause.selector) {
          return resolvePendingSelection(cart, catalogueById, clause.selector);
        }
        const lines = matchCartLines("", cart, catalogueById, {
          selector: clause.selector,
          unitHint: clause.unit,
          contextualRef: clause.contextualRef,
          previous,
          focusVariantId,
        });
        if (lines.length === 0) {
          return { kind: "REJECT", intent: "ADD_ITEM", reasonCode: "LINE_NOT_FOUND" };
        }
        if (lines.length > 1) {
          return { kind: "REJECT", intent: "ADD_ITEM", reasonCode: "AMBIGUOUS_TARGET" };
        }
        const line = lines[0];
        const qty: ParsedNumberResult =
          clause.quantity ?? { ok: true, value: { numerator: 1, denominator: 1 }, raw: "1" };
        if (!qty.ok) {
          return { kind: "REJECT", intent: "INCREMENT_QUANTITY", reasonCode: qty.reasonCode };
        }
        return {
          kind: "INCREMENT_QUANTITY",
          lineId: line.id,
          quantity: toDomainQuantity(qty, clause.unit ?? line.displayUnit),
        };
      }

      // 0b. Incomplete add command with quantity + unit but missing product ("Add one kilogram of", "एक किलो डाल दो")
      if (
        clause.hasOrderCue &&
        (!clause.phrase || isNonProductGrammaticalPhrase(clause.phrase)) &&
        clause.quantity?.ok &&
        clause.unit
      ) {
        const dim = unitDimension(clause.unit);
        let compatible = dim
          ? catalogue.filter((c) => c.dimension === dim)
          : [...catalogue];
        if (dim === "COUNT") {
          const exactCountUnit = compatible.filter((c) => c.displayUnit === clause.unit);
          if (exactCountUnit.length > 0) compatible = exactCountUnit;
        }
        const candidates = compatible.slice(0, 40);
        if (candidates.length > 0) {
          return {
            kind: "PENDING_CLARIFICATION",
            reason: "AMBIGUOUS_TARGET",
            proposal: {
              intent: "ADD_ITEM",
              phrase: clause.raw,
              quantity: toDomainQuantity(clause.quantity, clause.unit),
              missingSlot: "PRODUCT",
              unitHint: clause.unit,
              reasonCode: "MISSING_PRODUCT",
            },
            candidateIds: candidates.map((c) => c.variantId),
          };
        }
        return { kind: "REJECT", intent: "ADD_ITEM", reasonCode: "MISSING_PRODUCT" };
      }

      // 1. Check if a bare product reply ("काजू कतली") fills an open MISSING_PRODUCT or TARGET slot
      if (!clause.quantity && !clause.uncertainNumber && cart.pending.length > 0) {
        const missingProdPending = cart.pending.filter((p) => {
          const parsed = storedProposal.safeParse(p.proposal);
          return (
            parsed.success &&
            (parsed.data.missingSlot === "PRODUCT" || parsed.data.missingSlot === "TARGET")
          );
        });
        if (missingProdPending.length > 0) {
          const matchForSlot = matchCatalogue(clause.phrase, catalogue, clause.selector, clause.unit);
          if (matchForSlot.kind === "EXACT") {
            const compatiblePending = missingProdPending.filter((p) =>
              p.candidateIds.includes(matchForSlot.entry.variantId),
            );
            if (compatiblePending.length === 1) {
              return {
                kind: "RESOLVE_VARIANT",
                clarificationId: compatiblePending[0].id,
                variantId: matchForSlot.entry.variantId,
              };
            }
            if (compatiblePending.length > 1) {
              return { kind: "REJECT", intent: "RESOLVE_VARIANT", reasonCode: "AMBIGUOUS_TARGET" };
            }
          } else if (matchForSlot.kind === "AMBIGUOUS") {
            const first = missingProdPending[0];
            const compatibleCandidates = matchForSlot.candidates.filter((c) =>
              first.candidateIds.includes(c.variantId),
            );
            if (compatibleCandidates.length > 0) {
              return { kind: "REJECT", intent: "RESOLVE_VARIANT", reasonCode: "AMBIGUOUS_TARGET" };
            }
          }
        }
      }

      // 2. Handle "<product> <selector>" resolving matching pending variant clarification
      if (!clause.quantity && !clause.uncertainNumber && clause.selector && matchPendingByPhrase(clause.phrase, cart, catalogueById).length > 0) {
        return resolvePendingSelection(cart, catalogueById, clause.selector, clause.phrase);
      }

      if (clause.quantity && !clause.quantity.ok) {
        if (clause.quantity.reasonCode === "UNSUPPORTED_NUMBER" && clause.phrase) {
          const matchForBrokenNum = matchCatalogue(clause.phrase, catalogue, clause.selector, clause.unit);
          if (matchForBrokenNum.kind === "EXACT") {
            return {
              kind: "PENDING_CLARIFICATION",
              reason: "OTHER",
              proposal: {
                intent: "ADD_ITEM",
                phrase: matchForBrokenNum.entry.label,
                missingSlot: "QUANTITY",
                unitHint: clause.unit ?? defaultEntryUnit(matchForBrokenNum.entry),
                reasonCode: "MISSING_QUANTITY",
              },
              candidateIds: [matchForBrokenNum.entry.variantId],
            };
          }
        }
        return { kind: "REJECT", intent: "ADD_ITEM", reasonCode: clause.quantity.reasonCode };
      }

      const match = matchCatalogue(clause.phrase, catalogue, clause.selector, clause.unit);

      if (match.kind === "NO_MATCHING_VARIANT") {
        return { kind: "REJECT", intent: "ADD_ITEM", reasonCode: "NO_MATCHING_VARIANT" };
      }

      // Uncertain repaired number (e.g. "8:30 सौ ग्राम काजू कतली") -> ask confirmation, NEVER absorb "8:30" into product
      if (clause.uncertainNumber) {
        if (match.kind === "EXACT") {
          const unit = clause.unit ?? defaultEntryUnit(match.entry);
          return {
            kind: "PENDING_CLARIFICATION",
            reason: "OTHER",
            proposal: {
              intent: "ADD_ITEM",
              phrase: match.entry.label,
              missingSlot: "NUMBER_CONFIRM",
              unitHint: unit,
              repairOptions: buildRepairOptions(clause.uncertainNumber, unit),
              reasonCode: "UNCERTAIN_NUMBER",
            },
            candidateIds: [match.entry.variantId],
          };
        }
        return {
          kind: "REJECT",
          intent: "ADD_ITEM",
          reasonCode: "UNCERTAIN_NUMBER",
        };
      }

      if (match.kind === "UNKNOWN") {
        if (!clause.hasOrderCue || isNonProductGrammaticalPhrase(clause.phrase)) {
          return { kind: "REJECT", intent: "NO_ACTION", reasonCode: "NO_ACTION" };
        }
        const pendingQty =
          clause.quantity && clause.quantity.ok
            ? toDomainQuantity(clause.quantity, clause.unit ?? "piece")
            : undefined;
        return {
          kind: "PENDING_CLARIFICATION",
          reason: "UNKNOWN_PRODUCT",
          proposal: {
            intent: "ADD_ITEM",
            phrase: clause.phrase,
            ...(pendingQty ? { quantity: pendingQty } : {}),
            ...(clause.selector ? { selector: clause.selector } : {}),
            reasonCode: "UNKNOWN_PRODUCT",
          },
          candidateIds: [],
        };
      }

      if (clause.spokenPriceMinor !== undefined) {
        return { kind: "REJECT", intent: "ADD_ITEM", reasonCode: "PRICE_OVERRIDE_NOT_ALLOWED" };
      }

      // Missing quantity: default single-unit COUNT products to 1; retain quantity clarification for MASS/VOLUME/LENGTH.
      if (!clause.quantity) {
        if (match.kind === "EXACT") {
          if (match.entry.dimension === "COUNT") {
            if (clause.unit) {
              const unitLower = clause.unit.toLowerCase();
              if (
                unitDimension(clause.unit) !== "COUNT" ||
                (unitLower !== "piece" && unitLower !== match.entry.displayUnit.toLowerCase())
              ) {
                return { kind: "REJECT", intent: "ADD_ITEM", reasonCode: "INVALID_UNIT" };
              }
            }
            return {
              kind: "ADD_ITEM",
              variantId: match.entry.variantId,
              quantity: { numerator: 1, denominator: 1, unit: match.entry.displayUnit },
            };
          }
          return {
            kind: "PENDING_CLARIFICATION",
            reason: "OTHER",
            proposal: {
              intent: "ADD_ITEM",
              phrase: match.entry.label,
              missingSlot: "QUANTITY",
              unitHint: defaultEntryUnit(match.entry),
              reasonCode: "MISSING_QUANTITY",
            },
            candidateIds: [match.entry.variantId],
          };
        }
        if (
          (match.kind === "AMBIGUOUS" || match.kind === "FUZZY") &&
          match.candidates.length > 0 &&
          match.candidates.every((c) => c.dimension === "COUNT")
        ) {
          if (clause.unit && unitDimension(clause.unit) !== "COUNT") {
            return { kind: "REJECT", intent: "ADD_ITEM", reasonCode: "INVALID_UNIT" };
          }
          return {
            kind: "PENDING_CLARIFICATION",
            reason: match.kind === "AMBIGUOUS" ? "AMBIGUOUS_SKU" : "OTHER",
            proposal: {
              intent: "ADD_ITEM",
              phrase: clause.phrase,
              quantity: {
                numerator: 1,
                denominator: 1,
                unit: clause.unit ?? match.candidates[0].displayUnit,
              },
              ...(clause.selector ? { selector: clause.selector } : {}),
              reasonCode: match.kind === "AMBIGUOUS" ? "AMBIGUOUS_SKU" : "FUZZY_MATCH",
            },
            candidateIds: match.candidates.map((c) => c.variantId),
          };
        }
        return { kind: "REJECT", intent: "ADD_ITEM", reasonCode: "INVALID_QUANTITY" };
      }

      if (match.kind === "AMBIGUOUS" || match.kind === "FUZZY") {
        const firstDim = match.candidates[0].dimension;
        const unit = clause.unit ?? (firstDim === "COUNT" ? match.candidates[0].displayUnit : undefined);
        if (!unit) {
          return { kind: "REJECT", intent: "ADD_ITEM", reasonCode: "INVALID_UNIT" };
        }
        return {
          kind: "PENDING_CLARIFICATION",
          reason: match.kind === "AMBIGUOUS" ? "AMBIGUOUS_SKU" : "OTHER",
          proposal: {
            intent: "ADD_ITEM",
            phrase: clause.phrase,
            quantity: toDomainQuantity(clause.quantity, unit),
            ...(clause.selector ? { selector: clause.selector } : {}),
            reasonCode: match.kind === "AMBIGUOUS" ? "AMBIGUOUS_SKU" : "FUZZY_MATCH",
          },
          candidateIds: match.candidates.map((c) => c.variantId),
        };
      }

      const entry = match.entry;
      const unit = clause.unit ?? (entry.dimension === "COUNT" ? entry.displayUnit : undefined);
      if (!unit) {
        if (clause.quantity.ok) {
          const val = Number((clause.quantity.value.numerator / clause.quantity.value.denominator).toFixed(3));
          const repairOptions =
            entry.dimension === "MASS"
              ? [
                  { label: `${val} kg`, quantity: { ...clause.quantity.value, unit: "kg" } },
                  { label: `${val} gram`, quantity: { ...clause.quantity.value, unit: "g" } },
                ]
              : entry.dimension === "VOLUME"
                ? [
                    { label: `${val} L`, quantity: { ...clause.quantity.value, unit: "L" } },
                    { label: `${val} mL`, quantity: { ...clause.quantity.value, unit: "mL" } },
                  ]
                : entry.dimension === "LENGTH"
                  ? [
                      { label: `${val} m`, quantity: { ...clause.quantity.value, unit: "m" } },
                      { label: `${val} cm`, quantity: { ...clause.quantity.value, unit: "cm" } },
                    ]
                  : undefined;
          return {
            kind: "PENDING_CLARIFICATION",
            reason: "INVALID_UNIT",
            proposal: {
              intent: "ADD_ITEM",
              phrase: entry.label,
              missingSlot: "UNIT",
              ...(repairOptions ? { repairOptions } : {}),
              reasonCode: "INVALID_UNIT",
            },
            candidateIds: [entry.variantId],
          };
        }
        return { kind: "REJECT", intent: "ADD_ITEM", reasonCode: "INVALID_UNIT" };
      }

      return {
        kind: "ADD_ITEM",
        variantId: entry.variantId,
        quantity: toDomainQuantity(clause.quantity, unit),
      };
    }
  }
}
