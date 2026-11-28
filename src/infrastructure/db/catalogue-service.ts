import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import type { NewCustomer, NewProduct, VariantEdit } from "../../application/catalogue";
import { CommerceError, validateBasis } from "../../domain/commerce";
import { customers, inventory_movements, products, product_variants as variants } from "./schema";

export function catalogueService(db: Database.Database) {
  const orm = drizzle(db);
  function write<T>(work: () => T) {
    try {
      return db.transaction(work).immediate();
    } catch (error) {
      if (error instanceof Error && "code" in error) {
        if (error.code === "SQLITE_CONSTRAINT_UNIQUE")
          throw new CommerceError(
            409,
            "DUPLICATE_VARIANT",
            "This store already uses the SKU or barcode.",
          );
        if (error.code === "SQLITE_CONSTRAINT_TRIGGER" && error.message.includes("dimension"))
          throw new CommerceError(
            409,
            "DIMENSION_LOCKED",
            "Create a new variant for a different measurement dimension.",
          );
      }
      throw error;
    }
  }
  return {
    createCustomer(store: string, input: NewCustomer) {
      const now = Date.now();
      return orm
        .insert(customers)
        .values({
          id: randomUUID(),
          store_id: store,
          name: input.name,
          phone: input.phone ?? null,
          active: 1,
          created_at: now,
          updated_at: now,
        })
        .returning()
        .get();
    },
    create(store: string, input: NewProduct) {
      return write(() => {
        validateBasis(input.dimension, input.displayUnit, input.priceBasisQty);
        const now = Date.now(),
          productId = input.productId ?? randomUUID();
        if (input.productName) {
          orm
            .insert(products)
            .values({
              id: productId,
              store_id: store,
              name: input.productName,
              normalized_name: input.productName.normalize("NFKC").toLowerCase(),
              active: 1,
              created_at: now,
              updated_at: now,
            })
            .run();
        } else {
          const product = orm
            .select({ id: products.id })
            .from(products)
            .where(
              and(eq(products.store_id, store), eq(products.id, productId), eq(products.active, 1)),
            )
            .get();
          if (!product)
            throw new CommerceError(
              404,
              "PRODUCT_NOT_FOUND",
              "Active product family not found in this store.",
            );
        }
        const variantId = randomUUID();
        orm
          .insert(variants)
          .values({
            id: variantId,
            store_id: store,
            product_id: productId,
            sku: input.sku,
            label: input.label,
            barcode: input.barcode,
            attributes_json: JSON.stringify(input.attributes),
            dimension: input.dimension,
            display_unit: input.displayUnit,
            price_basis_qty: input.priceBasisQty,
            rate_minor: input.rateMinor,
            stock_qty: input.openingQty,
            low_stock_qty: input.lowStockQty,
            revision: 1,
            active: 1,
            created_at: now,
            updated_at: now,
          })
          .run();
        if (input.openingQty > 0) {
          orm
            .insert(inventory_movements)
            .values({
              id: randomUUID(),
              store_id: store,
              variant_id: variantId,
              kind: "OPENING",
              delta_qty: input.openingQty,
              balance_after: input.openingQty,
              created_at: now,
            })
            .run();
        }
        return { productId, variantId, revision: 1, stockQty: input.openingQty };
      });
    },
    edit(store: string, id: string, input: VariantEdit) {
      return write(() => {
        const scoped = and(eq(variants.store_id, store), eq(variants.id, id));
        const row = orm.select().from(variants).where(scoped).get();
        if (!row)
          throw new CommerceError(404, "VARIANT_NOT_FOUND", "Variant not found in this store.");
        if (row.revision !== input.expectedRevision)
          throw new CommerceError(
            409,
            "STALE_VARIANT",
            "Reload the current catalogue before editing.",
          );
        validateBasis(
          input.dimension ?? row.dimension,
          input.displayUnit ?? row.display_unit,
          input.priceBasisQty ?? row.price_basis_qty,
        );
        const revision = row.revision + 1;
        orm
          .update(variants)
          .set({
            sku: input.sku,
            label: input.label,
            barcode: input.barcode,
            attributes_json:
              input.attributes === undefined ? undefined : JSON.stringify(input.attributes),
            dimension: input.dimension,
            display_unit: input.displayUnit,
            price_basis_qty: input.priceBasisQty,
            rate_minor: input.rateMinor,
            active: input.active === undefined ? undefined : Number(input.active),
            revision,
            updated_at: Date.now(),
          })
          .where(scoped)
          .run();
        return { productId: row.product_id, variantId: id, revision, stockQty: row.stock_qty };
      });
    },
  };
}
