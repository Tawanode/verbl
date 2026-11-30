import { randomUUID } from "node:crypto";
import {
  CommerceError,
  lineTotal,
  MAX_QTY,
  normalizeQuantity,
  sumMoney,
  type Quantity,
} from "../domain/commerce";
import { fingerprint } from "../shared/contracts";
import type {
  CartAction,
  CartCommand,
  HistoryState,
  Outcome,
  PendingProposal,
} from "./cart-contracts";
import { cartActionSchema, storedProposal } from "./cart-contracts";
import type { CartPersistence, CartRepository, CartVariant, Currency, ReceiptInput } from "./cart-repository";
import type { Draft } from "./repositories";
export { actionRequest } from "./cart-contracts";

type CartLine = Draft["items"][number] & CartVariant & { lineTotalMinor: number | null };
export interface CartSnapshot extends Omit<Draft, "items">, Currency {
  items: CartLine[];
  totalMinor: number | null;
}

export type LanguageStep =
  | Exclude<CartAction, { kind: "CANCEL_CART" }>
  | { kind: "DISCARD_ALL_PENDING"; clarificationIds: string[] }
  | { kind: "PREPARE_CHECKOUT" }
  | {
      kind: "QUERY_CART";
      queryType: "total" | "item_count" | "item_quantity" | "item_price";
      affectedVariantIds: string[];
      reasonCode?: string;
    }
  | { kind: "PRINT_INVOICE" }
  | { kind: "START_NEW_BILL" }
  | { kind: "REJECT"; intent: string; reasonCode: string };
export type LanguageClause = (
  cart: CartSnapshot,
  previous: readonly Outcome[],
  focusVariantId?: string | null,
) => LanguageStep;
interface TranscriptCommand extends ReceiptInput {
  source: "voice" | "text";
  text: string;
  locale: string;
}

function found<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new CommerceError(404, "NOT_FOUND", message);
  return value;
}

// A catalogue edit can push an existing draft beyond financial bounds. Keep
// its lines addressable so the operator can correct or remove them.
function nullablePrice(calculate: () => number) {
  try {
    return calculate();
  } catch (error) {
    if (error instanceof CommerceError) return null;
    throw error;
  }
}

function readCart(repo: CartRepository, currency: Currency): CartSnapshot {
  const draft = found(repo.draft(), "Cart not found.");
  const variants = new Map(repo.lineVariants().map((v) => [v.variant_id, v]));
  const items = draft.items.map((line) => {
    const v = found(variants.get(line.variant_id), "Variant not found.");
    return {
      ...v,
      ...line,
      lineTotalMinor: nullablePrice(() => lineTotal(line.qty_base, v.rateMinor, v.priceBasisQty)),
    };
  });
  const totals = items.map((line) => line.lineTotalMinor);
  const totalMinor = totals.every((n): n is number => n !== null)
    ? nullablePrice(() => sumMoney(totals))
    : null;
  return { ...draft, ...currency, items, totalMinor };
}

function assertOpen(cart: CartSnapshot) {
  if (cart.status !== "OPEN") throw new CommerceError(409, "CART_CLOSED", "The cart must be open.");
}

function checkAvailable(variant: CartVariant, quantity: number) {
  if (!variant.active)
    throw new CommerceError(409, "INACTIVE_VARIANT", "This product or variant is inactive.");
  if (quantity <= 0 || quantity > MAX_QTY)
    throw new CommerceError(422, "INVALID_QUANTITY", "Quantity is outside the permitted range.");
  if (quantity > variant.stockQty)
    throw new CommerceError(
      409,
      "INSUFFICIENT_STOCK",
      "The requested quantity exceeds current stock.",
    );
}

