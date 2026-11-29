import type { Draft } from "./repositories";
import type { CartCommand, HistoryState, Outcome, PendingProposal } from "./cart-contracts";

export interface CartVariant {
  variant_id: string;
  productName: string;
  label: string;
  sku: string;
  dimension: string;
  displayUnit: string;
  priceBasisQty: number;
  rateMinor: number;
  stockQty: number;
  revision: number;
  active: boolean;
}

export interface Currency {
  currencyCode: string;
  currencyScale: number;
}

export type ReceiptInput = Pick<CartCommand, "commandId" | "expectedVersion" | "source">;

// All operations on this port are bound to one explicit (store, cart) pair.
export interface CartRepository {
  draft(): Draft | undefined;
  lineVariants(): CartVariant[];
  variant(id: string): CartVariant | undefined;
  putLine(id: string, variantId: string, qtyBase: number): void;
  removeLine(id: string): void;
  putPending(
    id: string,
    commandId: string,
    clause: number,
    reason: string,
    proposal: PendingProposal,
    candidates: string[],
  ): void;
  pendingStatus(id: string, status: "OPEN" | "RESOLVED" | "DISCARDED"): void;
  receipt(commandId: string): { hash: string; outcomes: Outcome[] } | undefined;
  startReceipt(command: ReceiptInput, hash: string): void;
  finishReceipt(commandId: string, version: number, outcomes: Outcome[]): void;
  diagnostic(command: ReceiptInput, outcomes: Outcome[], elapsedMs: number): void;
  latestChange(): { id: string; before: HistoryState } | undefined;
  recentFocusVariantId?(): string | null;
  markUndone(id: string): void;
  audit(
    commandId: string,
    sequence: number,
    kind: string,
    before: HistoryState,
    after: HistoryState,
  ): void;
  advance(version: number, cancel: boolean): void;
}

export interface CartPersistence {
  read<T>(work: () => T): T;
  write<T>(work: () => T): T;
  savepoint<T>(work: () => T): T;
  currency(storeId: string): Currency | undefined;
  insertCart(storeId: string, cartId: string): void;
  forCart(storeId: string, cartId: string): CartRepository;
}
