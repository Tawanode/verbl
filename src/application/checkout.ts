import { z } from "zod";
import { CommerceError, sumMoney } from "../domain/commerce";
import { fingerprint, idSchema, versionSchema } from "../shared/contracts";
import { requireBillableCart, type CartSnapshot } from "./cart";

export const quoteRequest = z.strictObject({
  expectedVersion: versionSchema,
  settlementKind: z.enum(["CASH", "DIGITAL", "CREDIT"]),
  customerId: idSchema.nullable().optional(),
});

export const checkoutRequest = quoteRequest.extend({
  requestKey: idSchema,
  quoteFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  confirmed: z.boolean(),
  fundsReceived: z.boolean().optional(),
});

export type QuoteRequest = z.infer<typeof quoteRequest>;
export type CheckoutRequest = z.infer<typeof checkoutRequest>;

export interface ReviewedItem {
  lineId: string;
  variantId: string;
  productName: string;
  label: string;
  sku: string;
  dimension: string;
  displayUnit: string;
  qtyBase: number;
  priceBasisQty: number;
  rateMinor: number;
  lineTotalMinor: number;
  revision: number;
}

export interface Review {
  storeId: string;
  cartId: string;
  cartVersion: number;
  storeName: string;
  currencyCode: string;
  currencyScale: number;
  customerId: string | null;
  customerName: string | null;
  outstandingMinor: number | null;
  settlementKind: QuoteRequest["settlementKind"];
  items: ReviewedItem[];
  totalMinor: number;
  quoteFingerprint: string;
}

export interface InvoiceHeader {
  id: string;
  storeId: string;
  cartId: string;
  invoiceNumber: string;
  customerId: string | null;
  customerName: string | null;
  storeName: string;
  issuedAt: number;
  settlementKind: QuoteRequest["settlementKind"];
  currencyCode: string;
  currencyScale: number;
  totalMinor: number;
}

export interface Invoice extends InvoiceHeader {
  items: (Omit<ReviewedItem, "lineId" | "revision"> & { id: string; lineNo: number })[];
  payments: {
    id: string;
    method: "CASH" | "DIGITAL";
    amountMinor: number;
    status: "CONFIRMED";
    confirmedAt: number;
  }[];
  creditEntry: { id: string; kind: "CREDIT_SALE"; amountMinor: number } | null;
}

interface CustomerReview {
  name: string;
  outstandingMinor: number;
}

export interface CheckoutRepository {
  read<T>(work: () => T): T;
  write<T>(work: () => T): T;
  cart(store: string, cart: string): CartSnapshot;
  storeName(store: string): string;
  customer(store: string, customer: string): CustomerReview | undefined;
  receipt(store: string, key: string): { hash: string; invoiceId: string } | undefined;
  saveInvoice(review: Review, now: number): string;
  sellItem(
    review: Review,
    invoiceId: string,
    item: ReviewedItem,
    lineNo: number,
    now: number,
  ): void;
  recordSettlement(review: Review, invoiceId: string, now: number): void;
  closeCart(review: Review, now: number): void;
  saveReceipt(store: string, key: string, hash: string, invoiceId: string, now: number): void;
  invoice(store: string, invoice: string): Invoice;
  invoices(store: string): InvoiceHeader[];
}

export function checkoutApplication(repo: CheckoutRepository) {
  function reviewCart(storeId: string, cartId: string, input: QuoteRequest): Review {
    const draft = repo.cart(storeId, cartId);
    if (draft.version !== input.expectedVersion)
      throw new CommerceError(409, "STALE_VERSION", "Cart changed. Review the current cart.");
    const cart = requireBillableCart(draft);
    const customerId = input.customerId === undefined ? cart.customer_id : input.customerId;
    const customer = customerId ? repo.customer(storeId, customerId) : undefined;
    if (customerId && !customer)
      throw new CommerceError(
        422,
        "INVALID_CUSTOMER",
        "Select an active customer from this store.",
      );
    if (input.settlementKind === "CREDIT") {
      if (!customer || !cart.totalMinor)
        throw new CommerceError(
          422,
          "INVALID_CREDIT",
          "Credit requires an identified customer and a positive total.",
        );
      sumMoney([customer.outstandingMinor, cart.totalMinor]);
    }
    const items = cart.items.map((item) => ({
      lineId: item.id,
      variantId: item.variant_id,
      qtyBase: item.qty_base,
      productName: item.productName,
      label: item.label,
      sku: item.sku,
      dimension: item.dimension,
      displayUnit: item.displayUnit,
      priceBasisQty: item.priceBasisQty,
      rateMinor: item.rateMinor,
      lineTotalMinor: item.lineTotalMinor,
      revision: item.revision,
    }));
    const visible = {
      storeId,
      cartId,
      cartVersion: cart.version,
      storeName: repo.storeName(storeId),
      currencyCode: cart.currencyCode,
      currencyScale: cart.currencyScale,
      customerId,
      customerName: customer?.name ?? null,
      outstandingMinor: customer?.outstandingMinor ?? null,
      settlementKind: input.settlementKind,
      items,
      totalMinor: cart.totalMinor,
    };
    return { ...visible, quoteFingerprint: fingerprint(visible) };
  }

  return {
    quote: (store: string, cart: string, input: QuoteRequest) =>
      repo.read(() => reviewCart(store, cart, input)),
    invoice: (store: string, id: string) => repo.read(() => repo.invoice(store, id)),
    invoices: (store: string) =>
      repo.read(() => {
        repo.storeName(store);
        return repo.invoices(store);
      }),
    checkout: (store: string, cart: string, input: CheckoutRequest) =>
      repo.write(() => {
        const hash = fingerprint({
          store,
          cart,
          expectedVersion: input.expectedVersion,
          quoteFingerprint: input.quoteFingerprint,
          settlementKind: input.settlementKind,
          customerId: input.customerId,
          confirmed: input.confirmed,
          fundsReceived: input.fundsReceived ?? false,
        });
        const receipt = repo.receipt(store, input.requestKey);
        if (receipt) {
          if (receipt.hash !== hash)
            throw new CommerceError(
              409,
              "KEY_CONFLICT",
              "This checkout key belongs to a different request.",
            );
          return repo.invoice(store, receipt.invoiceId);
        }
        if (input.confirmed !== true)
          throw new CommerceError(
            422,
            "CONFIRMATION_REQUIRED",
            "Confirm the reviewed sale before checkout.",
          );
        if (input.settlementKind !== "CREDIT" && input.fundsReceived !== true)
          throw new CommerceError(
            422,
            "FUNDS_NOT_CONFIRMED",
            "Acknowledge receipt of funds before checkout.",
          );
        if (input.settlementKind === "CREDIT" && input.fundsReceived === true)
          throw new CommerceError(422, "INVALID_CREDIT", "Credit records outstanding funds.");

        const review = reviewCart(store, cart, input);
        if (input.quoteFingerprint !== review.quoteFingerprint)
          throw new CommerceError(
            409,
            "STALE_QUOTE",
            "Checkout details changed. Review a fresh quote.",
          );
        const now = Date.now();
        const invoiceId = repo.saveInvoice(review, now);
        review.items.forEach((item, index) =>
          repo.sellItem(review, invoiceId, item, index + 1, now),
        );
        repo.recordSettlement(review, invoiceId, now);
        repo.closeCart(review, now);
        repo.saveReceipt(store, input.requestKey, hash, invoiceId, now);
        return repo.invoice(store, invoiceId);
      }),
  };
}
