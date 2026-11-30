import type { CartSnapshot } from "../application/cart";
import { storedProposal, type Outcome } from "../application/cart-contracts";
import type { CatalogueEntry } from "../application/repositories";
import { matchCatalogue } from "./catalogue-matcher";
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
  NO_PENDING_CLARIFICATION: "There are no pending clarifications to discard.",
  NO_MATCHING_PENDING: "No pending clarification matched that item.",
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
    if (qtyBase >= 1000) {
      const kg = Number((qtyBase / 1000).toFixed(3));
      return `${qtyBase} grams (${kg} kg)`;
    }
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
      if (qtyBase >= 1000) {
        const kg = Number((qtyBase / 1000).toFixed(3));
        return `${qtyBase} grams (${kg} kg)`;
      }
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

function formatProposalQtyText(
  quantity: unknown,
  entry?: CatalogueEntry,
): string | null {
  if (!quantity || typeof quantity !== "object") return null;
  const q = quantity as {
    value?: string | number;
    numerator?: number;
    denominator?: number;
    unit?: string;
  };
  let val: number | null = null;
  if (q.value !== undefined) {
    val = Number(q.value);
  } else if (q.numerator !== undefined && q.denominator !== undefined && q.denominator > 0) {
    val = q.numerator / q.denominator;
  }
  const unit = q.unit ?? entry?.displayUnit;
  if (val === null || !Number.isFinite(val)) return null;
  const numStr = Number.isInteger(val) ? String(val) : String(Number(val.toFixed(3)));
  if (!unit) return numStr;
  switch (unit) {
    case "kg":
      return val === 1 ? "1 kilogram" : `${numStr} kilograms`;
    case "g":
      return val === 1 ? "1 gram" : `${numStr} grams`;
    case "L":
      return val === 1 ? "1 litre" : `${numStr} litres`;
    case "mL":
      return `${numStr} millilitres`;
    case "m":
      return val === 1 ? "1 metre" : `${numStr} metres`;
    case "cm":
      return `${numStr} cm`;
    case "packet":
      return val === 1 ? "1 packet" : `${numStr} packets`;
    case "box":
      return val === 1 ? "1 box" : `${numStr} boxes`;
    case "piece":
      return val === 1 ? "1 piece" : `${numStr} pieces`;
    default:
      return `${numStr} ${unit}`;
  }
}

