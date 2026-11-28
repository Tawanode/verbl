export interface Store {
  id: string;
  name: string;
  industry: string;
  currency_code: string;
  currency_scale: number;
  locale: string;
  timezone: string;
}
export interface CatalogueEntry {
  productId: string;
  name: string;
  variantId: string;
  sku: string;
  label: string;
  barcode: string | null;
  dimension: string;
  displayUnit: string;
  priceBasisQty: number;
  rateMinor: number;
  stockQty: number;
  revision: number;
  lowStockQty: number;
  attributes: Record<string, unknown>;
  aliases: { alias: string; locale: string }[];
}
export interface Cart {
  id: string;
  customer_id: string | null;
  status: string;
  version: number;
}
export interface Draft extends Cart {
  items: { id: string; variant_id: string; qty_base: number }[];
  pending: {
    id: string;
    kind: string;
    proposal: unknown;
    candidateIds: string[];
  }[];
}
export interface FoundationRepository {
  stores(): Store[];
  hasStore(storeId: string): boolean;
  catalogue(storeId: string): CatalogueEntry[];
  carts(storeId: string): Cart[];
  draft(storeId: string, cartId: string): Draft | undefined;
}
