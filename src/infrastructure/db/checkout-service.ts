import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import {
  checkoutApplication,
  type CheckoutRepository,
  type Invoice,
  type InvoiceHeader,
} from "../../application/checkout";
import { CommerceError } from "../../domain/commerce";
import { cartService } from "./cart-service";
import { customerBalance } from "./accounts-service";

const headerColumns = `
  SELECT id, store_id AS storeId, cart_id AS cartId, invoice_number AS invoiceNumber,
         customer_id AS customerId, customer_name_snapshot AS customerName,
         store_name_snapshot AS storeName, issued_at AS issuedAt, settlement_kind AS settlementKind,
         currency_code AS currencyCode, currency_scale AS currencyScale, total_minor AS totalMinor
  FROM invoices`;

function readInvoice(db: Database.Database, store: string, id: string): Invoice {
  const header = db
    .prepare<[string, string], InvoiceHeader>(headerColumns + " WHERE store_id=? AND id=?")
    .get(store, id);
  if (!header) throw new CommerceError(404, "NOT_FOUND", "Invoice not found.");
  const items = db
    .prepare<[string, string], Invoice["items"][number]>(
      `
    SELECT id, variant_id AS variantId, line_no AS lineNo, product_name_snapshot AS productName,
           variant_label_snapshot AS label, sku_snapshot AS sku, dimension_snapshot AS dimension,
           display_unit_snapshot AS displayUnit, qty_base AS qtyBase, price_basis_qty AS priceBasisQty,
           rate_minor AS rateMinor, line_total_minor AS lineTotalMinor
    FROM invoice_items WHERE store_id=? AND invoice_id=? ORDER BY line_no`,
    )
    .all(store, id);
  const payments = db
    .prepare<[string, string], Invoice["payments"][number]>(
      `
    SELECT id, method, amount_minor AS amountMinor, status, confirmed_at AS confirmedAt
    FROM payments WHERE store_id=? AND invoice_id=? ORDER BY id`,
    )
    .all(store, id);
  const creditEntry =
    db
      .prepare<[string, string], NonNullable<Invoice["creditEntry"]>>(
        `
    SELECT id, kind, amount_minor AS amountMinor FROM ledger_entries
    WHERE store_id=? AND invoice_id=? AND kind='CREDIT_SALE'`,
      )
      .get(store, id) ?? null;
  return { ...header, items, payments, creditEntry };
}

