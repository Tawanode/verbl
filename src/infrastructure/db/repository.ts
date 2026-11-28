import type Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { FoundationRepository } from "../../application/repositories";
import {
  stores,
  products,
  product_variants as variants,
  product_aliases as aliases,
  carts,
  cart_items,
  pending_clarifications,
} from "./schema";

export function withRepositories<T>(
  connection: Database.Database,
  work: (repo: FoundationRepository) => T,
): T {
  return connection.transaction(() => work(repository(connection)))();
}

export function repository(
  connection: Database.Database,
): FoundationRepository {
  const db = drizzle(connection);
  return {
    stores: () => db.select().from(stores).orderBy(stores.id).all(),
    hasStore: (store) =>
      !!db
        .select({ id: stores.id })
        .from(stores)
        .where(eq(stores.id, store))
        .get(),
    carts: (store) =>
      db
        .select()
        .from(carts)
        .where(eq(carts.store_id, store))
        .orderBy(carts.id)
        .all(),
    catalogue: (store) =>
      connection.transaction(() => {
        const names = db
          .select()
          .from(aliases)
          .where(eq(aliases.store_id, store))
          .orderBy(aliases.normalized_alias)
          .all();
        return db
          .select()
          .from(variants)
          .innerJoin(
            products,
            and(
              eq(products.store_id, variants.store_id),
              eq(products.id, variants.product_id),
            ),
          )
          .where(
            and(
              eq(variants.store_id, store),
              eq(products.active, 1),
              eq(variants.active, 1),
            ),
          )
          .orderBy(variants.sku)
          .all()
          .map(({ products: p, product_variants: v }) => ({
            productId: p.id,
            name: p.name,
            variantId: v.id,
            sku: v.sku,
            label: v.label,
            barcode: v.barcode,
            dimension: v.dimension,
            displayUnit: v.display_unit,
            priceBasisQty: v.price_basis_qty,
            rateMinor: v.rate_minor,
            stockQty: v.stock_qty,
            lowStockQty: v.low_stock_qty,
            revision: v.revision,
            attributes: z
              .record(z.string(), z.json())
              .parse(JSON.parse(v.attributes_json)),
            aliases: names
              .filter((a) => a.variant_id === v.id)
              .map(({ alias, locale }) => ({ alias, locale })),
          }));
      })(),
    draft: (store, id) =>
      connection.transaction(() => {
        const cart = db
          .select()
          .from(carts)
          .where(and(eq(carts.store_id, store), eq(carts.id, id)))
          .get();
        if (!cart) return undefined;
        const items = db
          .select()
          .from(cart_items)
          .where(
            and(eq(cart_items.store_id, store), eq(cart_items.cart_id, id)),
          )
          .orderBy(cart_items.id)
          .all();
        const pending = db
          .select()
          .from(pending_clarifications)
          .where(
            and(
              eq(pending_clarifications.store_id, store),
              eq(pending_clarifications.cart_id, id),
              eq(pending_clarifications.status, "OPEN"),
            ),
          )
          .orderBy(
            pending_clarifications.created_at,
            pending_clarifications.clause_index,
          )
          .all()
          .map((row) => ({
            id: row.id,
            kind: row.kind,
            proposal: z.json().parse(JSON.parse(row.proposal_json)),
            candidateIds: z
              .array(z.string())
              .parse(JSON.parse(row.candidate_ids_json)),
          }));
        return { ...cart, items, pending };
      })(),
  };
}
