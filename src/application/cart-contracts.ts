import { z } from "zod";
import { MAX_QTY, quantitySchema } from "../domain/commerce";
import { idSchema, versionSchema } from "../shared/contracts";

const clause = { clauseIndex: z.int().min(0).max(11).optional() };
const lineEdit = {
  ...clause,
  lineId: idSchema,
  quantity: quantitySchema,
  oldQuantity: quantitySchema.optional(),
};
const editIntent = z.enum([
  "ADD_ITEM",
  "SET_QUANTITY",
  "INCREMENT_QUANTITY",
  "DECREMENT_QUANTITY",
  "REMOVE_ITEM",
]);
const reason = z.enum([
  "AMBIGUOUS_SKU",
  "UNKNOWN_PRODUCT",
  "AMBIGUOUS_TARGET",
  "INVALID_UNIT",
  "OTHER",
]);
const repairOptionSchema = z.strictObject({
  label: z.string().trim().min(1).max(64),
  quantity: quantitySchema,
});
const proposalSchema = z.strictObject({
  intent: editIntent,
  phrase: z.string().trim().min(1).max(128),
  quantity: quantitySchema.optional(),
  oldQuantity: quantitySchema.optional(),
  selector: z.strictObject({
    pricePoint: z.string().max(48).optional(),
    attributes: z.record(z.string().max(64), z.string().max(128)).optional(),
    sku: idSchema.optional(),
  }).optional(),
  reasonCode: z.string().regex(/^[A-Z_]{1,48}$/).optional(),
  missingSlot: z.enum(["PRODUCT", "QUANTITY", "UNIT", "VARIANT", "TARGET", "NUMBER_CONFIRM"]).optional(),
  unitHint: z.string().max(24).optional(),
  targetLineId: idSchema.optional(),
  repairOptions: z.array(repairOptionSchema).max(4).optional(),
  scaleMultiplier: z.strictObject({
    numerator: z.int().positive().max(100),
    denominator: z.int().positive().max(100),
  }).optional(),
  percentageDelta: z.strictObject({
    numerator: z.int().positive().max(1000),
    denominator: z.int().positive().max(1000),
  }).optional(),
});
export const storedProposal = proposalSchema.extend({
  candidates: z.array(z.strictObject({ id: idSchema, revision: versionSchema })).optional(),
});
export type PendingProposal = z.infer<typeof storedProposal>;

export const cartActionSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("ADD_ITEM"),
    ...clause,
    variantId: idSchema,
    quantity: quantitySchema,
  }),
  z.strictObject({ kind: z.literal("SET_QUANTITY"), ...lineEdit }),
  z.strictObject({ kind: z.literal("INCREMENT_QUANTITY"), ...lineEdit }),
  z.strictObject({ kind: z.literal("DECREMENT_QUANTITY"), ...lineEdit }),
  z.strictObject({ kind: z.literal("REMOVE_ITEM"), ...clause, lineId: idSchema }),
  z.strictObject({
    kind: z.literal("PENDING_CLARIFICATION"),
    ...clause,
    reason,
    proposal: proposalSchema,
    candidateIds: z.array(idSchema).max(40),
  }),
  z.strictObject({
    kind: z.literal("RESOLVE_VARIANT"),
    ...clause,
    clarificationId: idSchema,
    variantId: idSchema,
    quantity: quantitySchema.optional(),
  }),
  z.strictObject({ kind: z.literal("DISCARD_PENDING"), ...clause, clarificationId: idSchema }),
  z.strictObject({ kind: z.literal("UNDO"), ...clause }),
  z.strictObject({ kind: z.literal("CANCEL_CART"), ...clause }),
]);
export type CartAction = z.infer<typeof cartActionSchema>;
export const actionRequest = z
  .strictObject({
    commandId: idSchema,
    expectedVersion: versionSchema,
    source: z.enum(["voice", "text", "touch"]).default("touch"),
    actions: z.array(cartActionSchema).min(1).max(12),
  })
  .superRefine(({ actions }, ctx) => {
    if (actions.length > 1 && actions.some((a) => a.kind === "UNDO" || a.kind === "CANCEL_CART")) {
      ctx.addIssue({ code: "custom", message: "Undo and cancellation require their own command." });
    }
    let last = -1;
    for (const [index, entry] of actions.entries()) {
      const current = entry.clauseIndex ?? index;
      if (current <= last)
        ctx.addIssue({ code: "custom", message: "Clauses must be in ascending order." });
      last = current;
    }
  });
export type CartCommand = z.infer<typeof actionRequest>;

export const outcomeSchema = z.strictObject({
  clauseIndex: z.int().nonnegative(),
  intent: z.string(),
  status: z.enum(["applied", "ambiguous", "rejected"]),
  reasonCode: z.string().optional(),
  affectedVariantIds: z.array(idSchema),
  clarificationId: idSchema.optional(),
});
export type Outcome = z.infer<typeof outcomeSchema>;

// Audit only reversible state. Pending records keep their own proposals and origin.
export const historyState = z.strictObject({
  lines: z.array(
    z.strictObject({
      id: idSchema,
      variant_id: idSchema,
      qty_base: z.int().positive().max(MAX_QTY),
    }),
  ),
  openPendingIds: z.array(idSchema),
});
export type HistoryState = z.infer<typeof historyState>;
