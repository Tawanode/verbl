import { z } from "zod";
import { MAX_MONEY, MAX_QTY } from "../domain/commerce";
import { idSchema } from "../shared/contracts";

const name = z.string().trim().min(1).max(128);
export const createCustomerRequest = z.strictObject({
  name,
  phone: z.string().trim().min(1).max(32).optional(),
});
const quantity = z.number().int().min(0).max(MAX_QTY);
const variantFields = {
  sku: z.string().trim().min(1).max(64),
  label: name,
  barcode: z.string().trim().min(1).max(128).nullable(),
  attributes: z
    .record(
      z.string().min(1).max(64),
      z.union([z.string().max(128), z.number().int(), z.boolean()]),
    )
    .refine((value) => Object.keys(value).length <= 32),
  dimension: z.enum(["COUNT", "MASS", "VOLUME", "LENGTH"]),
  displayUnit: z.enum(["piece", "packet", "box", "g", "kg", "mL", "L", "cm", "m"]),
  priceBasisQty: quantity.positive(),
  rateMinor: z.number().int().min(0).max(MAX_MONEY),
};
const category = z.string().trim().min(1).max(64).nullable();
const aliases = z.array(z.string().trim().min(1).max(128)).max(24);
export const createProductRequest = z
  .strictObject({
    productName: name.optional(),
    productId: idSchema.optional(),
    category: category.default(null),
    ...variantFields,
    barcode: variantFields.barcode.default(null),
    attributes: variantFields.attributes.default({}),
    openingQty: quantity.default(0),
    lowStockQty: quantity.default(0),
    aliases: aliases.optional(),
  })
  .refine(
    (value) => Boolean(value.productName) !== Boolean(value.productId),
    "Choose an existing family or name a new family.",
  );

export const editVariantRequest = z
  .strictObject({
    ...variantFields,
    productName: name,
    category,
    lowStockQty: quantity,
    aliases,
  })
  .partial()
  .extend({
    expectedRevision: z.number().int().positive(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 1, "Supply a variant change.");
export type NewProduct = z.infer<typeof createProductRequest>;
export type VariantEdit = z.infer<typeof editVariantRequest>;
export type NewCustomer = z.infer<typeof createCustomerRequest>;