export function checkoutService(db: Database.Database) {
  const repo: CheckoutRepository = {
    read: (work) => db.transaction(work)(),
    write: (work) => db.transaction(work).immediate(),
    cart: (store, cart) => cartService(db).snapshot(store, cart),
    storeName(store) {
      const row = db
        .prepare<[string], { name: string }>("SELECT name FROM stores WHERE id=?")
        .get(store);
      if (!row) throw new CommerceError(404, "NOT_FOUND", "Store not found.");
      return row.name;
    },
    customer(store, id) {
      const customer = db
        .prepare<[string, string], { name: string }>(
          "SELECT name FROM customers WHERE store_id=? AND id=? AND active=1",
        )
        .get(store, id);
      if (customer) return { ...customer, outstandingMinor: customerBalance(db, store, id) };
    },
    receipt(store, key) {
      return db
        .prepare<[string, string], { hash: string; invoiceId: string }>(
          `
        SELECT request_hash AS hash, result_id AS invoiceId FROM operation_receipts
        WHERE store_id=? AND operation='CHECKOUT' AND request_key=?`,
        )
        .get(store, key);
    },
    saveInvoice(review, now) {
      const counter = db
        .prepare<[string], { number: number }>(
          `
        UPDATE invoice_sequences SET next_number=next_number+1
        WHERE store_id=? AND next_number<9007199254740991 RETURNING next_number-1 AS number`,
        )
        .get(review.storeId);
      if (!counter)
        throw new CommerceError(409, "SEQUENCE_UNAVAILABLE", "Invoice number unavailable.");
      const id = randomUUID();
      db.prepare(
        `INSERT INTO invoices
        (id,store_id,cart_id,customer_id,invoice_number,currency_code,currency_scale,
         store_name_snapshot,customer_name_snapshot,total_minor,settlement_kind,issued_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        id,
        review.storeId,
        review.cartId,
        review.customerId,
        "VBL-" + String(counter.number).padStart(6, "0"),
        review.currencyCode,
        review.currencyScale,
        review.storeName,
        review.customerName,
        review.totalMinor,
        review.settlementKind,
        now,
      );
      return id;
    },
    sellItem(review, invoiceId, item, lineNo, now) {
      const itemId = randomUUID();
      db.prepare(
        `INSERT INTO invoice_items
        (id,store_id,invoice_id,variant_id,line_no,product_name_snapshot,variant_label_snapshot,sku_snapshot,
         dimension_snapshot,display_unit_snapshot,qty_base,price_basis_qty,rate_minor,line_total_minor)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        itemId,
        review.storeId,
        invoiceId,
        item.variantId,
        lineNo,
        item.productName,
        item.label,
        item.sku,
        item.dimension,
        item.displayUnit,
        item.qtyBase,
        item.priceBasisQty,
        item.rateMinor,
        item.lineTotalMinor,
      );
      const balance = db
        .prepare<[number, number, string, string, number], { stock: number }>(
          `
        UPDATE product_variants SET stock_qty=stock_qty-?, updated_at=?
        WHERE store_id=? AND id=? AND stock_qty>=? RETURNING stock_qty AS stock
      `,
        )
        .get(item.qtyBase, now, review.storeId, item.variantId, item.qtyBase);
      if (!balance)
        throw new CommerceError(409, "INSUFFICIENT_STOCK", "Stock changed. Review the cart.");
      db.prepare(
        `INSERT INTO inventory_movements
        (id,store_id,variant_id,invoice_item_id,kind,delta_qty,balance_after,created_at)
        VALUES (?,?,?,?,'SALE',?,?,?)`,
      ).run(
        randomUUID(),
        review.storeId,
        item.variantId,
        itemId,
        -item.qtyBase,
        balance.stock,
        now,
      );
    },
    recordSettlement(review, invoiceId, now) {
      if (review.settlementKind === "CREDIT") {
        db.prepare(
          `INSERT INTO ledger_entries
          (id,store_id,customer_id,invoice_id,kind,amount_minor,created_at)
          VALUES (?,?,?,?,'CREDIT_SALE',?,?)`,
        ).run(randomUUID(), review.storeId, review.customerId, invoiceId, review.totalMinor, now);
      } else if (review.totalMinor > 0) {
        db.prepare(
          `INSERT INTO payments
          (id,store_id,customer_id,invoice_id,purpose,method,amount_minor,status,confirmed_at,created_at)
          VALUES (?,?,?,?,'SALE',?,?,'CONFIRMED',?,?)`,
        ).run(
          randomUUID(),
          review.storeId,
          review.customerId,
          invoiceId,
          review.settlementKind,
          review.totalMinor,
          now,
          now,
        );
      }
    },
    closeCart(review, now) {
      const result = db
        .prepare(
          `UPDATE carts SET status='CHECKED_OUT', customer_id=?, version=version+1,
        updated_at=?, closed_at=? WHERE store_id=? AND id=? AND version=? AND status='OPEN'`,
        )
        .run(review.customerId, now, now, review.storeId, review.cartId, review.cartVersion);
      if (result.changes !== 1)
        throw new CommerceError(409, "CART_CHANGED", "Cart changed during checkout.");
    },
    saveReceipt(store, key, hash, invoiceId, now) {
      db.prepare(
        `INSERT INTO operation_receipts
        (id,store_id,operation,request_key,request_hash,result_id,created_at)
        VALUES (?,?,'CHECKOUT',?,?,?,?)`,
      ).run(randomUUID(), store, key, hash, invoiceId, now);
    },
    invoice: (store, id) => readInvoice(db, store, id),
    invoices: (store) =>
      db
        .prepare<[string], InvoiceHeader>(
          headerColumns + " WHERE store_id=? ORDER BY issued_at DESC,id DESC",
        )
        .all(store),
  };
  return checkoutApplication(repo);
}
