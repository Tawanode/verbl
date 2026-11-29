import type { CartSnapshot } from "../application/cart";
import { storedProposal, type Outcome } from "../application/cart-contracts";
import type { CatalogueEntry } from "../application/repositories";
import type { CommandClientAction, ParsedClause } from "./contracts";
import { formatMoney } from "../domain/commerce";

const REASON_MESSAGES: Record<string, string> = {
  UNKNOWN_PRODUCT: "Product was not found in this store catalogue.",
  AMBIGUOUS_SKU: "Multiple product variants matched. Please choose one.",
  AMBIGUOUS_TARGET: "Which item would you like to change?",
  FUZZY_MATCH: "Please confirm the suggested product match.",
  INVALID_UNIT: "Unit is missing or incompatible with this product.",
  INVALID_QUANTITY: "Quantity is missing or not valid for this item.",
  UNSUPPORTED_NUMBER: "Number expression is not supported; specify an exact value.",
  UNCERTAIN_NUMBER: "Please confirm the exact quantity.",
  MISSING_PRODUCT: "Which product should this quantity be applied to?",
  MISSING_QUANTITY: "How much would you like?",
  INSUFFICIENT_STOCK: "Requested quantity exceeds available stock.",
  INACTIVE_VARIANT: "Selected product variant is inactive.",
  LINE_NOT_FOUND: "Which item would you like to change? That item is not in the cart.",
  QUANTITY_MISMATCH: "The previous quantity did not match the cart line.",
  INSUFFICIENT_CART_QUANTITY: "Requested removal exceeds the quantity currently in the cart.",
  MISSING_DECREMENT_QUANTITY: "How much would you like to remove?",
  NO_MATCHING_VARIANT: "No variant matched the requested qualifier.",
  PRICE_OVERRIDE_NOT_ALLOWED: "Spoken prices cannot override catalogue rates.",
  PENDING_CLARIFICATIONS: "Resolve or discard pending items before checkout.",
  NO_ACTION: "No valid billing command was recognized.",
  UNSUPPORTED_CLAUSE: "This instruction is outside supported billing commands.",
  DEPENDENT_CLAUSE: "Earlier item could not be resolved; clarify it first.",
  EMPTY_CART: "Add at least one item before preparing checkout.",
  UNCOMMITTED_BILL: "Complete checkout and payment confirmation before printing this bill.",
  NO_COMMITTED_INVOICE: "No committed invoice found in this store to print yet.",
  NON_EMPTY_DRAFT: "Current bill already has items. Retain it or confirm starting a new bill.",
};

function formatQty(qtyBase: number, displayUnit: string, dimension?: string): string {
  if (dimension === "MASS") {
    return qtyBase === 1 ? "1 gram" : `${qtyBase} grams`;
  }
  if (dimension === "VOLUME") {
    return `${qtyBase} mL`;
  }
  if (dimension === "LENGTH") {
    return `${qtyBase} cm`;
  }
  switch (displayUnit) {
    case "g":
      return qtyBase === 1 ? "1 gram" : `${qtyBase} grams`;
    case "mL":
      return `${qtyBase} mL`;
    case "cm":
      return `${qtyBase} cm`;
    case "packet":
      return qtyBase === 1 ? "1 packet" : `${qtyBase} packets`;
    case "box":
      return qtyBase === 1 ? "1 box" : `${qtyBase} boxes`;
    default:
      return `${qtyBase}`;
  }
}

function formatTotal(cart: CartSnapshot, locale: string): string {
  if (cart.totalMinor === null) return "unavailable";
  return formatMoney(cart.totalMinor, cart.currencyCode, cart.currencyScale, locale);
}

function candidateQuestion(
  pending: CartSnapshot["pending"][number],
  catalogueById: Map<string, CatalogueEntry>,
): string {
  const parsed = storedProposal.safeParse(pending.proposal);
  if (parsed.success) {
    const p = parsed.data;
    if (p.missingSlot === "NUMBER_CONFIRM" && p.repairOptions && p.repairOptions.length > 0) {
      return p.repairOptions.map((o) => o.label).join(" या ") + "?";
    }
    if (p.missingSlot === "PRODUCT") {
      const q = p.quantity;
      const qtyStr =
        q && "value" in q
          ? `${q.value} ${q.unit}`
          : q
            ? `${q.numerator === 1 && q.denominator === 2 && q.unit === "kg" ? "आधा किलो" : `${q.numerator}/${q.denominator} ${q.unit}`}`
            : "";
      return qtyStr ? `किसमें ${qtyStr} और डालूँ?` : "किस आइटम में जोड़ूँ?";
    }
    if (p.missingSlot === "QUANTITY") {
      const label = pending.candidateIds[0]
        ? (catalogueById.get(pending.candidateIds[0])?.label ?? p.phrase)
        : p.phrase;
      return `कितनी ${label}?`;
    }
    if (p.missingSlot === "TARGET") {
      const entry = pending.candidateIds[0] ? catalogueById.get(pending.candidateIds[0]) : undefined;
      if (entry && pending.candidateIds.length === 1) {
        const hasDev = /[\u0900-\u097F]/u.test(p.phrase);
        const devAlias = entry.aliases.find((a) => /[\u0900-\u097F]/u.test(a.alias))?.alias;
        const name = (hasDev && devAlias) ? devAlias : entry.label;
        if (p.scaleMultiplier?.numerator === 1 && p.scaleMultiplier.denominator === 2) {
          return `${name} का आधा कर दूँ?`;
        }
        return `${name} की बात कर रहे हैं?`;
      }
    }
  }
  const labels = pending.candidateIds
    .map((id) => catalogueById.get(id)?.label)
    .filter((label): label is string => Boolean(label));
  if (labels.length >= 2) {
    return `${labels.join(", ")}?`;
  }
  if (labels.length === 1) {
    return `Confirm ${labels[0]}?`;
  }
  return "Unknown product added to pending review.";
}

