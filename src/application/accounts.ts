import { z } from "zod";
import { CommerceError, MAX_MONEY, MAX_QTY } from "../domain/commerce";
import { fingerprint, idSchema } from "../shared/contracts";

export const repaymentRequest = z.strictObject({
  requestKey: idSchema,
  amountMinor: z.number().int().min(1).max(MAX_MONEY),
  method: z.enum(["CASH", "DIGITAL"]),
  confirmed: z.literal(true),
});
export const adjustmentRequest = z.strictObject({
  requestKey: idSchema,
  deltaQty: z
    .number()
    .int()
    .min(-MAX_QTY)
    .max(MAX_QTY)
    .refine((n) => n !== 0),
  reason: z.string().trim().min(1).max(200),
  confirmed: z.literal(true),
});
export type Repayment = z.infer<typeof repaymentRequest>;
export type Adjustment = z.infer<typeof adjustmentRequest>;
export type Operation = "REPAYMENT" | "STOCK_ADJUSTMENT";
export interface AccountRepository {
  write<T>(work: () => T): T;
  receipt(
    store: string,
    operation: Operation,
    key: string,
  ): { request_hash: string; result_id: string } | undefined;
  saveReceipt(store: string, operation: Operation, key: string, hash: string, result: string): void;
  activeCustomer(store: string, customer: string): boolean;
  balance(store: string, customer: string): number;
  recordPayment(store: string, customer: string, input: Repayment): string;
  adjustStock(store: string, variant: string, input: Adjustment): string;
}

function recordOnce(
  repo: AccountRepository,
  operation: Operation,
  store: string,
  target: string,
  input: Repayment | Adjustment,
  record: () => string,
) {
  const hash = fingerprint({ store, target, input });
  return repo.write(() => {
    const receipt = repo.receipt(store, operation, input.requestKey);
    if (receipt) {
      if (receipt.request_hash !== hash)
        throw new CommerceError(
          409,
          "KEY_CONFLICT",
          "Use a new request key for a different operation.",
        );
      return receipt.result_id;
    }
    const id = record();
    repo.saveReceipt(store, operation, input.requestKey, hash, id);
    return id;
  });
}

export function repay(repo: AccountRepository, store: string, customer: string, input: Repayment) {
  const body = repaymentRequest.parse(input);
  return recordOnce(repo, "REPAYMENT", store, customer, body, () => {
    if (!repo.activeCustomer(store, customer))
      throw new CommerceError(
        404,
        "CUSTOMER_NOT_FOUND",
        "Active customer not found in this store.",
      );
    if (body.amountMinor > repo.balance(store, customer))
      throw new CommerceError(
        409,
        "EXCESS_REPAYMENT",
        "Repayment exceeds the current account balance.",
      );
    return repo.recordPayment(store, customer, body);
  });
}

export function adjust(repo: AccountRepository, store: string, variant: string, input: Adjustment) {
  const body = adjustmentRequest.parse(input);
  return recordOnce(repo, "STOCK_ADJUSTMENT", store, variant, body, () =>
    repo.adjustStock(store, variant, body),
  );
}