export function requireBillableCart(cart: CartSnapshot) {
  assertOpen(cart);
  if (cart.pending.length)
    throw new CommerceError(
      409,
      "PENDING_CLARIFICATIONS",
      "Resolve or discard open clarifications first.",
    );
  if (!cart.items.length)
    throw new CommerceError(422, "EMPTY_CART", "Add an item before checkout.");
  const items = cart.items.map((item) => {
    checkAvailable(item, item.qty_base);
    if (item.lineTotalMinor === null)
      throw new CommerceError(422, "MONEY_LIMIT", "Line total exceeds the permitted amount.");
    return { ...item, lineTotalMinor: item.lineTotalMinor };
  });
  if (cart.totalMinor === null)
    throw new CommerceError(422, "MONEY_LIMIT", "Cart total exceeds the permitted amount.");
  return { ...cart, items, totalMinor: cart.totalMinor };
}

function state(cart: CartSnapshot): HistoryState {
  return {
    lines: cart.items.map(({ id, variant_id, qty_base }) => ({ id, variant_id, qty_base })),
    openPendingIds: cart.pending.map((pending) => pending.id),
  };
}

function restore(repo: CartRepository, current: CartSnapshot) {
  const group = repo.latestChange();
  if (!group) throw new CommerceError(409, "NO_ACTION", "There is no cart action to undo.");
  const target = group.before;
  const priorIds = new Set(target.lines.map((line) => line.id));
  for (const line of current.items) if (!priorIds.has(line.id)) repo.removeLine(line.id);
  for (const row of target.lines) {
    if (current.items.some((line) => line.id === row.id && line.qty_base === row.qty_base))
      continue;
    const variant = found(repo.variant(row.variant_id), "Variant not found.");
    checkAvailable(variant, row.qty_base);
    lineTotal(row.qty_base, variant.rateMinor, variant.priceBasisQty);
    repo.putLine(row.id, row.variant_id, row.qty_base);
  }
  const priorPending = new Set(target.openPendingIds);
  const currentPending = new Set(current.pending.map((p) => p.id));
  for (const id of currentPending) if (!priorPending.has(id)) repo.pendingStatus(id, "DISCARDED");
  for (const id of priorPending) if (!currentPending.has(id)) repo.pendingStatus(id, "OPEN");
  repo.markUndone(group.id);
}

function editVariant(
  repo: CartRepository,
  cart: CartSnapshot,
  intent: PendingProposal["intent"],
  variant: CartVariant,
  quantity?: Quantity,
  oldQuantity?: Quantity,
) {
  const line = cart.items.find((item) => item.variant_id === variant.variant_id);
  if (intent !== "ADD_ITEM" && !line)
    throw new CommerceError(404, "LINE_NOT_FOUND", "Cart line not found.");
  if (
    oldQuantity &&
    normalizeQuantity(variant.dimension, oldQuantity, variant.displayUnit) !== line?.qty_base
  ) {
    throw new CommerceError(
      409,
      "QUANTITY_MISMATCH",
      "The previous quantity does not match this cart line.",
    );
  }
  if (intent === "REMOVE_ITEM" && line) {
    repo.removeLine(line.id);
    return;
  }
  if (!quantity) throw new CommerceError(422, "INVALID_QUANTITY", "Specify the quantity to apply.");
  const normalized = normalizeQuantity(variant.dimension, quantity, variant.displayUnit);
  if (intent === "DECREMENT_QUANTITY" && line) {
    const remaining = line.qty_base - normalized;
    if (remaining < 0) {
      throw new CommerceError(
        409,
        "INSUFFICIENT_CART_QUANTITY",
        `Only ${line.qty_base} ${variant.displayUnit} in cart; cannot remove ${normalized} ${variant.displayUnit}.`,
      );
    }
    if (remaining === 0) {
      repo.removeLine(line.id);
      return;
    }
    checkAvailable(variant, remaining);
    lineTotal(remaining, variant.rateMinor, variant.priceBasisQty);
    repo.putLine(line.id, variant.variant_id, remaining);
    return;
  }
  const qtyBase = intent === "SET_QUANTITY" ? normalized : (line?.qty_base ?? 0) + normalized;
  checkAvailable(variant, qtyBase);
  lineTotal(qtyBase, variant.rateMinor, variant.priceBasisQty);
  repo.putLine(line?.id ?? randomUUID(), variant.variant_id, qtyBase);
}

