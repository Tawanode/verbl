import type { Invoice } from "@/application/checkout";
import type {
  CustomersOverview,
  InventoryOverview,
  OverviewPeriod,
  OverviewSnapshot,
  StoreSettingsSnapshot,
  TransactionsPage,
  VariantDetailsSnapshot,
} from "@/application/management";
import type { Store } from "@/application/repositories";
import {
  ApiClientError,
  type CustomerRecord,
  type HealthResponse,
} from "@/features/counter/api-client";

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
    cache: "no-store",
  });
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ApiClientError(response.status, "INVALID_RESPONSE", "Server returned unreadable data.");
  }
  if (!response.ok) {
    const err = (payload as { error?: { code?: string; message?: string } })?.error;
    throw new ApiClientError(
      response.status,
      err?.code ?? "REQUEST_FAILED",
      err?.message ?? `Request failed (${response.status}).`,
    );
  }
  return payload as T;
}

export interface SpeechHealthStatus {
  configured: boolean;
  available: boolean;
  provider?: string;
  model?: string;
  device?: string;
  computeType?: string;
  modelLoaded?: boolean;
}

export interface CustomerLedgerResponse {
  customer: CustomerRecord;
  entries: {
    id: string;
    kind: string;
    amount_minor: number;
    invoice_id: string | null;
    payment_id: string | null;
    created_at: number;
  }[];
  outstandingMinor: number;
}

export const managementApi = {
  health: () => jsonFetch<HealthResponse>("/api/v1/health"),
  stores: () => jsonFetch<Store[]>("/api/v1/stores"),
  speechStatus: () => jsonFetch<SpeechHealthStatus>("/api/v1/speech/transcribe"),

  overview: (storeId: string, period: OverviewPeriod, date?: string) => {
    const params = new URLSearchParams({ period });
    if (date) params.set("date", date);
    return jsonFetch<OverviewSnapshot>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/overview?${params.toString()}`,
    );
  },

  inventory: (storeId: string) =>
    jsonFetch<InventoryOverview>(`/api/v1/stores/${encodeURIComponent(storeId)}/inventory`),

  variantDetails: (storeId: string, variantId: string) =>
    jsonFetch<VariantDetailsSnapshot>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/variants/${encodeURIComponent(variantId)}`,
    ),

  createProduct: (storeId: string, body: Record<string, unknown>) =>
    jsonFetch<{ productId: string; variantId: string; revision: number; stockQty: number }>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/products`,
      { method: "POST", body: JSON.stringify(body) },
    ),

  editVariant: (storeId: string, variantId: string, body: Record<string, unknown>) =>
    jsonFetch<{ productId: string; variantId: string; revision: number; stockQty: number }>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/variants/${encodeURIComponent(variantId)}`,
      { method: "PATCH", body: JSON.stringify(body) },
    ),

  adjustStock: (
    storeId: string,
    variantId: string,
    body: { requestKey: string; deltaQty: number; reason: string; confirmed: true },
  ) =>
    jsonFetch<{ id: string; balance_after: number; delta_qty: number }>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/variants/${encodeURIComponent(variantId)}/stock-adjustments`,
      { method: "POST", body: JSON.stringify(body) },
    ),

  customersOverview: (storeId: string) =>
    jsonFetch<CustomersOverview>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/customers/overview`,
    ),

  createCustomer: (storeId: string, body: { name: string; phone?: string }) =>
    jsonFetch<CustomerRecord>(`/api/v1/stores/${encodeURIComponent(storeId)}/customers`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  customerLedger: (storeId: string, customerId: string) =>
    jsonFetch<CustomerLedgerResponse>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/customers/${encodeURIComponent(customerId)}/ledger`,
    ),

  recordRepayment: (
    storeId: string,
    customerId: string,
    body: { requestKey: string; amountMinor: number; method: "CASH" | "DIGITAL"; confirmed: true },
  ) =>
    jsonFetch<{ id: string; amount_minor: number; method: string }>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/customers/${encodeURIComponent(customerId)}/repayments`,
      { method: "POST", body: JSON.stringify(body) },
    ),

  transactions: (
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
  ) => {
    const params = new URLSearchParams();
    if (opts.search) params.set("search", opts.search);
    if (opts.settlementKind && opts.settlementKind !== "ALL")
      params.set("settlementKind", opts.settlementKind);
    if (opts.customerId) params.set("customerId", opts.customerId);
    if (opts.fromDate) params.set("fromDate", opts.fromDate);
    if (opts.toDate) params.set("toDate", opts.toDate);
    if (opts.limit !== undefined) params.set("limit", String(opts.limit));
    if (opts.offset !== undefined) params.set("offset", String(opts.offset));
    return jsonFetch<TransactionsPage>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/transactions?${params.toString()}`,
    );
  },

  invoice: (storeId: string, invoiceId: string) =>
    jsonFetch<Invoice>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/invoices/${encodeURIComponent(invoiceId)}`,
    ),

  storeSettings: (storeId: string) =>
    jsonFetch<StoreSettingsSnapshot>(`/api/v1/stores/${encodeURIComponent(storeId)}/settings`),

  updateStoreSettings: (
    storeId: string,
    body: { name?: string; locale?: string; timezone?: string },
  ) =>
    jsonFetch<StoreSettingsSnapshot>(`/api/v1/stores/${encodeURIComponent(storeId)}/settings`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
};