function formatHindiQty(qtyBase: number, displayUnit: string, dimension?: string): string {
  if (dimension === "MASS" || displayUnit === "g") {
    return `${qtyBase} ग्राम`;
  }
  if (dimension === "VOLUME" || displayUnit === "mL") {
    return `${qtyBase} मिली`;
  }
  if (dimension === "LENGTH" || displayUnit === "cm") {
    return `${qtyBase} सेमी`;
  }
  if (displayUnit === "packet") {
    return `${qtyBase} पैकेट`;
  }
  if (displayUnit === "box") {
    return `${qtyBase} बॉक्स`;
  }
  return `${qtyBase}`;
}

export function formatCommandFeedback(
  outcomes: readonly Outcome[],
  cart: CartSnapshot,
  catalogue: readonly CatalogueEntry[],
  locale = "en-IN",
  preCart?: CartSnapshot,
  extra?: {
    clauses?: readonly ParsedClause[];
    clientAction?: CommandClientAction;
  },
): string {
  const catalogueById = new Map(catalogue.map((entry) => [entry.variantId, entry]));

  if (outcomes.length === 1 && outcomes[0].intent === "PREPARE_CHECKOUT" && outcomes[0].status === "applied") {
    return `Your bill is ready for review — आपका बिल तैयार है। Total ${formatTotal(cart, locale)}.`;
  }

  const applied = outcomes.filter((o) => o.status === "applied");
  const ambiguous = outcomes.filter((o) => o.status === "ambiguous");
  const rejected = outcomes.filter((o) => o.status === "rejected");

  const parts: string[] = [];

  if (applied.length > 0) {
    if (applied.every((o) => o.intent === "UNDO")) {
      parts.push(`पिछला बदलाव वापस कर दिया। Undid last change. Total ${formatTotal(cart, locale)}.`);
    } else if (applied.every((o) => o.intent === "PRINT_INVOICE")) {
      const invNum = extra?.clientAction?.kind === "PRINT_INVOICE" ? extra.clientAction.invoiceNumber : null;
      parts.push(invNum ? `Invoice ${invNum} ready to print.` : "Invoice ready to print.");
    } else if (applied.every((o) => o.intent === "START_NEW_BILL")) {
      parts.push("नया बिल शुरू कर दिया है। Started a new bill.");
    } else if (applied.every((o) => o.intent === "QUERY_CART")) {
      const queryOut = applied[0];
      const clause = extra?.clauses?.find((c) => c.clauseIndex === queryOut.clauseIndex);
      if (clause?.kind === "QUERY_CART" && clause.queryType === "item_count") {
        parts.push(
          cart.items.length === 0
            ? `बिल खाली है। Total ${formatTotal(cart, locale)}.`
            : `बिल में ${cart.items.length} अलग-अलग आइटम हैं। कुल ${formatTotal(cart, locale)}।`,
        );
      } else if (clause?.kind === "QUERY_CART" && clause.queryType === "item_quantity") {
        if (queryOut.affectedVariantIds.length === 0) {
          parts.push("बिल में वह आइटम नहीं है। That item is not in the cart.");
        } else if (queryOut.affectedVariantIds.length === 1) {
          const line = cart.items.find((l) => l.variant_id === queryOut.affectedVariantIds[0]);
          const label = catalogueById.get(queryOut.affectedVariantIds[0])?.label ?? "Item";
          parts.push(
            line
              ? `बिल में ${label} ${formatHindiQty(line.qty_base, line.displayUnit, line.dimension)} है।`
              : "बिल में वह आइटम नहीं है।",
          );
        } else {
          const summaries = queryOut.affectedVariantIds
            .map((vid) => {
              const line = cart.items.find((l) => l.variant_id === vid);
              const label = catalogueById.get(vid)?.label ?? vid;
              return line ? `${label}: ${formatHindiQty(line.qty_base, line.displayUnit, line.dimension)}` : null;
            })
            .filter(Boolean);
          parts.push(summaries.join(", ") + "।");
        }
      } else {
        parts.push(
          cart.pending.length > 0
            ? `Confirmed subtotal ${formatTotal(cart, locale)} (${cart.pending.length} pending confirmation).`
            : cart.items.length === 0
              ? `बिल खाली है। Total ${formatTotal(cart, locale)}.`
              : `आपका कुल बिल ${formatTotal(cart, locale)} है।`,
        );
      }
    } else if (applied.every((o) => o.intent === "DISCARD_PENDING")) {
      parts.push(`Discarded pending item. Total ${formatTotal(cart, locale)}.`);
    } else if (applied.every((o) => o.intent === "REMOVE_ITEM")) {
      const removedVariant = applied[0].affectedVariantIds[0];
      const label = removedVariant ? (catalogueById.get(removedVariant)?.label ?? "item") : "item";
      parts.push(`Removed ${label}. Total ${formatTotal(cart, locale)}.`);
    } else if (
      applied.length === 1 &&
      applied[0].intent === "DECREMENT_QUANTITY" &&
      applied[0].affectedVariantIds.length === 1 &&
      preCart &&
      preCart.version !== cart.version
    ) {
      const vid = applied[0].affectedVariantIds[0];
      const preLine = preCart.items.find((l) => l.variant_id === vid);
      const postLine = cart.items.find((l) => l.variant_id === vid);
      const label = catalogueById.get(vid)?.label ?? vid;
      const unit = preLine?.displayUnit ?? postLine?.displayUnit ?? "piece";
      const dim = preLine?.dimension ?? postLine?.dimension;
      if (preLine && postLine) {
        const delta = preLine.qty_base - postLine.qty_base;
        if (delta > 0) {
          parts.push(
            `Removed ${formatQty(delta, unit, dim)} ${label}. ${formatQty(postLine.qty_base, unit, dim)} remaining. Total ${formatTotal(cart, locale)}.`,
          );
        } else {
          parts.push(`Updated ${label} to ${formatQty(postLine.qty_base, unit, dim)}. Total ${formatTotal(cart, locale)}.`);
        }
      } else {
        parts.push(`Removed ${label}. Total ${formatTotal(cart, locale)}.`);
      }
    } else if (
      applied.length === 1 &&
      (applied[0].intent === "INCREMENT_QUANTITY" || applied[0].intent === "SET_QUANTITY") &&
      applied[0].affectedVariantIds.length === 1 &&
      preCart &&
      preCart.version !== cart.version
    ) {
      const vid = applied[0].affectedVariantIds[0];
      const preLine = preCart.items.find((l) => l.variant_id === vid);
      const postLine = cart.items.find((l) => l.variant_id === vid);
      const label = catalogueById.get(vid)?.label ?? vid;
      const unit = postLine?.displayUnit ?? preLine?.displayUnit ?? "piece";
      const dim = postLine?.dimension ?? preLine?.dimension;
      if (applied[0].intent === "INCREMENT_QUANTITY" && preLine && postLine && postLine.qty_base > preLine.qty_base) {
        const delta = postLine.qty_base - preLine.qty_base;
        parts.push(`Added ${formatQty(delta, unit, dim)} more ${label}. Total ${formatTotal(cart, locale)}.`);
      } else if (postLine) {
        parts.push(`${label} अब ${formatHindiQty(postLine.qty_base, unit, dim)} है। Total ${formatTotal(cart, locale)}.`);
      } else {
        parts.push(`Updated ${label}. Total ${formatTotal(cart, locale)}.`);
      }
    } else {
      const uniqueVids = [...new Set(applied.flatMap((o) => o.affectedVariantIds))];
      if (uniqueVids.length === 1) {
        const vid = uniqueVids[0];
        const postLine = cart.items.find((l) => l.variant_id === vid);
        const label = catalogueById.get(vid)?.label ?? vid;
        if (postLine) {
          parts.push(
            `${label} अब ${formatHindiQty(postLine.qty_base, postLine.displayUnit, postLine.dimension)} है। Total ${formatTotal(cart, locale)}.`,
          );
        } else {
          parts.push(`Updated ${label}. Total ${formatTotal(cart, locale)}.`);
        }
      } else {
        const names = uniqueVids.map((id) => catalogueById.get(id)?.label ?? id);
        const label = names.length > 0 ? names.join(", ") : `${applied.length} item(s)`;
        parts.push(`Updated ${label}. Total ${formatTotal(cart, locale)}.`);
      }
    }
  }

  if (ambiguous.length > 0) {
    const firstPending = cart.pending.find((p) => p.id === ambiguous[0].clarificationId) ?? cart.pending[0];
    if (firstPending) {
      parts.push(candidateQuestion(firstPending, catalogueById));
    } else {
      parts.push("Clarification required.");
    }
  }

  if (rejected.length > 0 && parts.length === 0) {
    const reason = rejected[0].reasonCode ?? "UNSUPPORTED_CLAUSE";
    return REASON_MESSAGES[reason] ?? "Unable to process command.";
  }

  if (rejected.length > 0 && parts.length > 0) {
    const reason = rejected[0].reasonCode ?? "UNSUPPORTED_CLAUSE";
    parts.push(REASON_MESSAGES[reason] ?? "One clause could not be applied.");
  }

  return parts.join(" ") || `Cart updated. Total ${formatTotal(cart, locale)}.`;
}
