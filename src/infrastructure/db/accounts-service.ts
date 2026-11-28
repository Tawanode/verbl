import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { and, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import {
  adjust,
  repay,
  type AccountRepository,
  type Adjustment,
  type Repayment,
} from "../../application/accounts";
import { businessDay } from "../../domain/business-day";
import { checkedMoney, CommerceError, MAX_QTY } from "../../domain/commerce";
import {
  customers,
  inventory_movements,
  ledger_entries,
  operation_receipts,
  payments,
  stores,
} from "./schema";

type DB = Database.Database;
type Amount = { amount: bigint };
function ledgerBalance(db: DB, store: string, customer?: string) {
  const predicate = customer === undefined ? "" : " AND customer_id = ?";
  const params = customer === undefined ? [store] : [store, customer];
  const entries = db
    .prepare<string[], Amount>(
      `SELECT CASE kind WHEN 'CREDIT_SALE' THEN amount_minor
    ELSE -amount_minor END AS amount FROM ledger_entries WHERE store_id = ?` + predicate,
    )
    .safeIntegers()
    .iterate(...params);
  let balance = 0n;
  for (const row of entries) balance += row.amount;
  return checkedMoney(balance);
}

export function customerBalance(db: DB, store: string, customer: string) {
  return ledgerBalance(db, store, customer);
}

export function accountsService(db: DB) {
  const orm = drizzle(db);
  const scopedCustomer = (store: string, customer: string) =>
    orm
      .select()
      .from(customers)
      .where(and(eq(customers.store_id, store), eq(customers.id, customer)))
      .get();
  const repo: AccountRepository = {
    write: (work) => db.transaction(work).immediate(),
    receipt: (store, operation, key) =>
      orm
        .select()
        .from(operation_receipts)
        .where(
          and(
            eq(operation_receipts.store_id, store),
            eq(operation_receipts.operation, operation),
            eq(operation_receipts.request_key, key),
          ),
        )
        .get(),
    saveReceipt: (store, operation, key, hash, result) => {
      orm
        .insert(operation_receipts)
        .values({
          id: randomUUID(),
          store_id: store,
          operation,
          request_key: key,
          request_hash: hash,
          result_id: result,
          created_at: Date.now(),
        })
        .run();
    },
    activeCustomer: (store, customer) => scopedCustomer(store, customer)?.active === 1,
    balance: (store, customer) => customerBalance(db, store, customer),
    recordPayment: (store, customer, input) => {
      const id = randomUUID(),
        now = Date.now();
      orm
        .insert(payments)
        .values({
          id,
          store_id: store,
          customer_id: customer,
          purpose: "REPAYMENT",
          method: input.method,
          amount_minor: input.amountMinor,
          status: "CONFIRMED",
          confirmed_at: now,
          created_at: now,
        })
        .run();
      orm
        .insert(ledger_entries)
        .values({
          id: randomUUID(),
          store_id: store,
          customer_id: customer,
          payment_id: id,
          kind: "REPAYMENT",
          amount_minor: input.amountMinor,
          created_at: now,
        })
        .run();
      return id;
    },
    adjustStock: (store, variant, input) => {
      const now = Date.now();
      const active = db
        .prepare(
          `SELECT 1 FROM product_variants v JOIN products p
        ON p.store_id=v.store_id AND p.id=v.product_id WHERE v.store_id=? AND v.id=? AND v.active=1 AND p.active=1`,
        )
        .get(store, variant);
      if (!active)
        throw new CommerceError(
          404,
          "VARIANT_NOT_FOUND",
          "Active variant not found in this store.",
        );
      const result = db
        .prepare<[number, number, string, string, number, number], { stock_qty: number }>(
          `UPDATE product_variants
        SET stock_qty=stock_qty+?, updated_at=? WHERE store_id=? AND id=?
        AND stock_qty+? BETWEEN 0 AND ? RETURNING stock_qty`,
        )
        .get(input.deltaQty, now, store, variant, input.deltaQty, MAX_QTY);
      if (!result)
        throw new CommerceError(
          409,
          "STOCK_OUT_OF_RANGE",
          "Adjustment would take stock outside the allowed range.",
        );
      const id = randomUUID();
      orm
        .insert(inventory_movements)
        .values({
          id,
          store_id: store,
          variant_id: variant,
          kind: "ADJUSTMENT",
          delta_qty: input.deltaQty,
          balance_after: result.stock_qty,
          reason: input.reason,
          created_at: now,
        })
        .run();
      return id;
    },
  };
  return {
    repay(store: string, customer: string, body: Repayment) {
      const id = repay(repo, store, customer, body);
      const payment = orm
        .select()
        .from(payments)
        .where(and(eq(payments.store_id, store), eq(payments.id, id)))
        .get();
      if (!payment) throw new Error("Missing recorded payment");
      return payment;
    },
    adjust(store: string, variant: string, body: Adjustment) {
      const id = adjust(repo, store, variant, body);
      const movement = orm
        .select()
        .from(inventory_movements)
        .where(and(eq(inventory_movements.store_id, store), eq(inventory_movements.id, id)))
        .get();
      if (!movement) throw new Error("Missing recorded movement");
      return movement;
    },
    customers(store: string) {
      return orm
        .select()
        .from(customers)
        .where(and(eq(customers.store_id, store), eq(customers.active, 1)))
        .orderBy(asc(customers.name), asc(customers.id))
        .all();
    },
    ledger(store: string, id: string) {
      return db.transaction(() => {
        const customer = scopedCustomer(store, id);
        if (!customer)
          throw new CommerceError(404, "CUSTOMER_NOT_FOUND", "Customer not found in this store.");
        const entries = orm
          .select()
          .from(ledger_entries)
          .where(and(eq(ledger_entries.store_id, store), eq(ledger_entries.customer_id, id)))
          .orderBy(asc(ledger_entries.created_at), asc(ledger_entries.id))
          .all();
        return { customer, entries, outstandingMinor: customerBalance(db, store, id) };
      })();
    },
    summary(store: string, date?: string) {
      return db.transaction(() => {
        const profile = orm.select().from(stores).where(eq(stores.id, store)).get();
        if (!profile) throw new CommerceError(404, "STORE_NOT_FOUND", "Store not found.");
        const day = businessDay(profile.timezone, date);
        const args: [string, number, number] = [store, day.start, day.end];
        const sales = db
          .prepare<typeof args, Amount & { settlement_kind: string }>(
            "SELECT total_minor AS amount, settlement_kind FROM invoices WHERE store_id=? AND issued_at>=? AND issued_at<?",
          )
          .safeIntegers()
          .iterate(...args);
        let gross = 0n,
          credit = 0n,
          invoiceCount = 0;
        for (const sale of sales) {
          gross += sale.amount;
          if (sale.settlement_kind === "CREDIT") credit += sale.amount;
          invoiceCount++;
        }
        const receipts = db
          .prepare<typeof args, Amount & { method: string; purpose: string }>(
            `SELECT amount_minor AS amount, method, purpose FROM payments
            WHERE store_id=? AND status='CONFIRMED' AND confirmed_at>=? AND confirmed_at<?`,
          )
          .safeIntegers()
          .iterate(...args);
        let cash = 0n,
          digital = 0n,
          repayments = 0n;
        for (const payment of receipts) {
          if (payment.method === "CASH") cash += payment.amount;
          else digital += payment.amount;
          if (payment.purpose === "REPAYMENT") repayments += payment.amount;
        }
        return {
          storeId: store,
          currencyCode: profile.currency_code,
          currencyScale: profile.currency_scale,
          businessDay: day,
          invoiceCount,
          grossSalesMinor: checkedMoney(gross),
          creditSalesMinor: checkedMoney(credit),
          cashReceivedMinor: checkedMoney(cash),
          digitalReceivedMinor: checkedMoney(digital),
          repaymentsMinor: checkedMoney(repayments),
          outstandingMinor: ledgerBalance(db, store),
        };
      })();
    },
  };
}
