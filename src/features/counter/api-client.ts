import type { CartAction, Outcome, PendingProposal } from "@/application/cart-contracts";
import type { CartSnapshot } from "@/application/cart";
import type { Invoice, Review } from "@/application/checkout";
import type { Cart, CatalogueEntry, Store } from "@/application/repositories";
import type { CommandClientAction } from "@/intelligence/contracts";
import type { SpeechLocale } from "@/voice/types";

export interface HealthResponse {
  ready: boolean;
  services: {
    application: { status: string; uptimeSeconds: number };
    database: { connected: boolean; migrated: boolean; seeded: boolean };
  };
}

export interface CustomerRecord {
  id: string;
  store_id: string;
  name: string;
  phone: string | null;
  active: number;
  created_at: number;
  updated_at: number;
}

export interface CommandApiResponse {
  commandId: string;
  cartVersion: number;
  outcomes: Outcome[];
  pendingClarifications: CartSnapshot["pending"];
  cart: CartSnapshot;
  feedback: string;
  clientAction?: CommandClientAction;
  diagnostics?: { originalTranscript: string; normalizedTranscript: string };
}

export type PendingItemView = CartSnapshot["pending"][number] & {
  parsedProposal?: PendingProposal;
};

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
    cache: "no-store",
  });
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ApiClientError(
      response.status,
      "INVALID_RESPONSE",
      "Server returned an unreadable response.",
    );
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

export const counterApi = {
  health(): Promise<HealthResponse> {
    return requestJson<HealthResponse>("/api/v1/health");
  },

  stores(): Promise<Store[]> {
    return requestJson<Store[]>("/api/v1/stores");
  },

  catalogue(storeId: string): Promise<CatalogueEntry[]> {
    return requestJson<CatalogueEntry[]>(`/api/v1/stores/${encodeURIComponent(storeId)}/products`);
  },

  customers(storeId: string): Promise<CustomerRecord[]> {
    return requestJson<CustomerRecord[]>(`/api/v1/stores/${encodeURIComponent(storeId)}/customers`);
  },

  createCustomer(storeId: string, body: { name: string; phone?: string | null }): Promise<CustomerRecord> {
    return requestJson<CustomerRecord>(`/api/v1/stores/${encodeURIComponent(storeId)}/customers`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  carts(storeId: string): Promise<Cart[]> {
    return requestJson<Cart[]>(`/api/v1/stores/${encodeURIComponent(storeId)}/carts`);
  },

  createCart(storeId: string, options?: { playground?: boolean }): Promise<CartSnapshot> {
    return requestJson<CartSnapshot>(`/api/v1/stores/${encodeURIComponent(storeId)}/carts`, {
      method: "POST",
      body: JSON.stringify(options ?? {}),
    });
  },

  cart(storeId: string, cartId: string): Promise<CartSnapshot> {
    return requestJson<CartSnapshot>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/carts/${encodeURIComponent(cartId)}`,
    );
  },

  command(
    storeId: string,
    cartId: string,
    body: {
      commandId: string;
      source: "voice" | "text";
      expectedVersion: number;
      text: string;
      locale: SpeechLocale | string;
      activeClarificationId?: string;
    },
  ): Promise<CommandApiResponse> {
    return requestJson<CommandApiResponse>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/carts/${encodeURIComponent(cartId)}/commands`,
      { method: "POST", body: JSON.stringify(body) },
    );
  },

  actions(
    storeId: string,
    cartId: string,
    body: {
      commandId: string;
      expectedVersion: number;
      source: "touch" | "text" | "voice";
      actions: CartAction[];
    },
  ): Promise<CommandApiResponse> {
    return requestJson<CommandApiResponse>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/carts/${encodeURIComponent(cartId)}/actions`,
      { method: "POST", body: JSON.stringify(body) },
    );
  },

  quote(
    storeId: string,
    cartId: string,
    body: {
      expectedVersion: number;
      settlementKind: "CASH" | "DIGITAL" | "CREDIT";
      customerId?: string | null;
    },
  ): Promise<Review> {
    return requestJson<Review>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/carts/${encodeURIComponent(cartId)}/quote`,
      { method: "POST", body: JSON.stringify(body) },
    );
  },

  checkout(
    storeId: string,
    cartId: string,
    body: {
      expectedVersion: number;
      settlementKind: "CASH" | "DIGITAL" | "CREDIT";
      customerId?: string | null;
      requestKey: string;
      quoteFingerprint: string;
      confirmed: true;
      fundsReceived?: boolean;
    },
  ): Promise<Invoice> {
    return requestJson<Invoice>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/carts/${encodeURIComponent(cartId)}/checkout`,
      { method: "POST", body: JSON.stringify(body) },
    );
  },

  invoice(storeId: string, invoiceId: string): Promise<Invoice> {
    return requestJson<Invoice>(
      `/api/v1/stores/${encodeURIComponent(storeId)}/invoices/${encodeURIComponent(invoiceId)}`,
    );
  },
};
