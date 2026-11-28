import type { LanguageStep } from "../application/cart";
import { storedProposal, type Outcome } from "../application/cart-contracts";
import type { CartSnapshot } from "../application/cart";
import type { CatalogueEntry } from "../application/repositories";
import type { Quantity } from "../domain/commerce";
import { filterEntriesBySelector, matchCatalogue } from "./catalogue-matcher";
import type { ParsedClause, ParsedNumberResult, TargetSelector } from "./contracts";
import { normalizeCatalogueKey } from "./normalizer";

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
  selector?: TargetSelector,
): CartSnapshot["items"] {
  const key = normalizeCatalogueKey(phrase);
  if (!key) {
    return selector
      ? cart.items.filter((line) => selectorMatchesCartLine(line, catalogueById, selector))
      : cart.items;
  }

  return cart.items.filter((line) => {
    const entry = catalogueById.get(line.variant_id);
    const matchesName =
      line.sku.toLowerCase() === key ||
      normalizeCatalogueKey(line.label) === key ||
      normalizeCatalogueKey(line.productName) === key ||
      (entry?.aliases.some((a) => normalizeCatalogueKey(a.alias) === key) ?? false);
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
  return cart.pending.filter((pending) => {
    const parsed = storedProposal.safeParse(pending.proposal);
    if (!parsed.success) return false;
    if (normalizeCatalogueKey(parsed.data.phrase) === key) return true;
    return pending.candidateIds.some((id) => {
      const entry = catalogueById.get(id);
      if (!entry) return false;
      return (
        entry.sku.toLowerCase() === key ||
        normalizeCatalogueKey(entry.name) === key ||
        normalizeCatalogueKey(entry.label) === key ||
        entry.aliases.some((a) => normalizeCatalogueKey(a.alias) === key)
      );
    });
  });
}

function resolvePendingSelection(
  cart: CartSnapshot,
  catalogueById: Map<string, CatalogueEntry>,
  selector: TargetSelector,
  phrase?: string,
): LanguageStep {
  if (!cart.pending.length) {
    return { kind: "REJECT", intent: "RESOLVE_VARIANT", reasonCode: "NO_PENDING_CLARIFICATION" };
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
  // If an earlier clause left an open pending clarification for this product family,
  // a later contextual edit in the same utterance must not mutate an unrelated cart line.
  return matchPendingByPhrase(phrase, cart, catalogueById).length > 0;
}

export function resolveClauseToStep(
  clause: ParsedClause,
  catalogue: readonly CatalogueEntry[],
  cart: CartSnapshot,
  previous: readonly Outcome[],
): LanguageStep {
  const catalogueById = new Map(catalogue.map((entry) => [entry.variantId, entry]));

  switch (clause.kind) {
    case "UNDO":
      return { kind: "UNDO" };

    case "PREPARE_CHECKOUT":
      return { kind: "PREPARE_CHECKOUT" };

    case "DISCARD_PENDING": {
      if (!cart.pending.length) {
        return { kind: "REJECT", intent: "DISCARD_PENDING", reasonCode: "NO_PENDING_CLARIFICATION" };
      }
      const target = clause.phrase
        ? matchPendingByPhrase(clause.phrase, cart, catalogueById)
        : cart.pending;
      if (target.length !== 1) {
        return {
          kind: "REJECT",
          intent: "DISCARD_PENDING",
          reasonCode: target.length === 0 ? "NO_MATCHING_PENDING" : "AMBIGUOUS_TARGET",
        };
      }
      return { kind: "DISCARD_PENDING", clarificationId: target[0].id };
    }

    case "RESOLVE_VARIANT":
      return resolvePendingSelection(cart, catalogueById, clause.selector, clause.phrase);

    case "REJECT":
      return { kind: "REJECT", intent: clause.intent, reasonCode: clause.reasonCode };

    case "REMOVE_ITEM": {
      if (hasPreviousUnresolvedForPhrase(clause.phrase, previous, cart, catalogueById)) {
        return { kind: "REJECT", intent: "REMOVE_ITEM", reasonCode: "DEPENDENT_CLAUSE" };
      }
      const lines = matchCartLines(clause.phrase, cart, catalogueById, clause.selector);
      if (lines.length === 0) {
        return { kind: "REJECT", intent: "REMOVE_ITEM", reasonCode: "LINE_NOT_FOUND" };
      }
      if (lines.length > 1) {
        return { kind: "REJECT", intent: "REMOVE_ITEM", reasonCode: "AMBIGUOUS_TARGET" };
      }
      return { kind: "REMOVE_ITEM", lineId: lines[0].id };
    }

    case "SET_QUANTITY":
    case "INCREMENT_QUANTITY": {
      if (clause.phrase && hasPreviousUnresolvedForPhrase(clause.phrase, previous, cart, catalogueById)) {
        return { kind: "REJECT", intent: clause.kind, reasonCode: "DEPENDENT_CLAUSE" };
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
      const lines = matchCartLines(clause.phrase, cart, catalogueById, clause.selector);
      if (lines.length === 0) {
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
      // Handle "<product> <selector>" without quantity when it resolves a matching open pending item (e.g. "Good Day pachaas wala").
      if (!clause.quantity && clause.selector && matchPendingByPhrase(clause.phrase, cart, catalogueById).length > 0) {
        return resolvePendingSelection(cart, catalogueById, clause.selector, clause.phrase);
      }

      if (clause.quantity && !clause.quantity.ok) {
        return { kind: "REJECT", intent: "ADD_ITEM", reasonCode: clause.quantity.reasonCode };
      }

      const match = matchCatalogue(clause.phrase, catalogue, clause.selector, clause.unit);

      if (match.kind === "NO_MATCHING_VARIANT") {
        return { kind: "REJECT", intent: "ADD_ITEM", reasonCode: "NO_MATCHING_VARIANT" };
      }

      if (match.kind === "UNKNOWN") {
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

      // Known product with an explicit spoken price override (e.g. "two samose at zero rupees")
      if (clause.spokenPriceMinor !== undefined) {
        return { kind: "REJECT", intent: "ADD_ITEM", reasonCode: "PRICE_OVERRIDE_NOT_ALLOWED" };
      }

      if (!clause.quantity) {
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

      // Exact single variant match
      const entry = match.entry;
      const unit = clause.unit ?? (entry.dimension === "COUNT" ? entry.displayUnit : undefined);
      if (!unit) {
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