function normalizePendingKey(input: string): string {
  return input.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

function samePendingQuantity(a: Quantity | undefined, b: Quantity | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function findMatchingOpenPending(
  openPending: CartSnapshot["pending"],
  reason: string,
  ids: readonly string[],
  proposal: PendingProposal,
): CartSnapshot["pending"][number] | undefined {
  const sortedIds = [...ids].sort().join(",");
  const targetPhrase = normalizePendingKey(proposal.phrase);
  const targetSelector = JSON.stringify(proposal.selector ?? {});
  return openPending.find((item) => {
    if (item.kind !== reason) return false;
    if ([...item.candidateIds].sort().join(",") !== sortedIds) return false;
    const prev = storedProposal.safeParse(item.proposal);
    if (!prev.success) return false;
    const p = prev.data;
    return (
      p.intent === proposal.intent &&
      normalizePendingKey(p.phrase) === targetPhrase &&
      (p.missingSlot ?? null) === (proposal.missingSlot ?? null) &&
      (p.reasonCode ?? null) === (proposal.reasonCode ?? null) &&
      samePendingQuantity(p.quantity, proposal.quantity) &&
      JSON.stringify(p.selector ?? {}) === targetSelector
    );
  });
}

function apply(
  repo: CartRepository,
  cart: CartSnapshot,
  commandId: string,
  action: CartAction,
  index: number,
): Outcome {
  const clauseIndex = action.clauseIndex ?? index;
  const result: Outcome = {
    clauseIndex,
    intent: action.kind,
    status: "applied",
    affectedVariantIds: [],
  };
  switch (action.kind) {
    case "ADD_ITEM":
    case "SET_QUANTITY":
    case "INCREMENT_QUANTITY":
    case "DECREMENT_QUANTITY":
    case "REMOVE_ITEM": {
      const variant =
        action.kind === "ADD_ITEM"
          ? found(repo.variant(action.variantId), "Variant not found.")
          : found(
              cart.items.find((line) => line.id === action.lineId),
              "Cart line not found.",
            );
      editVariant(
        repo,
        cart,
        action.kind,
        variant,
        "quantity" in action ? action.quantity : undefined,
        "oldQuantity" in action ? action.oldQuantity : undefined,
      );
      return { ...result, affectedVariantIds: [variant.variant_id] };
    }
    case "PENDING_CLARIFICATION": {
      const ids = [...new Set(action.candidateIds)];
      if (
        (action.reason === "AMBIGUOUS_SKU" || action.reason === "AMBIGUOUS_TARGET") &&
        ids.length < 2
      )
        throw new CommerceError(
          422,
          "INVALID_CANDIDATES",
          "Ambiguity requires two or more candidates.",
        );
      const candidates = ids.map((id) => {
        const variant = found(repo.variant(id), "Candidate variant not found.");
        if (!variant.active)
          throw new CommerceError(409, "INACTIVE_VARIANT", "Candidate is no longer active.");
        return { id, revision: variant.revision };
      });
      const existingPending = findMatchingOpenPending(cart.pending, action.reason, ids, action.proposal);
      if (existingPending) {
        return {
          ...result,
          intent: action.proposal.intent,
          status: "ambiguous",
          reasonCode: action.proposal.reasonCode ?? action.reason,
          clarificationId: existingPending.id,
        };
      }
      const clarificationId = randomUUID();
      repo.putPending(
        clarificationId,
        commandId,
        clauseIndex,
        action.reason,
        { ...action.proposal, candidates },
        ids,
      );
      return {
        ...result,
        intent: action.proposal.intent,
        status: "ambiguous",
        reasonCode: action.proposal.reasonCode ?? action.reason,
        clarificationId,
      };
    }
    case "RESOLVE_VARIANT": {
      const pending = found(
        cart.pending.find((p) => p.id === action.clarificationId),
        "Open clarification not found.",
      );
      const parsed = storedProposal.safeParse(pending.proposal);
      if (!parsed.success)
        throw new CommerceError(
          422,
          "INVALID_PROPOSAL",
          "Discard this unsupported proposal and re-enter the item.",
        );
      const proposal = parsed.data;
      if (proposal.reasonCode === "DEPENDENT_CLAUSE" || proposal.reasonCode === "UNSUPPORTED_CLAUSE")
        throw new CommerceError(422, "REENTER_CLAUSE", "Discard this clause and re-enter the intended instruction.");
      if (proposal.selector && pending.candidateIds.length === 0)
        throw new CommerceError(422, "INVALID_CANDIDATE", "No candidate matched the requested selector. Discard and re-enter the item.");
      const variant = found(repo.variant(action.variantId), "Variant not found.");
      const candidate = proposal.candidates?.find((c) => c.id === variant.variant_id);
      if (pending.candidateIds.length && !pending.candidateIds.includes(variant.variant_id))
        throw new CommerceError(
          422,
          "INVALID_CANDIDATE",
          "Select a candidate from this clarification.",
        );
      if (!variant.active || (candidate && candidate.revision !== variant.revision))
        throw new CommerceError(
          409,
          "STALE_CANDIDATE",
          "The candidate changed. Re-enter the item for review.",
        );
      const targetLine = cart.items.find((item) => item.variant_id === variant.variant_id);
      const effectiveIntent =
        proposal.intent === "INCREMENT_QUANTITY" && !targetLine
          ? "ADD_ITEM"
          : proposal.intent;
      let resolvedQuantity: Quantity | undefined = action.quantity ?? proposal.quantity;
      if (!action.quantity && proposal.scaleMultiplier) {
        if (!targetLine) throw new CommerceError(404, "LINE_NOT_FOUND", "Cart line not found.");
        const scaledNum = targetLine.qty_base * proposal.scaleMultiplier.numerator;
        if (scaledNum <= 0 || scaledNum % proposal.scaleMultiplier.denominator !== 0) {
          throw new CommerceError(422, "INVALID_QUANTITY", "Scaled quantity is not a valid whole base unit.");
        }
        const baseUnit =
          variant.dimension === "MASS"
            ? "g"
            : variant.dimension === "VOLUME"
              ? "mL"
              : variant.dimension === "LENGTH"
                ? "cm"
                : variant.displayUnit;
        resolvedQuantity = {
          numerator: scaledNum,
          denominator: proposal.scaleMultiplier.denominator,
          unit: baseUnit,
        };
      } else if (!action.quantity && proposal.percentageDelta) {
        if (!targetLine) throw new CommerceError(404, "LINE_NOT_FOUND", "Cart line not found.");
        const deltaNum = targetLine.qty_base * proposal.percentageDelta.numerator;
        if (deltaNum <= 0 || deltaNum % proposal.percentageDelta.denominator !== 0) {
          throw new CommerceError(422, "INVALID_QUANTITY", "Scaled percentage quantity is not a valid whole base unit.");
        }
        const baseUnit =
          variant.dimension === "MASS"
            ? "g"
            : variant.dimension === "VOLUME"
              ? "mL"
              : variant.dimension === "LENGTH"
                ? "cm"
                : variant.displayUnit;
        resolvedQuantity = {
          numerator: deltaNum / proposal.percentageDelta.denominator,
          denominator: 1,
          unit: baseUnit,
        };
      }
      editVariant(
        repo,
        cart,
        effectiveIntent,
        variant,
        resolvedQuantity,
        proposal.oldQuantity,
      );
      repo.pendingStatus(pending.id, "RESOLVED");
      return { ...result, affectedVariantIds: [variant.variant_id], clarificationId: pending.id };
    }
    case "DISCARD_PENDING": {
      const pending = found(
        cart.pending.find((p) => p.id === action.clarificationId),
        "Open clarification not found.",
      );
      repo.pendingStatus(pending.id, "DISCARDED");
      return { ...result, clarificationId: pending.id };
    }
    case "UNDO":
      restore(repo, cart);
      return result;
    case "CANCEL_CART":
      for (const pending of cart.pending) repo.pendingStatus(pending.id, "DISCARDED");
      return result;
  }
}

function applyAndRead(
  repo: CartRepository, cart: CartSnapshot, money: Currency, commandId: string,
  action: CartAction, index: number,
) {
  const outcome = apply(repo, cart, commandId, action, index);
  const updated = readCart(repo, money);
  if (updated.totalMinor === null && action.kind !== "REMOVE_ITEM" && action.kind !== "CANCEL_CART") {
    throw new CommerceError(422, "MONEY_LIMIT", "Cart total exceeds the permitted amount.");
  }
  return { outcome, cart: updated };
}

function response(commandId: string, outcomes: Outcome[], cart: CartSnapshot) {
  const feedback = cart.pending.length
    ? "Cart updated. Clarification required."
    : "Cart command processed.";
  return {
    commandId,
    cartVersion: cart.version,
    outcomes,
    pendingClarifications: cart.pending,
    cart,
    feedback,
  };
}

export function carts(persistence: CartPersistence) {
  const currency = (storeId: string) => found(persistence.currency(storeId), "Store not found.");
  function executeGroup(
    storeId: string,
    cartId: string,
    command: ReceiptInput,
    work: (repo: CartRepository, cart: CartSnapshot, money: Currency) =>
      { cart: CartSnapshot; outcomes: Outcome[]; auditKind?: string },
    startedAt?: number,
  ) {
    return persistence.write(() => {
      const repo = persistence.forCart(storeId, cartId);
      const money = currency(storeId);
      // Fingerprint the submitted input, never the context-dependent actions it resolved to.
      const hash = fingerprint({ storeId, cartId, ...command });
      const previous = repo.receipt(command.commandId);
      if (previous && previous.hash !== hash)
        throw new CommerceError(409, "COMMAND_CONFLICT", "The command ID was already used for different input.");
      let cart = readCart(repo, money);
      if (previous) return response(command.commandId, previous.outcomes, cart);
      assertOpen(cart);
      if (cart.version !== command.expectedVersion)
        throw new CommerceError(409, "STALE_VERSION", "Reload the current cart and retry.");

      const before = state(cart);
      repo.startReceipt(command, hash);
      const result = work(repo, cart, money);
      cart = result.cart;
      if (result.auditKind) {
        repo.audit(command.commandId, cart.version + 1, result.auditKind, before, state(cart));
        repo.advance(cart.version, result.auditKind === "CANCEL_CART");
        cart = readCart(repo, money);
      }
      repo.finishReceipt(command.commandId, cart.version, result.outcomes);
      if (startedAt !== undefined)
        repo.diagnostic(command, result.outcomes, Math.round(performance.now() - startedAt));
      return response(command.commandId, result.outcomes, cart);
    });
  }
  return {
    create(storeId: string, options?: { playground?: boolean }) {
      return persistence.write(() => {
        const money = currency(storeId);
        const cartId = options?.playground ? `playground-${randomUUID()}` : randomUUID();
        persistence.insertCart(storeId, cartId);
        return readCart(persistence.forCart(storeId, cartId), money);
      });
    },
    snapshot(storeId: string, cartId: string) {
      return persistence.read(() =>
        readCart(persistence.forCart(storeId, cartId), currency(storeId)),
      );
    },
    execute(storeId: string, cartId: string, command: CartCommand) {
      return executeGroup(storeId, cartId, command, (repo, cart, money) => {
        const outcomes: Outcome[] = [];
        for (const [index, action] of command.actions.entries()) {
          const result = applyAndRead(repo, cart, money, command.commandId, action, index);
          outcomes.push(result.outcome);
          cart = result.cart;
        }
        return { cart, outcomes, auditKind: command.actions.length === 1 ? command.actions[0].kind : "GROUP" };
      });
    },
    executeLanguage(
      storeId: string, cartId: string, command: TranscriptCommand,
      clauses: readonly LanguageClause[], startedAt: number,
    ) {
      return executeGroup(storeId, cartId, command, (repo, cart, money) => {
        if (!clauses.length || clauses.length > 12)
          throw new CommerceError(422, "INVALID_CLAUSES", "Use one to twelve clauses per command.");
        const outcomes: Outcome[] = [];
        let auditKind: string | undefined;
        let focusVariantId: string | null = repo.recentFocusVariantId?.() ?? null;
        for (const [clauseIndex, resolve] of clauses.entries()) {
          const step = resolve(cart, outcomes, focusVariantId);
          const intent = step.kind === "REJECT" ? step.intent : step.kind;
          const outcome: Outcome = { clauseIndex, intent, status: "rejected", affectedVariantIds: [] };
          if (step.kind === "UNDO" && clauses.length > 1)
            throw new CommerceError(422, "SEPARATE_UNDO", "Issue undo as a separate command.");
          try {
            if (step.kind === "REJECT") {
              outcomes.push({ ...outcome, reasonCode: step.reasonCode });
            } else if (step.kind === "QUERY_CART") {
              outcomes.push({
                ...outcome,
                status: "applied",
                affectedVariantIds: step.affectedVariantIds,
                ...(step.reasonCode ? { reasonCode: step.reasonCode } : {}),
              });
            } else if (step.kind === "PRINT_INVOICE" || step.kind === "START_NEW_BILL") {
              if (clauses.length > 1) {
                throw new CommerceError(422, "INVALID_CLAUSES", "Issue this command separately.");
              }
              outcomes.push({ ...outcome, status: "applied" });
            } else if (step.kind === "PREPARE_CHECKOUT") {
              if (clauses.length > 1)
                throw new CommerceError(422, "SEPARATE_CHECKOUT", "Request checkout separately.");
              requireBillableCart(cart);
              outcomes.push({ ...outcome, status: "applied" });
            } else if (step.kind === "DISCARD_ALL_PENDING") {
              persistence.savepoint(() => {
                for (const clarificationId of step.clarificationIds) {
                  const action = cartActionSchema.parse({ kind: "DISCARD_PENDING", clarificationId, clauseIndex });
                  const result = applyAndRead(repo, cart, money, command.commandId, action, clauseIndex);
                  cart = result.cart;
                }
              });
              outcomes.push({
                clauseIndex,
                intent: "DISCARD_PENDING",
                status: "applied",
                reasonCode: `DISCARDED_${step.clarificationIds.length}`,
                affectedVariantIds: [],
              });
              auditKind = clauses.length === 1 ? "DISCARD_PENDING" : "GROUP";
            } else {
              const action = cartActionSchema.parse({ ...step, clauseIndex });
              // Nested SQLite transaction rolls back even errors raised after a line write.
              const result = persistence.savepoint(() =>
                applyAndRead(repo, cart, money, command.commandId, action, clauseIndex),
              );
              cart = result.cart;
              outcomes.push(result.outcome);
              if (result.outcome.status === "applied" && result.outcome.affectedVariantIds.length === 1) {
                const candidateFocus = result.outcome.affectedVariantIds[0];
                focusVariantId = cart.items.some((i) => i.variant_id === candidateFocus)
                  ? candidateFocus
                  : null;
              }
              auditKind = clauses.length === 1 ? step.kind : "GROUP";
            }
          } catch (error) {
            if (!(error instanceof CommerceError)) throw error;
            outcomes.push({ ...outcome, reasonCode: error.code });
          }
        }
        return { cart, outcomes, auditKind };
      }, startedAt);
    },
  };
}
