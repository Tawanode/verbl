import { z } from "zod";
import { CommerceError } from "../domain/commerce";
import type { InvoiceHeader } from "./checkout";

export const overviewPeriodSchema = z.enum(["today", "7d", "30d"]);
export type OverviewPeriod = z.infer<typeof overviewPeriodSchema>;

export const transactionsQuerySchema = z.strictObject({
  search: z.string().trim().max(128).optional(),
  settlementKind: z.enum(["ALL", "CASH", "DIGITAL", "CREDIT"]).default("ALL"),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).max(10000).default(0),
});
export type TransactionsQuery = z.infer<typeof transactionsQuerySchema>;

export const updateStoreSettingsRequest = z
  .strictObject({
    name: z.string().trim().min(1).max(80),
    locale: z.string().trim().min(2).max(20),
    timezone: z.string().trim().min(1).max(64),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Supply at least one setting to update.");
export type UpdateStoreSettings = z.infer<typeof updateStoreSettingsRequest>;

export function assertValidTimezone(timeZone: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(0);
  } catch {
    throw new CommerceError(422, "INVALID_TIMEZONE", "Supply a valid IANA timezone identifier.");
  }
}

export function assertValidLocale(locale: string) {
  try {
    new Intl.NumberFormat(locale);
  } catch {
    throw new CommerceError(422, "INVALID_LOCALE", "Supply a valid BCP-47 locale tag.");
  }
}

export interface DailySalesPoint {
  date: string;
  label: string;
  grossSalesMinor: number;
  repaymentsMinor: number;
  invoiceCount: number;
}

export interface BestSellerItem {
  variantId: string;
  productName: string;
  label: string;
  sku: string;
  dimension: string;
  displayUnit: string;
  totalQtyBase: number;
  totalRevenueMinor: number;
  lineCount: number;
}

export interface LowStockItem {
  variantId: string;
  productId: string;
  productName: string;
  label: string;
  sku: string;
  dimension: string;
  displayUnit: string;
  priceBasisQty: number;
  stockQty: number;
  lowStockQty: number;
  thresholdUsed: number;
  thresholdSource: "configured" | "demo_rule";
  stockStatus: "OUT" | "LOW";
}

export interface OverviewSnapshot {
  store: {
    id: string;
    name: string;
    industry: string;
    currencyCode: string;
    currencyScale: number;
    locale: string;
    timezone: string;
  };
  period: OverviewPeriod;
  dateRange: { startDate: string; endDate: string; startMs: number; endMs: number };
  metrics: {
    grossSalesMinor: number;
    invoiceCount: number;
    averageOrderMinor: number;
    creditSalesMinor: number;
    salePaymentsCashMinor: number;
    salePaymentsDigitalMinor: number;
    repaymentsMinor: number;
    cashReceivedMinor: number;
    digitalReceivedMinor: number;
    outstandingCreditMinor: number;
  };
  dailySeries: DailySalesPoint[];
  bestSellers: BestSellerItem[];
  lowStockItems: LowStockItem[];
  recentInvoices: InvoiceHeader[];
  lowStockRuleNote: string;
}

export interface InventoryListItem {
  productId: string;
  name: string;
  category: string | null;
  brand: string | null;
  productActive: boolean;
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
  lowStockSource: "configured" | "demo_rule";
  thresholdUsed: number;
  stockStatus: "OUT" | "LOW" | "OK";
  dimensionLocked: boolean;
  revision: number;
  active: boolean;
  aliases: { alias: string; locale: string; source: string }[];
  updatedAt: number;
}

export interface InventoryOverview {
  summary: {
    activeProducts: number;
    activeVariants: number;
    totalVariants: number;
    lowStockVariants: number;
    outOfStockVariants: number;
  };
  categories: string[];
  items: InventoryListItem[];
}

export interface InventoryMovementRecord {
  id: string;
  kind: string;
  deltaQty: number;
  balanceAfter: number;
  reason: string | null;
  invoiceItemId: string | null;
  createdAt: number;
}

export interface VariantDetailsSnapshot {
  item: InventoryListItem;
  movements: InventoryMovementRecord[];
}

export interface CustomerOverviewRow {
  id: string;
  storeId: string;
  name: string;
  phone: string | null;
  active: boolean;
  outstandingMinor: number;
  transactionCount: number;
  lastTransactionAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface RecentRepaymentRow {
  id: string;
  customerId: string | null;
  customerName: string | null;
  method: string;
  amountMinor: number;
  confirmedAt: number | null;
}

export interface CustomersOverview {
  summary: {
    totalCustomers: number;
    customersWithBalance: number;
    totalOutstandingMinor: number;
    recentRepaymentCount: number;
    recentRepaymentsTotalMinor: number;
  };
  customers: CustomerOverviewRow[];
  recentRepayments: RecentRepaymentRow[];
}

export interface TransactionRow extends InvoiceHeader {
  lineCount: number;
}

export interface TransactionsPage {
  invoices: TransactionRow[];
  totalCount: number;
  limit: number;
  offset: number;
}

export interface StoreSettingsSnapshot {
  id: string;
  name: string;
  industry: string;
  currencyCode: string;
  currencyScale: number;
  locale: string;
  timezone: string;
  isDemo: boolean;
  hasFinancialHistory: boolean;
  currencyLockReason: string | null;
}
