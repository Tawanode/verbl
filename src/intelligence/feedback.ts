import type { CartSnapshot } from "../application/cart";
import type { Outcome } from "../application/cart-contracts";
import type { CatalogueEntry } from "../application/repositories";
import { formatMoney } from "../domain/commerce";

const REASON_MESSAGES: Record<string, string> = {
  UNKNOWN_PRODUCT: "Product was not found in this store catalogue.",
  AMBIGUOUS_SKU: "Multiple product variants matched. Please choose one.",
  AMBIGUOUS_TARGET: "Multiple items matched. Please specify which item.",
  FUZZY_MATCH: "Please confirm the suggested product match.",
  INVALID_UNIT: "Unit is missing or incompatible with this product.",
  INVALID_QUANTITY: "Quantity is missing or not valid for this item.",
  UNSUPPORTED_NUMBER: "Number expression is not supported; specify an exact value.",
  INSUFFICIENT_STOCK: "Requested quantity exceeds available stock.",
  INACTIVE_VARIANT: "Selected product variant is inactive.",
  LINE_NOT_FOUND: "That item is not in the active cart.",
  QUANTITY_MISMATCH: "The previous quantity did not match the cart line.",
  NO_MATCHING_VARIANT: "No variant matched the requested qualifier.",
  PRICE_OVERRIDE_NOT_ALLOWED: "Spoken prices cannot override catalogue rates.",
  PENDING_CLARIFICATIONS: "Resolve or discard pending items before checkout.",
  NO_ACTION: "No valid billing command was recognized.",
  UNSUPPORTED_CLAUSE: "This instruction is outside supported billing commands.",
  DEPENDENT_CLAUSE: "Earlier item could not be resolved; clarify it first.",
  EMPTY_CART: "Add at least one item before preparing checkout.",
};

function formatTotal(cart: CartSnapshot, locale: string): string {
  if (cart.totalMinor === null) return "unavailable";
  return formatMoney(cart.totalMinor, cart.currencyCode, cart.currencyScale, locale);
}

function candidateQuestion(
  pending: CartSnapshot["pending"][number],
  catalogueById: Map<string, CatalogueEntry>,
): string {
  const labels = pending.candidateIds
    .map((id) => catalogueById.get(id)?.label)
    .filter((label): label is string => Boolean(label));
  if (labels.length >= 2) {
    return `Clarify: ${labels.join(", ")}?`;
  }
  if (labels.length === 1) {
    return `Confirm ${labels[0]}?`;
  }
  return "Unknown product added to pending review.";
}

export function formatCommandFeedback(
  outcomes: readonly Outcome[],
  cart: CartSnapshot,
  catalogue: readonly CatalogueEntry[],
  locale = "en-IN",
): string {
  const catalogueById = new Map(catalogue.map((entry) => [entry.variantId, entry]));

  if (outcomes.length === 1 && outcomes[0].intent === "PREPARE_CHECKOUT" && outcomes[0].status === "applied") {
    return `Ready for checkout review. Total ${formatTotal(cart, locale)}.`;
  }

  const applied = outcomes.filter((o) => o.status === "applied");
  const ambiguous = outcomes.filter((o) => o.status === "ambiguous");
  const rejected = outcomes.filter((o) => o.status === "rejected");

  const parts: string[] = [];

  if (applied.length > 0) {
    if (applied.every((o) => o.intent === "UNDO")) {
      parts.push(`Undid last change. Total ${formatTotal(cart, locale)}.`);
    } else if (applied.every((o) => o.intent === "DISCARD_PENDING")) {
      parts.push(`Discarded pending item. Total ${formatTotal(cart, locale)}.`);
    } else if (applied.every((o) => o.intent === "REMOVE_ITEM")) {
      parts.push(`Removed item. Total ${formatTotal(cart, locale)}.`);
    } else {
      const names = [...new Set(
        applied.flatMap((o) =>
          o.affectedVariantIds.map((id) => catalogueById.get(id)?.label ?? id),
        ),
      )];
      const label = names.length > 0 ? names.join(", ") : `${applied.length} item(s)`;
      parts.push(`Updated ${label}. Total ${formatTotal(cart, locale)}.`);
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