function candidateQuestion(
  pending: CartSnapshot["pending"][number],
  catalogueById: Map<string, CatalogueEntry>,
  options: { preferEnglish?: boolean; pendingCount?: number; storeName?: string } = {},
): string {
  const { preferEnglish = false, pendingCount = 1, storeName } = options;
  const parsed = storedProposal.safeParse(pending.proposal);
  if (parsed.success) {
    const p = parsed.data;
    if (pending.candidateIds.length === 0 && p.reasonCode === "UNKNOWN_PRODUCT") {
      const rawPhrase = p.phrase.trim();
      if (rawPhrase) {
        const hasDev = /[\u0900-\u097F]/u.test(rawPhrase);
        const displayName = hasDev
          ? rawPhrase
          : rawPhrase.replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
        if (hasDev && !preferEnglish) {
          return `${displayName} इस स्टोर के कैटलॉग में उपलब्ध नहीं है।`;
        }
        return storeName
          ? `${displayName} is not available in the ${storeName} catalogue.`
          : `${displayName} is not available in this store catalogue.`;
      }
    }
    if (p.missingSlot === "NUMBER_CONFIRM" && p.repairOptions && p.repairOptions.length > 0) {
      const hasFractionalTimeAlt = p.repairOptions.some((o) => {
        const val = "value" in o.quantity ? Number(o.quantity.value) : o.quantity.numerator / o.quantity.denominator;
        return !Number.isInteger(val);
      });
      if (hasFractionalTimeAlt) {
        const firstOpt = p.repairOptions[0];
        const firstVal =
          "value" in firstOpt.quantity
            ? Number(firstOpt.quantity.value)
            : firstOpt.quantity.numerator / firstOpt.quantity.denominator;
        const unitLabel =
          firstOpt.quantity.unit === "g"
            ? firstVal === 1
              ? "gram"
              : "grams"
            : firstOpt.quantity.unit;
        return `Did you mean ${firstVal} ${unitLabel}? (${p.repairOptions.map((o) => o.label).join(" या ")}?)`;
      }
      return p.repairOptions.map((o) => o.label).join(" या ") + "?";
    }
    if (p.missingSlot === "UNIT") {
      const label = pending.candidateIds[0]
        ? (catalogueById.get(pending.candidateIds[0])?.label ?? p.phrase)
        : p.phrase;
      const opts = p.repairOptions?.map((o) => o.label).join(" or ");
      return opts ? `Which unit for ${label}: ${opts}?` : `Which unit for ${label}?`;
    }
    if (p.missingSlot === "PRODUCT") {
      if (preferEnglish) {
        const qtyText = formatProposalQtyText(p.quantity);
        if (qtyText) {
          if (p.intent === "INCREMENT_QUANTITY") {
            return `Which item would you like to add ${qtyText} more of?`;
          }
          const capQty = qtyText[0].toUpperCase() + qtyText.slice(1);
          return `${capQty} of which product?`;
        }
        return p.intent === "INCREMENT_QUANTITY"
          ? "Which item would you like to add more of?"
          : "Which product would you like to add?";
      }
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
      return preferEnglish ? `How much ${label} would you like?` : `कितनी ${label}?`;
    }
    if (p.missingSlot === "TARGET") {
      const entry = pending.candidateIds[0] ? catalogueById.get(pending.candidateIds[0]) : undefined;
      if (entry && pending.candidateIds.length === 1) {
        const hasDev = /[\u0900-\u097F]/u.test(p.phrase);
        const devAlias = entry.aliases.find((a) => /[\u0900-\u097F]/u.test(a.alias))?.alias;
        const name = hasDev && devAlias ? devAlias : entry.label;
        if (p.scaleMultiplier?.numerator === 1 && p.scaleMultiplier.denominator === 2) {
          return preferEnglish ? `Make ${name} half?` : `${name} का आधा कर दूँ?`;
        }
        return preferEnglish ? `Did you mean ${name}?` : `${name} की बात कर रहे हैं?`;
      }
    }
    if (p.reasonCode === "FUZZY_MATCH" && pending.candidateIds.length === 1) {
      const entry = catalogueById.get(pending.candidateIds[0]);
      if (entry) {
        const qtyStr = formatProposalQtyText(p.quantity, entry);
        const itemDesc = qtyStr ? `${qtyStr} of ${entry.label}` : entry.label;
        if (preferEnglish) {
          if (pendingCount > 1) {
            return `${pendingCount} product suggestions need confirmation. Did you mean ${entry.label} for the first item?`;
          }
          return `I heard ${p.phrase}. Did you mean ${itemDesc}?`;
        }
        return `Did you mean ${itemDesc}?`;
      }
    }
  }
  if (preferEnglish && pending.candidateIds.length >= 2) {
    const entries = pending.candidateIds
      .map((id) => catalogueById.get(id))
      .filter((entry): entry is CatalogueEntry => Boolean(entry));
    if (entries.length >= 2 && entries.every((entry) => entry.productId === entries[0].productId)) {
      const priceTexts = entries.map((entry) => {
        const priceMinor =
          typeof entry.attributes.price_point_minor === "number"
            ? entry.attributes.price_point_minor
            : entry.rateMinor;
        return priceMinor % 100 === 0 ? `₹${priceMinor / 100}` : `₹${(priceMinor / 100).toFixed(2)}`;
      });
      if (new Set(priceTexts).size === priceTexts.length) {
        const joinedPrices =
          priceTexts.length === 2
            ? `${priceTexts[0]} or ${priceTexts[1]}`
            : `${priceTexts.slice(0, -1).join(", ")} or ${priceTexts[priceTexts.length - 1]}`;
        return `Which ${entries[0].name} variant? ${joinedPrices}?`;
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

function formatInvalidUnitFeedback(
  clause: ParsedClause | undefined,
  catalogue: readonly CatalogueEntry[],
): string {
  if (clause && (clause.kind === "ADD_ITEM" || clause.kind === "SET_QUANTITY" || clause.kind === "INCREMENT_QUANTITY" || clause.kind === "DECREMENT_QUANTITY") && clause.phrase) {
    const match = matchCatalogue(clause.phrase, catalogue, clause.selector, clause.unit);
    const entry = match.kind === "EXACT" ? match.entry : match.kind === "AMBIGUOUS" ? match.candidates[0] : undefined;
    if (entry) {
      const sameDim =
        match.kind === "EXACT" ||
        (match.kind === "AMBIGUOUS" && match.candidates.every((c) => c.dimension === entry.dimension));
      if (sameDim) {
        switch (entry.dimension) {
          case "VOLUME":
            return `${entry.label} is sold by volume. Please specify the quantity in litres or millilitres.`;
          case "MASS":
            return `${entry.label} is sold by weight. Please specify the quantity in kilograms or grams.`;
          case "LENGTH":
            return `${entry.label} is sold by length. Please specify the quantity in metres or centimetres.`;
          case "COUNT":
            return `${entry.label} is sold by ${entry.displayUnit}. Please specify the quantity in ${entry.displayUnit}s.`;
        }
      }
    }
  }
  return REASON_MESSAGES.INVALID_UNIT;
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
    responseLocale?: string;
    originalText?: string;
    storeName?: string;
  },
): string {
  const catalogueById = new Map(catalogue.map((entry) => [entry.variantId, entry]));
  const preferEnglish =
    extra?.responseLocale === "en-IN" &&
    (!extra?.originalText || !/[\u0900-\u097F]/u.test(extra.originalText));

  if (outcomes.length === 1 && outcomes[0].intent === "PREPARE_CHECKOUT" && outcomes[0].status === "applied") {
    return preferEnglish
      ? `Your bill is ready for review. Total ${formatTotal(cart, locale)}.`
      : `Your bill is ready for review — आपका बिल तैयार है। Total ${formatTotal(cart, locale)}.`;
  }

  const applied = outcomes.filter((o) => o.status === "applied");
  const ambiguous = outcomes.filter((o) => o.status === "ambiguous");
  const rejected = outcomes.filter((o) => o.status === "rejected");

  const parts: string[] = [];

  if (applied.length > 0) {
    if (applied.every((o) => o.intent === "UNDO")) {
      parts.push(
        preferEnglish
          ? `Undid last change. Total ${formatTotal(cart, locale)}.`
          : `पिछला बदलाव वापस कर दिया। Undid last change. Total ${formatTotal(cart, locale)}.`,
      );
    } else if (applied.every((o) => o.intent === "PRINT_INVOICE")) {
      const invNum = extra?.clientAction?.kind === "PRINT_INVOICE" ? extra.clientAction.invoiceNumber : null;
      parts.push(invNum ? `Invoice ${invNum} ready to print.` : "Invoice ready to print.");
    } else if (applied.every((o) => o.intent === "START_NEW_BILL")) {
      parts.push(
        preferEnglish
          ? "New bill started. Ready for your next order."
          : "नया बिल शुरू हो गया है। अगला ऑर्डर बताइए।",
      );
    } else if (applied.every((o) => o.intent === "QUERY_CART")) {
      const queryOut = applied[0];
      const clause = extra?.clauses?.find((c) => c.clauseIndex === queryOut.clauseIndex);
      if (clause?.kind === "QUERY_CART" && clause.queryType === "item_count") {
        if (preferEnglish) {
          parts.push(
            cart.items.length === 0
              ? `Cart is empty. Total ${formatTotal(cart, locale)}.`
              : `You have ${cart.items.length} item(s) in the cart. Total ${formatTotal(cart, locale)}.`,
          );
        } else {
          parts.push(
            cart.items.length === 0
              ? `बिल खाली है। Total ${formatTotal(cart, locale)}.`
              : `बिल में ${cart.items.length} अलग-अलग आइटम हैं। कुल ${formatTotal(cart, locale)}।`,
          );
        }
      } else if (clause?.kind === "QUERY_CART" && clause.queryType === "item_price") {
        if (queryOut.affectedVariantIds.length === 0) {
          parts.push(
            preferEnglish
              ? "Product was not found in this store catalogue."
              : "यह प्रोडक्ट इस स्टोर कैटलॉग में नहीं मिला।",
          );
        } else {
          const priceLines = queryOut.affectedVariantIds
            .map((vid) => {
              const entry = catalogueById.get(vid);
              if (!entry) return null;
              const price = formatMoney(entry.rateMinor, cart.currencyCode, cart.currencyScale, locale);
              const basis =
                entry.dimension === "MASS" && entry.priceBasisQty === 1000
                  ? "1 kg"
                  : entry.dimension === "VOLUME" && entry.priceBasisQty === 1000
                    ? "1 L"
                    : `${entry.priceBasisQty} ${entry.displayUnit}`;
              return `${entry.label}: ${price} / ${basis}`;
            })
            .filter(Boolean);
          parts.push(priceLines.join(", ") + (preferEnglish ? "." : "।"));
        }
      } else if (clause?.kind === "QUERY_CART" && clause.queryType === "item_quantity") {
        if (queryOut.affectedVariantIds.length === 0) {
          parts.push(
            preferEnglish ? "That item is not in the cart." : "बिल में वह आइटम नहीं है। That item is not in the cart.",
          );
        } else if (queryOut.affectedVariantIds.length === 1) {
          const line = cart.items.find((l) => l.variant_id === queryOut.affectedVariantIds[0]);
          const label = catalogueById.get(queryOut.affectedVariantIds[0])?.label ?? "Item";
          parts.push(
            line
              ? preferEnglish
                ? `${label}: ${formatQty(line.qty_base, line.displayUnit, line.dimension)}.`
                : `बिल में ${label} ${formatHindiQty(line.qty_base, line.displayUnit, line.dimension)} है।`
              : preferEnglish
                ? "That item is not in the cart."
                : "बिल में वह आइटम नहीं है।",
          );
        } else {
          const summaries = queryOut.affectedVariantIds
            .map((vid) => {
              const line = cart.items.find((l) => l.variant_id === vid);
              const label = catalogueById.get(vid)?.label ?? vid;
              return line
                ? `${label}: ${preferEnglish ? formatQty(line.qty_base, line.displayUnit, line.dimension) : formatHindiQty(line.qty_base, line.displayUnit, line.dimension)}`
                : null;
            })
            .filter(Boolean);
          parts.push(summaries.join(", ") + (preferEnglish ? "." : "।"));
        }
      } else {
        parts.push(
          cart.pending.length > 0
            ? `Confirmed subtotal ${formatTotal(cart, locale)} (${cart.pending.length} pending confirmation).`
            : cart.items.length === 0
              ? preferEnglish
                ? `Cart is empty. Total ${formatTotal(cart, locale)}.`
                : `बिल खाली है। Total ${formatTotal(cart, locale)}.`
              : preferEnglish
                ? `Total is ${formatTotal(cart, locale)}.`
                : `आपका कुल बिल ${formatTotal(cart, locale)} है।`,
        );
      }
    } else if (applied.every((o) => o.intent === "DISCARD_PENDING")) {
      const batchMatch = applied[0].reasonCode?.match(/^DISCARDED_(\d+)$/);
      const count = batchMatch ? Number(batchMatch[1]) : applied.length;
      if (count >= 2) {
        const hindiCountWords: Record<number, string> = { 2: "दो", 3: "तीन", 4: "चार", 5: "पांच" };
        const hiCount = hindiCountWords[count] ?? String(count);
        parts.push(
          preferEnglish
            ? `${count} pending items discarded. Your confirmed items were not changed. Total ${formatTotal(cart, locale)}.`
            : `${hiCount} पेंडिंग आइटम हटा दिए हैं। आपके कन्फर्म किए हुए सामान में कोई बदलाव नहीं किया गया।`,
        );
      } else {
        parts.push(
          preferEnglish
            ? `Pending item discarded. Total ${formatTotal(cart, locale)}.`
            : `एक पेंडिंग आइटम हटा दिया है। आपके कन्फर्म किए हुए सामान में कोई बदलाव नहीं किया गया।`,
        );
      }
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
        parts.push(
          preferEnglish
            ? `${label} is now ${formatQty(postLine.qty_base, unit, dim)}. Total ${formatTotal(cart, locale)}.`
            : `${label} अब ${formatHindiQty(postLine.qty_base, unit, dim)} है। Total ${formatTotal(cart, locale)}.`,
        );
      } else {
        parts.push(`Updated ${label}. Total ${formatTotal(cart, locale)}.`);
      }
    } else {
      const uniqueVids = [...new Set(applied.flatMap((o) => o.affectedVariantIds))];
      const wasResolvedPending = applied.some((o) => o.intent === "RESOLVE_VARIANT");
      if (uniqueVids.length === 1) {
        const vid = uniqueVids[0];
        const postLine = cart.items.find((l) => l.variant_id === vid);
        const label = catalogueById.get(vid)?.label ?? vid;
        if (postLine) {
          parts.push(
            preferEnglish
              ? wasResolvedPending
                ? `${formatQty(postLine.qty_base, postLine.displayUnit, postLine.dimension)} of ${label} added. Total ${formatTotal(cart, locale)}.`
                : `${label} is now ${formatQty(postLine.qty_base, postLine.displayUnit, postLine.dimension)}. Total ${formatTotal(cart, locale)}.`
              : `${label} अब ${formatHindiQty(postLine.qty_base, postLine.displayUnit, postLine.dimension)} है। Total ${formatTotal(cart, locale)}.`,
          );
        } else {
          parts.push(`Updated ${label}. Total ${formatTotal(cart, locale)}.`);
        }
      } else {
        const names = uniqueVids.map((id) => catalogueById.get(id)?.label ?? id);
        const label = names.length > 0 ? names.join(", ") : `${applied.length} item(s)`;
        parts.push(`Updated ${label}. Total ${formatTotal(cart, locale)}.`);
      }
      if (wasResolvedPending && ambiguous.length === 0 && cart.pending.length > 0) {
        parts.push(
          candidateQuestion(cart.pending[0], catalogueById, {
            preferEnglish,
            pendingCount: cart.pending.length,
            storeName: extra?.storeName,
          }),
        );
      }
    }
  }

  if (ambiguous.length > 0) {
    const firstPending = cart.pending.find((p) => p.id === ambiguous[0].clarificationId) ?? cart.pending[0];
    if (firstPending) {
      const q = candidateQuestion(firstPending, catalogueById, {
        preferEnglish,
        pendingCount: cart.pending.length,
        storeName: extra?.storeName,
      });
      const wasExistingPending = Boolean(
        preCart && preCart.pending.some((p) => p.id === firstPending.id),
      );
      if (wasExistingPending && firstPending.candidateIds.length === 1) {
        parts.push(
          preferEnglish
            ? `${q} (Still open — say 'Yes' to confirm or 'Discard pending' to cancel.)`
            : `${q} (यह पहले से पेंडिंग है — कन्फर्म करने के लिए 'हाँ' या हटाने के लिए 'छोड़ दो' बोलें।)`,
        );
      } else {
        parts.push(q);
      }
    } else {
      parts.push("Clarification required.");
    }
  }

  if (rejected.length > 0 && parts.length === 0) {
    const reason = rejected[0].reasonCode ?? "UNSUPPORTED_CLAUSE";
    if (reason === "INVALID_UNIT") {
      const clause = extra?.clauses?.find((c) => c.clauseIndex === rejected[0].clauseIndex);
      return formatInvalidUnitFeedback(clause, catalogue);
    }
    return REASON_MESSAGES[reason] ?? "Unable to process command.";
  }

  if (rejected.length > 0 && parts.length > 0) {
    const reason = rejected[0].reasonCode ?? "UNSUPPORTED_CLAUSE";
    if (reason === "INVALID_UNIT") {
      const clause = extra?.clauses?.find((c) => c.clauseIndex === rejected[0].clauseIndex);
      parts.push(formatInvalidUnitFeedback(clause, catalogue));
    } else {
      parts.push(REASON_MESSAGES[reason] ?? "One clause could not be applied.");
    }
  }

  return parts.join(" ") || `Cart updated. Total ${formatTotal(cart, locale)}.`;
}
