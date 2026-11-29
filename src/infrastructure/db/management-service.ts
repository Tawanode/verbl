import type Database from "better-sqlite3";
import type { InvoiceHeader } from "../../application/checkout";
import {
  assertValidLocale,
  assertValidTimezone,
  type BestSellerItem,
  type CustomerOverviewRow,
  type CustomersOverview,
  type DailySalesPoint,
  type InventoryListItem,
  type InventoryMovementRecord,
  type InventoryOverview,
  type LowStockItem,
  type OverviewPeriod,
  type OverviewSnapshot,
  type RecentRepaymentRow,
  type StoreSettingsSnapshot,
  type TransactionsPage,
  type UpdateStoreSettings,
  type VariantDetailsSnapshot,
} from "../../application/management";
import { businessDay } from "../../domain/business-day";
import { checkedMoney, CommerceError } from "../../domain/commerce";
import { customerBalance } from "./accounts-service";

type DB = Database.Database;

const DEMO_LOW_STOCK_MULTIPLIER = 5;
export const LOW_STOCK_RULE_NOTE =
  "Variants without a merchant threshold (lowStockQty = 0) use a labeled demo rule: ≤ 5× pricing unit.";

function addDaysIso(dateIso: string, deltaDays: number): string {
  const [y, m, d] = dateIso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function stockAlertState(stockQty: number, lowStockQty: number, priceBasisQty: number) {
  if (lowStockQty > 0) {
    const stockStatus = stockQty === 0 ? "OUT" : stockQty <= lowStockQty ? "LOW" : "OK";
    return {
      stockStatus: stockStatus as "OUT" | "LOW" | "OK",
      thresholdUsed: lowStockQty,
      thresholdSource: "configured" as const,
    };
  }
  const threshold = Math.max(1, priceBasisQty * DEMO_LOW_STOCK_MULTIPLIER);
  const stockStatus = stockQty === 0 ? "OUT" : stockQty <= threshold ? "LOW" : "OK";
  return {
    stockStatus: stockStatus as "OUT" | "LOW" | "OK",
    thresholdUsed: threshold,
    thresholdSource: "demo_rule" as const,
  };
}

function storeRecord(db: DB, storeId: string) {
  const row = db
    .prepare<
      [string],
      {
        id: string;
        name: string;
        industry: string;
        currencyCode: string;
        currencyScale: number;
        locale: string;
        timezone: string;
        isDemo: number;
      }
    >(
      `SELECT id, name, industry, currency_code AS currencyCode, currency_scale AS currencyScale,
              locale, timezone, is_demo AS isDemo
       FROM stores WHERE id=?`,
    )
    .get(storeId);
  if (!row) throw new CommerceError(404, "STORE_NOT_FOUND", "Store not found.");
  return row;
}

function storeHasFinancialHistory(db: DB, storeId: string): boolean {
  const row = db
    .prepare<
      [string, string, string],
      { hasHistory: number }
    >(
      `SELECT (
         EXISTS(SELECT 1 FROM invoices WHERE store_id=?)
         OR EXISTS(SELECT 1 FROM payments WHERE store_id=?)
         OR EXISTS(SELECT 1 FROM ledger_entries WHERE store_id=?)
       ) AS hasHistory`,
    )
    .get(storeId, storeId, storeId);
  return Boolean(row?.hasHistory);
}

function listInventoryRows(db: DB, storeId: string): InventoryListItem[] {
  const aliasRows = db
    .prepare<
      [string],
      { variantId: string; alias: string; locale: string; source: string }
    >(
      `SELECT variant_id AS variantId, alias, locale, source
       FROM product_aliases WHERE store_id=? ORDER BY normalized_alias, id`,
    )
    .all(storeId);

  const aliasMap = new Map<string, { alias: string; locale: string; source: string }[]>();
  for (const a of aliasRows) {
    const list = aliasMap.get(a.variantId) ?? [];
    list.push({ alias: a.alias, locale: a.locale, source: a.source });
    aliasMap.set(a.variantId, list);
  }

  const rows = db
    .prepare<
      [string],
      {
        productId: string;
        name: string;
        category: string | null;
        brand: string | null;
        productActive: number;
        variantId: string;
        sku: string;
        label: string;
        barcode: string | null;
        dimension: string;
        displayUnit: string;
        priceBasisQty: number;
        rateMinor: number;
        stockQty: number;
        lowStockQty: number;
        revision: number;
        active: number;
        updatedAt: number;
        hasHistory: number;
      }
    >(
      `SELECT p.id AS productId, p.name, p.category, p.brand, p.active AS productActive,
              v.id AS variantId, v.sku, v.label, v.barcode, v.dimension,
              v.display_unit AS displayUnit, v.price_basis_qty AS priceBasisQty,
              v.rate_minor AS rateMinor, v.stock_qty AS stockQty, v.low_stock_qty AS lowStockQty,
              v.revision, v.active, v.updated_at AS updatedAt,
              (
                EXISTS(SELECT 1 FROM inventory_movements m WHERE m.store_id=v.store_id AND m.variant_id=v.id)
                OR EXISTS(SELECT 1 FROM invoice_items ii WHERE ii.store_id=v.store_id AND ii.variant_id=v.id)
              ) AS hasHistory
       FROM product_variants v
       JOIN products p ON p.store_id=v.store_id AND p.id=v.product_id
       WHERE v.store_id=?
       ORDER BY p.active DESC, v.active DESC, v.sku ASC`,
    )
    .all(storeId);

  return rows.map((r) => {
    const alert = stockAlertState(r.stockQty, r.lowStockQty, r.priceBasisQty);
    return {
      productId: r.productId,
      name: r.name,
      category: r.category,
      brand: r.brand,
      productActive: r.productActive === 1,
      variantId: r.variantId,
      sku: r.sku,
      label: r.label,
      barcode: r.barcode,
      dimension: r.dimension,
      displayUnit: r.displayUnit,
      priceBasisQty: r.priceBasisQty,
      rateMinor: r.rateMinor,
      stockQty: r.stockQty,
      lowStockQty: r.lowStockQty,
      lowStockSource: alert.thresholdSource,
      thresholdUsed: alert.thresholdUsed,
      stockStatus: alert.stockStatus,
      dimensionLocked: Boolean(r.hasHistory),
      revision: r.revision,
      active: r.active === 1 && r.productActive === 1,
      aliases: aliasMap.get(r.variantId) ?? [],
      updatedAt: r.updatedAt,
    };
  });
}

export function managementService(db: DB) {
  return {
    overview(storeId: string, period: OverviewPeriod = "today", date?: string): OverviewSnapshot {
      return db.transaction(() => {
        const store = storeRecord(db, storeId);
        const endDay = businessDay(store.timezone, date);
        const dayCount = period === "today" ? 1 : period === "7d" ? 7 : 30;
        const startDateIso = addDaysIso(endDay.date, -(dayCount - 1));
        const dayWindows = Array.from({ length: dayCount }, (_, idx) =>
          businessDay(store.timezone, addDaysIso(startDateIso, idx)),
        );
        const startMs = dayWindows[0].start;
        const endMs = endDay.end;

        const invoicesRows = db
          .prepare<[string, number, number], { totalMinor: bigint; settlementKind: string; issuedAt: number }>(
            `SELECT total_minor AS totalMinor, settlement_kind AS settlementKind, issued_at AS issuedAt
             FROM invoices WHERE store_id=? AND issued_at>=? AND issued_at<?`,
          )
          .safeIntegers()
          .all(storeId, startMs, endMs);

        let grossSales = 0n;
        let creditSales = 0n;
        for (const row of invoicesRows) {
          grossSales += row.totalMinor;
          if (row.settlementKind === "CREDIT") creditSales += row.totalMinor;
        }

        const paymentRows = db
          .prepare<
            [string, number, number],
            { amountMinor: bigint; method: string; purpose: string; confirmedAt: number }
          >(
            `SELECT amount_minor AS amountMinor, method, purpose, confirmed_at AS confirmedAt
             FROM payments WHERE store_id=? AND status='CONFIRMED' AND confirmed_at>=? AND confirmed_at<?`,
          )
          .safeIntegers()
          .all(storeId, startMs, endMs);

        let saleCash = 0n;
        let saleDigital = 0n;
        let repayments = 0n;
        let cashReceived = 0n;
        let digitalReceived = 0n;
        for (const p of paymentRows) {
          if (p.method === "CASH") cashReceived += p.amountMinor;
          else digitalReceived += p.amountMinor;
          if (p.purpose === "REPAYMENT") {
            repayments += p.amountMinor;
          } else {
            if (p.method === "CASH") saleCash += p.amountMinor;
            else saleDigital += p.amountMinor;
          }
        }

        const dailySeries: DailySalesPoint[] = dayWindows.map((win) => {
          let daySales = 0n;
          let dayInvoices = 0;
          for (const inv of invoicesRows) {
            const ts = Number(inv.issuedAt);
            if (ts >= win.start && ts < win.end) {
              daySales += inv.totalMinor;
              dayInvoices++;
            }
          }
          let dayRepay = 0n;
          for (const p of paymentRows) {
            const ts = Number(p.confirmedAt);
            if (p.purpose === "REPAYMENT" && ts >= win.start && ts < win.end) {
              dayRepay += p.amountMinor;
            }
          }
          const [, month, dayNum] = win.date.split("-");
          return {
            date: win.date,
            label: `${dayNum}/${month}`,
            grossSalesMinor: checkedMoney(daySales),
            repaymentsMinor: checkedMoney(dayRepay),
            invoiceCount: dayInvoices,
          };
        });

        const bestSellerRows = db
          .prepare<
            [string, number, number],
            {
              variantId: string;
              productName: string;
              label: string;
              sku: string;
              dimension: string;
              displayUnit: string;
              totalQtyBase: bigint;
              totalRevenueMinor: bigint;
              lineCount: bigint;
            }
          >(
            `SELECT ii.variant_id AS variantId,
                    ii.product_name_snapshot AS productName,
                    ii.variant_label_snapshot AS label,
                    ii.sku_snapshot AS sku,
                    ii.dimension_snapshot AS dimension,
                    ii.display_unit_snapshot AS displayUnit,
                    SUM(ii.qty_base) AS totalQtyBase,
                    SUM(ii.line_total_minor) AS totalRevenueMinor,
                    COUNT(*) AS lineCount
             FROM invoice_items ii
             JOIN invoices i ON i.store_id=ii.store_id AND i.id=ii.invoice_id
             WHERE ii.store_id=? AND i.issued_at>=? AND i.issued_at<?
             GROUP BY ii.variant_id, ii.product_name_snapshot, ii.variant_label_snapshot,
                      ii.sku_snapshot, ii.dimension_snapshot, ii.display_unit_snapshot
             ORDER BY totalRevenueMinor DESC, ii.sku_snapshot ASC
             LIMIT 6`,
          )
          .safeIntegers()
          .all(storeId, startMs, endMs);

        const bestSellers: BestSellerItem[] = bestSellerRows.map((b) => ({
          variantId: b.variantId,
          productName: b.productName,
          label: b.label,
          sku: b.sku,
          dimension: b.dimension,
          displayUnit: b.displayUnit,
          totalQtyBase: Number(b.totalQtyBase),
          totalRevenueMinor: checkedMoney(b.totalRevenueMinor),
          lineCount: Number(b.lineCount),
        }));

        const inventoryItems = listInventoryRows(db, storeId);
        const lowStockItems: LowStockItem[] = inventoryItems
          .filter((item) => item.active && (item.stockStatus === "OUT" || item.stockStatus === "LOW"))
          .sort((a, b) => {
            if (a.stockStatus !== b.stockStatus) return a.stockStatus === "OUT" ? -1 : 1;
            return a.stockQty - b.stockQty;
          })
          .slice(0, 8)
          .map((item) => ({
            variantId: item.variantId,
            productId: item.productId,
            productName: item.name,
            label: item.label,
            sku: item.sku,
            dimension: item.dimension,
            displayUnit: item.displayUnit,
            priceBasisQty: item.priceBasisQty,
            stockQty: item.stockQty,
            lowStockQty: item.lowStockQty,
            thresholdUsed: item.thresholdUsed,
            thresholdSource: item.lowStockSource,
            stockStatus: item.stockStatus === "OUT" ? "OUT" : "LOW",
          }));

        const recentInvoices = db
          .prepare<[string], InvoiceHeader>(
            `SELECT id, store_id AS storeId, cart_id AS cartId, invoice_number AS invoiceNumber,
                    customer_id AS customerId, customer_name_snapshot AS customerName,
                    store_name_snapshot AS storeName, issued_at AS issuedAt,
                    settlement_kind AS settlementKind, currency_code AS currencyCode,
                    currency_scale AS currencyScale, total_minor AS totalMinor
             FROM invoices WHERE store_id=? ORDER BY issued_at DESC, id DESC LIMIT 8`,
          )
          .all(storeId);

        const ledgerTotalRow = db
          .prepare<[string], { bal: bigint | null }>(
            `SELECT COALESCE(SUM(CASE kind WHEN 'CREDIT_SALE' THEN amount_minor ELSE -amount_minor END), 0) AS bal
             FROM ledger_entries WHERE store_id=?`,
          )
          .safeIntegers()
          .get(storeId);
        const outstandingCreditMinor = checkedMoney(ledgerTotalRow?.bal ?? 0n);

        const grossSalesMinor = checkedMoney(grossSales);
        const invoiceCount = invoicesRows.length;
        const averageOrderMinor =
          invoiceCount > 0 ? checkedMoney(grossSales / BigInt(invoiceCount)) : 0;

        return {
          store: {
            id: store.id,
            name: store.name,
            industry: store.industry,
            currencyCode: store.currencyCode,
            currencyScale: store.currencyScale,
            locale: store.locale,
            timezone: store.timezone,
          },
          period,
          dateRange: {
            startDate: startDateIso,
            endDate: endDay.date,
            startMs,
            endMs,
          },
          metrics: {
            grossSalesMinor,
            invoiceCount,
            averageOrderMinor,
            creditSalesMinor: checkedMoney(creditSales),
            salePaymentsCashMinor: checkedMoney(saleCash),
            salePaymentsDigitalMinor: checkedMoney(saleDigital),
            repaymentsMinor: checkedMoney(repayments),
            cashReceivedMinor: checkedMoney(cashReceived),
            digitalReceivedMinor: checkedMoney(digitalReceived),
            outstandingCreditMinor,
          },
          dailySeries,
          bestSellers,
          lowStockItems,
          recentInvoices,
          lowStockRuleNote: LOW_STOCK_RULE_NOTE,
        };
      })();
    },

    inventory(storeId: string): InventoryOverview {
      return db.transaction(() => {
        storeRecord(db, storeId);
        const items = listInventoryRows(db, storeId);
        const activeProductIds = new Set(items.filter((i) => i.active).map((i) => i.productId));
        const activeItems = items.filter((i) => i.active);
        const categories = Array.from(
          new Set(items.map((i) => i.category).filter((c): c is string => Boolean(c))),
        ).sort();
        return {
          summary: {
            activeProducts: activeProductIds.size,
            activeVariants: activeItems.length,
            totalVariants: items.length,
            lowStockVariants: activeItems.filter((i) => i.stockStatus === "LOW").length,
            outOfStockVariants: activeItems.filter((i) => i.stockStatus === "OUT").length,
          },
          categories,
          items,
        };
      })();
    },

    variantDetails(storeId: string, variantId: string): VariantDetailsSnapshot {
      return db.transaction(() => {
        storeRecord(db, storeId);
        const item = listInventoryRows(db, storeId).find((i) => i.variantId === variantId);
        if (!item) {
          throw new CommerceError(404, "VARIANT_NOT_FOUND", "Variant not found in this store.");
        }
        const movements = db
          .prepare<[string, string], InventoryMovementRecord>(
            `SELECT id, kind, delta_qty AS deltaQty, balance_after AS balanceAfter,
                    reason, invoice_item_id AS invoiceItemId, created_at AS createdAt
             FROM inventory_movements
             WHERE store_id=? AND variant_id=?
             ORDER BY created_at DESC, id DESC
             LIMIT 50`,
          )
          .all(storeId, variantId);
        return { item, movements };
      })();
    },

    customersOverview(storeId: string): CustomersOverview {
      return db.transaction(() => {
        storeRecord(db, storeId);
        const rows = db
          .prepare<
            [string],
            {
              id: string;
              storeId: string;
              name: string;
              phone: string | null;
              active: number;
              createdAt: number;
              updatedAt: number;
              transactionCount: number;
              lastTransactionAt: number | null;
            }
          >(
            `SELECT c.id, c.store_id AS storeId, c.name, c.phone, c.active,
                    c.created_at AS createdAt, c.updated_at AS updatedAt,
                    (SELECT COUNT(*) FROM invoices i WHERE i.store_id=c.store_id AND i.customer_id=c.id) AS transactionCount,
                    (SELECT MAX(i.issued_at) FROM invoices i WHERE i.store_id=c.store_id AND i.customer_id=c.id) AS lastTransactionAt
             FROM customers c
             WHERE c.store_id=? AND c.active=1
             ORDER BY c.name ASC, c.id ASC`,
          )
          .all(storeId);

        let totalOutstanding = 0n;
        let customersWithBalance = 0;
        const customerRows: CustomerOverviewRow[] = rows.map((r) => {
          const bal = customerBalance(db, storeId, r.id);
          if (bal > 0) customersWithBalance++;
          totalOutstanding += BigInt(bal);
          return {
            id: r.id,
            storeId: r.storeId,
            name: r.name,
            phone: r.phone,
            active: r.active === 1,
            outstandingMinor: bal,
            transactionCount: r.transactionCount,
            lastTransactionAt: r.lastTransactionAt,
            createdAt: r.createdAt,
            updatedAt: r.updatedAt,
          };
        });

        const recentRepayments = db
          .prepare<[string], RecentRepaymentRow>(
            `SELECT p.id, p.customer_id AS customerId, c.name AS customerName,
                    p.method, p.amount_minor AS amountMinor, p.confirmed_at AS confirmedAt
             FROM payments p
             LEFT JOIN customers c ON c.store_id=p.store_id AND c.id=p.customer_id
             WHERE p.store_id=? AND p.purpose='REPAYMENT' AND p.status='CONFIRMED'
             ORDER BY p.confirmed_at DESC, p.id DESC
             LIMIT 10`,
          )
          .all(storeId);

        let repaySum = 0n;
        for (const r of recentRepayments) repaySum += BigInt(r.amountMinor);

        return {
          summary: {
            totalCustomers: customerRows.length,
            customersWithBalance,
            totalOutstandingMinor: checkedMoney(totalOutstanding),
            recentRepaymentCount: recentRepayments.length,
            recentRepaymentsTotalMinor: checkedMoney(repaySum),
          },
          customers: customerRows,
          recentRepayments,
        };
      })();
    },

    transactions(
      storeId: string,
      opts: {
        search?: string;
        settlementKind?: "ALL" | "CASH" | "DIGITAL" | "CREDIT";
        customerId?: string;
        fromDate?: string;
        toDate?: string;
        limit?: number;
        offset?: number;
      },
    ): TransactionsPage {
      return db.transaction(() => {
        const store = storeRecord(db, storeId);
        const clauses: string[] = ["i.store_id=?"];
        const params: unknown[] = [storeId];

        if (opts.settlementKind && opts.settlementKind !== "ALL") {
          clauses.push("i.settlement_kind=?");
          params.push(opts.settlementKind);
        }
        if (opts.customerId) {
          clauses.push("i.customer_id=?");
          params.push(opts.customerId);
        }
        if (opts.fromDate) {
          const fromWin = businessDay(store.timezone, opts.fromDate);
          clauses.push("i.issued_at>=?");
          params.push(fromWin.start);
        }
        if (opts.toDate) {
          const toWin = businessDay(store.timezone, opts.toDate);
          clauses.push("i.issued_at<?");
          params.push(toWin.end);
        }
        const search = opts.search?.trim();
        if (search) {
          clauses.push("(LOWER(i.invoice_number) LIKE ? OR LOWER(COALESCE(i.customer_name_snapshot,'')) LIKE ?)");
          const like = `%${search.toLowerCase()}%`;
          params.push(like, like);
        }

        const whereSql = clauses.join(" AND ");
        const totalRow = db
          .prepare<unknown[], { cnt: number }>(`SELECT COUNT(*) AS cnt FROM invoices i WHERE ${whereSql}`)
          .get(...params);
        const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100);
        const offset = Math.max(opts.offset ?? 0, 0);

        const rows = db
          .prepare<unknown[], InvoiceHeader & { lineCount: number }>(
            `SELECT i.id, i.store_id AS storeId, i.cart_id AS cartId, i.invoice_number AS invoiceNumber,
                    i.customer_id AS customerId, i.customer_name_snapshot AS customerName,
                    i.store_name_snapshot AS storeName, i.issued_at AS issuedAt,
                    i.settlement_kind AS settlementKind, i.currency_code AS currencyCode,
                    i.currency_scale AS currencyScale, i.total_minor AS totalMinor,
                    (SELECT COUNT(*) FROM invoice_items ii WHERE ii.store_id=i.store_id AND ii.invoice_id=i.id) AS lineCount
             FROM invoices i
             WHERE ${whereSql}
             ORDER BY i.issued_at DESC, i.id DESC
             LIMIT ? OFFSET ?`,
          )
          .all(...params, limit, offset);

        return {
          invoices: rows,
          totalCount: totalRow?.cnt ?? 0,
          limit,
          offset,
        };
      })();
    },

    storeSettings(storeId: string): StoreSettingsSnapshot {
      return db.transaction(() => {
        const store = storeRecord(db, storeId);
        const hasHistory = storeHasFinancialHistory(db, storeId);
        return {
          id: store.id,
          name: store.name,
          industry: store.industry,
          currencyCode: store.currencyCode,
          currencyScale: store.currencyScale,
          locale: store.locale,
          timezone: store.timezone,
          isDemo: store.isDemo === 1,
          hasFinancialHistory: hasHistory,
          currencyLockReason: hasHistory
            ? "Currency code and decimal precision are locked because committed financial records already exist for this store."
            : "Currency code and precision remain fixed for demo stores to keep pricing and snapshots consistent.",
        };
      })();
    },

    updateStoreSettings(storeId: string, input: UpdateStoreSettings): StoreSettingsSnapshot {
      return db
        .transaction(() => {
          storeRecord(db, storeId);
          if (input.timezone !== undefined) assertValidTimezone(input.timezone);
          if (input.locale !== undefined) assertValidLocale(input.locale);

          const sets: string[] = [];
          const values: unknown[] = [];
          if (input.name !== undefined) {
            sets.push("name=?");
            values.push(input.name.trim());
          }
          if (input.locale !== undefined) {
            sets.push("locale=?");
            values.push(input.locale.trim());
          }
          if (input.timezone !== undefined) {
            sets.push("timezone=?");
            values.push(input.timezone.trim());
          }
          if (sets.length > 0) {
            values.push(storeId);
            db.prepare(`UPDATE stores SET ${sets.join(", ")} WHERE id=?`).run(...values);
          }
          return this.storeSettings(storeId);
        })
        .immediate();
    },
  };
}
