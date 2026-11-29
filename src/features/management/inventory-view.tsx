"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Eye, Pencil, Plus, RefreshCw, Search, SlidersHorizontal } from "lucide-react";
import type {
  InventoryListItem,
  InventoryOverview,
  VariantDetailsSnapshot,
} from "@/application/management";
import {
  formatBasisQuantity,
  formatRateBasis,
} from "@/features/counter/format";
import {
  AddProductModal,
  EditVariantModal,
  StockAdjustmentModal,
  VariantDetailsDrawer,
} from "./inventory-modals";
import { managementApi } from "./management-api";
import { ManagementPageFrame, useStoreShellContext } from "./page-frame";
import { ErrorBanner, StatCard } from "./ui-bits";

const PAGE_SIZE = 25;

export function InventoryView() {
  const shell = useStoreShellContext();
  const [data, setData] = useState<InventoryOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [stockFilter, setStockFilter] = useState<"ALL" | "OK" | "LOW" | "OUT">("ALL");
  const [activeFilter, setActiveFilter] = useState<"ACTIVE" | "INACTIVE" | "ALL">("ACTIVE");
  const [page, setPage] = useState(0);

  const [addOpen, setAddOpen] = useState(false);
  const [editItem, setEditItem] = useState<InventoryListItem | null>(null);
  const [adjustItem, setAdjustItem] = useState<InventoryListItem | null>(null);
  const [details, setDetails] = useState<VariantDetailsSnapshot | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!shell.activeStoreId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await managementApi.inventory(shell.activeStoreId);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load inventory.");
    } finally {
      setLoading(false);
    }
  }, [shell.activeStoreId]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      setPage(0);
      setCategoryFilter("ALL");
      void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  const locale = shell.activeStore?.locale ?? "en-IN";
  const currency = shell.activeStore?.currency_code ?? "INR";
  const scale = shell.activeStore?.currency_scale ?? 2;

  const existingFamilies = useMemo(() => {
    if (!data) return [];
    const map = new Map<string, string>();
    for (const i of data.items) {
      if (i.productActive && !map.has(i.productId)) map.set(i.productId, i.name);
    }
    return Array.from(map.entries()).map(([productId, name]) => ({ productId, name }));
  }, [data]);

  const filtered = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.items.filter((item) => {
      if (activeFilter === "ACTIVE" && !item.active) return false;
      if (activeFilter === "INACTIVE" && item.active) return false;
      if (categoryFilter !== "ALL" && item.category !== categoryFilter) return false;
      if (stockFilter !== "ALL" && item.stockStatus !== stockFilter) return false;
      if (q) {
        const hitName = item.name.toLowerCase().includes(q);
        const hitLabel = item.label.toLowerCase().includes(q);
        const hitSku = item.sku.toLowerCase().includes(q);
        const hitAlias = item.aliases.some((a) => a.alias.toLowerCase().includes(q));
        if (!hitName && !hitLabel && !hitSku && !hitAlias) return false;
      }
      return true;
    });
  }, [data, search, activeFilter, categoryFilter, stockFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  async function openDetails(variantId: string) {
    setDetails(null);
    setDetailsError(null);
    setDetailsLoading(true);
    try {
      const res = await managementApi.variantDetails(shell.activeStoreId, variantId);
      setDetails(res);
    } catch (err) {
      setDetailsError(err instanceof Error ? err.message : "Unable to load variant details.");
    } finally {
      setDetailsLoading(false);
    }
  }

  async function handleMutationSuccess(msg: string) {
    setBanner(msg);
    await load();
  }

  const headerActions = (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => void load()}
        disabled={loading}
        className="inline-flex min-h-9 items-center gap-1.5 rounded-control border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-muted disabled:opacity-50"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
        <span className="hidden sm:inline">Refresh</span>
      </button>
      <button
        type="button"
        onClick={() => setAddOpen(true)}
        className="inline-flex min-h-9 items-center gap-1.5 rounded-control bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        <span>Add product</span>
      </button>
    </div>
  );

  return (
    <ManagementPageFrame
      title="Inventory"
      subtitle={
        data
          ? `${data.summary.activeProducts} products · ${data.summary.activeVariants} active SKUs`
          : "Catalogue pricing, canonical units, and audited stock"
      }
      headerActions={headerActions}
      shell={shell}
    >
      {error && <ErrorBanner title="Unable to load inventory" message={error} onRetry={load} />}

      {banner && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-card border border-success/30 bg-success-bg px-4 py-2.5 text-xs font-medium text-success"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{banner}</span>
        </div>
      )}

      {data && (
        <>
          <section className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <StatCard label="Active products" value={String(data.summary.activeProducts)} />
            <StatCard label="Active variants / SKUs" value={String(data.summary.activeVariants)} />
            <StatCard
              label="Low-stock variants"
              value={String(data.summary.lowStockVariants)}
              tone={data.summary.lowStockVariants > 0 ? "warning" : "default"}
            />
            <StatCard
              label="Out-of-stock variants"
              value={String(data.summary.outOfStockVariants)}
              tone={data.summary.outOfStockVariants > 0 ? "danger" : "default"}
            />
          </section>

          <section className="rounded-card border border-border bg-surface p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <div className="relative min-w-0 sm:col-span-2">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Search products by name, SKU or alias"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                  placeholder="Search by name, SKU, or voice alias…"
                  className="min-h-10 w-full min-w-0 rounded-control border border-control-border bg-surface pl-9 pr-3 text-sm"
                />
              </div>

              <select
                aria-label="Filter by stock status"
                value={stockFilter}
                onChange={(e) => {
                  setStockFilter(e.target.value as "ALL" | "OK" | "LOW" | "OUT");
                  setPage(0);
                }}
                className="min-h-10 min-w-0 rounded-control border border-control-border bg-surface px-3 text-sm"
              >
                <option value="ALL">All stock levels</option>
                <option value="OK">Healthy stock</option>
                <option value="LOW">Low stock</option>
                <option value="OUT">Out of stock</option>
              </select>

              <div className="flex min-w-0 flex-wrap gap-2">
                {data.categories.length > 0 && (
                  <select
                    aria-label="Filter by category"
                    value={categoryFilter}
                    onChange={(e) => {
                      setCategoryFilter(e.target.value);
                      setPage(0);
                    }}
                    className="min-h-10 min-w-0 flex-1 rounded-control border border-control-border bg-surface px-2.5 text-sm"
                  >
                    <option value="ALL">All categories</option>
                    {data.categories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  aria-label="Filter by active status"
                  value={activeFilter}
                  onChange={(e) => {
                    setActiveFilter(e.target.value as "ACTIVE" | "INACTIVE" | "ALL");
                    setPage(0);
                  }}
                  className="min-h-10 min-w-0 flex-1 rounded-control border border-control-border bg-surface px-2.5 text-sm"
                >
                  <option value="ACTIVE">Active SKUs</option>
                  <option value="INACTIVE">Inactive</option>
                  <option value="ALL">All statuses</option>
                </select>
              </div>
            </div>
          </section>

          {filtered.length === 0 ? (
            <div className="rounded-card border border-dashed border-border bg-surface p-8 text-center">
              <p className="text-sm font-medium text-foreground">No matching inventory variants</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Try clearing filters or add a new product above.
              </p>
            </div>
          ) : (
            <section className="min-w-0 overflow-hidden rounded-card border border-border bg-surface">
              {/* Desktop table (cards on tablet/mobile) */}
              <div className="hidden overflow-x-auto xl:block">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-border bg-surface-muted/70 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      <th scope="col" className="px-4 py-3">Product / Variant</th>
                      <th scope="col" className="px-3 py-3">SKU</th>
                      <th scope="col" className="px-3 py-3">Dimension</th>
                      <th scope="col" className="px-3 py-3 text-right">Selling price</th>
                      <th scope="col" className="px-3 py-3 text-right">Current stock</th>
                      <th scope="col" className="px-3 py-3">Status</th>
                      <th scope="col" className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {pageRows.map((item) => (
                      <tr key={item.variantId} className="hover:bg-surface-muted/40">
                        <td className="px-4 py-3">
                          <p className="font-medium text-foreground">{item.label}</p>
                          <p className="text-xs text-muted-foreground">
                            {item.name}
                            {item.category ? ` · ${item.category}` : ""}
                          </p>
                        </td>
                        <td className="px-3 py-3 font-mono text-xs text-foreground">{item.sku}</td>
                        <td className="px-3 py-3 text-xs text-muted-foreground">{item.dimension}</td>
                        <td className="tabular-nums px-3 py-3 text-right font-medium text-foreground">
                          {formatRateBasis(
                            item.rateMinor,
                            item.priceBasisQty,
                            item.dimension,
                            item.displayUnit,
                            currency,
                            scale,
                            locale,
                          )}
                        </td>
                        <td className="tabular-nums px-3 py-3 text-right font-semibold text-foreground">
                          {formatBasisQuantity(item.stockQty, item.dimension, item.displayUnit)}
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap gap-1">
                            {!item.active ? (
                              <span className="rounded border border-border bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                                Inactive
                              </span>
                            ) : item.stockStatus === "OUT" ? (
                              <span className="rounded bg-danger-bg px-2 py-0.5 text-[11px] font-semibold text-danger">
                                Out of stock
                              </span>
                            ) : item.stockStatus === "LOW" ? (
                              <span className="rounded bg-warning-bg px-2 py-0.5 text-[11px] font-semibold text-warning">
                                Low ({item.lowStockSource === "configured" ? "Configured" : "Demo rule"})
                              </span>
                            ) : (
                              <span className="rounded bg-success-bg px-2 py-0.5 text-[11px] font-semibold text-success">
                                Active
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setAdjustItem(item)}
                              disabled={!item.active}
                              title="Adjust stock"
                              className="inline-flex min-h-8 items-center gap-1 rounded-control border border-border bg-surface px-2.5 text-xs font-medium text-foreground hover:bg-surface-muted disabled:opacity-45"
                            >
                              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Stock</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditItem(item)}
                              title="Edit variant"
                              className="inline-flex min-h-8 items-center gap-1 rounded-control border border-border bg-surface px-2.5 text-xs font-medium text-foreground hover:bg-surface-muted"
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void openDetails(item.variantId)}
                              title="View movements & details"
                              className="inline-flex min-h-8 items-center gap-1 rounded-control border border-border bg-surface px-2.5 text-xs font-medium text-foreground hover:bg-surface-muted"
                            >
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Details</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile & compact laptop/tablet card layout */}
              <ul className="divide-y divide-border xl:hidden">
                {pageRows.map((item) => (
                  <li key={item.variantId} className="space-y-2 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-foreground">{item.label}</p>
                        <p className="text-xs text-muted-foreground">
                          <span className="font-mono">{item.sku}</span> · {item.dimension}
                        </p>
                      </div>
                      <span className="tabular-nums text-sm font-semibold text-foreground">
                        {formatBasisQuantity(item.stockQty, item.dimension, item.displayUnit)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span className="tabular-nums">
                        {formatRateBasis(
                          item.rateMinor,
                          item.priceBasisQty,
                          item.dimension,
                          item.displayUnit,
                          currency,
                          scale,
                          locale,
                        )}
                      </span>
                      <span>{item.active ? item.stockStatus : "Inactive"}</span>
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setAdjustItem(item)}
                        disabled={!item.active}
                        className="min-h-9 rounded-control border border-border bg-surface px-3 text-xs font-medium disabled:opacity-45"
                      >
                        Adjust stock
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditItem(item)}
                        className="min-h-9 rounded-control border border-border bg-surface px-3 text-xs font-medium"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void openDetails(item.variantId)}
                        className="min-h-9 rounded-control border border-border bg-surface px-3 text-xs font-medium"
                      >
                        Details
                      </button>
                    </div>
                  </li>
                ))}
              </ul>

              {totalPages > 1 && (
                <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs">
                  <span className="text-muted-foreground">
                    Showing {safePage * PAGE_SIZE + 1}–{Math.min(filtered.length, (safePage + 1) * PAGE_SIZE)} of{" "}
                    {filtered.length}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={safePage === 0}
                      onClick={() => setPage((p) => Math.max(0, p - 1))}
                      className="min-h-8 rounded-control border border-border px-3 disabled:opacity-45"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={safePage >= totalPages - 1}
                      onClick={() => setPage((p) => p + 1)}
                      className="min-h-8 rounded-control border border-border px-3 disabled:opacity-45"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}
        </>
      )}

      {addOpen && (
        <AddProductModal
          open={addOpen}
          storeId={shell.activeStoreId}
          currencyCode={currency}
          currencyScale={scale}
          existingFamilies={existingFamilies}
          onClose={() => setAddOpen(false)}
          onSuccess={handleMutationSuccess}
        />
      )}

      {editItem && (
        <EditVariantModal
          key={editItem.variantId}
          item={editItem}
          storeId={shell.activeStoreId}
          currencyCode={currency}
          currencyScale={scale}
          onClose={() => setEditItem(null)}
          onSuccess={handleMutationSuccess}
        />
      )}

      {adjustItem && (
        <StockAdjustmentModal
          key={adjustItem.variantId}
          item={adjustItem}
          storeId={shell.activeStoreId}
          onClose={() => setAdjustItem(null)}
          onSuccess={handleMutationSuccess}
        />
      )}

      <VariantDetailsDrawer
        details={details}
        loading={detailsLoading}
        error={detailsError}
        currencyCode={currency}
        currencyScale={scale}
        locale={locale}
        onClose={() => {
          setDetails(null);
          setDetailsError(null);
        }}
      />
    </ManagementPageFrame>
  );
}
