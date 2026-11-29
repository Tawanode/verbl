"use client";

import { useEffect, useMemo, useState } from "react";
import { Plus, Search, X } from "lucide-react";
import type { CartAction } from "@/application/cart-contracts";
import type { CatalogueEntry } from "@/application/repositories";
import { compatibleUnitsForDimension, formatBasisQuantity, formatRateBasis } from "./format";

interface ManualEntryDialogProps {
  open: boolean;
  initialQuery?: string;
  catalogue: CatalogueEntry[];
  currencyCode: string;
  currencyScale: number;
  locale: string;
  busy: boolean;
  onClose: () => void;
  onAdd: (actions: CartAction[], feedback?: string) => Promise<boolean>;
}

export function ManualEntryDialog({
  open,
  initialQuery = "",
  catalogue,
  currencyCode,
  currencyScale,
  locale,
  busy,
  onClose,
  onAdd,
}: ManualEntryDialogProps) {
  const [query, setQuery] = useState(initialQuery);
  const [selectedId, setSelectedId] = useState<string>(catalogue[0]?.variantId ?? "");
  const [unit, setUnit] = useState(catalogue[0]?.displayUnit ?? "piece");
  const [qtyText, setQtyText] = useState(
    catalogue[0]?.dimension === "COUNT" ? "1" : catalogue[0]?.displayUnit === "g" ? "250" : "1",
  );
  const [formError, setFormError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return catalogue;
    return catalogue.filter(
      (entry) =>
        entry.name.toLowerCase().includes(q) ||
        entry.label.toLowerCase().includes(q) ||
        entry.sku.toLowerCase().includes(q) ||
        entry.aliases.some((a) => a.alias.toLowerCase().includes(q)),
    );
  }, [catalogue, query]);

  const selectedEntry = useMemo(
    () => filtered.find((c) => c.variantId === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId],
  );

  const selectEntry = (entry: CatalogueEntry) => {
    setSelectedId(entry.variantId);
    setUnit(entry.displayUnit);
    setQtyText(entry.dimension === "COUNT" ? "1" : entry.displayUnit === "g" ? "250" : "1");
    setFormError(null);
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  const units = selectedEntry
    ? compatibleUnitsForDimension(selectedEntry.dimension, selectedEntry.displayUnit)
    : ["piece"];
  const effectiveUnit = units.includes(unit) ? unit : (selectedEntry?.displayUnit ?? "piece");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedEntry) return;
    const trimmed = qtyText.trim();
    if (!/^\d+(?:\.\d+)?$/.test(trimmed) || Number(trimmed) <= 0) {
      setFormError("Enter a positive numeric quantity.");
      return;
    }
    setFormError(null);
    const ok = await onAdd(
      [
        {
          kind: "ADD_ITEM",
          variantId: selectedEntry.variantId,
          quantity: { value: trimmed, unit: effectiveUnit },
        },
      ],
      `Added ${trimmed} ${effectiveUnit} ${selectedEntry.label}.`,
    );
    if (ok) {
      onClose();
    }
  }

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-foreground/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manual-entry-title"
    >
      <div className="flex max-h-[90svh] w-full max-w-2xl flex-col overflow-hidden rounded-panel border border-border bg-surface shadow-xl">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div>
            <h3 id="manual-entry-title" className="text-base font-semibold text-foreground">
              Add from store catalogue
            </h3>
            <p className="text-xs text-muted-foreground">
              Authoritative rates and stock from the active store
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-control text-muted-foreground hover:bg-surface-muted hover:text-foreground"
            aria-label="Close catalogue picker"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by product, alias, or SKU…"
              aria-label="Search store catalogue"
              className="min-h-11 w-full rounded-control border border-control-border bg-surface pl-9 pr-3 text-sm text-foreground"
            />
          </div>

          <div className="max-h-60 space-y-1.5 overflow-y-auto rounded-card border border-border bg-background p-2">
            {filtered.length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                No catalogue items matched “{query}”.
              </p>
            ) : (
              filtered.map((entry) => {
                const selected = selectedEntry?.variantId === entry.variantId;
                return (
                  <button
                    key={entry.variantId}
                    type="button"
                    onClick={() => selectEntry(entry)}
                    className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-control px-3 py-2 text-left transition-colors ${
                      selected
                        ? "border border-foreground bg-primary/35"
                        : "border border-transparent bg-surface hover:border-border"
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {entry.label}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {entry.sku} · Stock: {formatBasisQuantity(entry.stockQty, entry.dimension, entry.displayUnit)}
                      </p>
                    </div>
                    <span className="tabular-nums shrink-0 text-xs font-medium text-foreground">
                      {formatRateBasis(
                        entry.rateMinor,
                        entry.priceBasisQty,
                        entry.dimension,
                        entry.displayUnit,
                        currencyCode,
                        currencyScale,
                        locale,
                      )}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {selectedEntry && (
            <form onSubmit={handleSubmit} className="space-y-3 rounded-card border border-border bg-surface-muted p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-foreground">{selectedEntry.label}</span>
                <span className="tabular-nums text-xs text-muted-foreground">
                  {formatRateBasis(
                    selectedEntry.rateMinor,
                    selectedEntry.priceBasisQty,
                    selectedEntry.dimension,
                    selectedEntry.displayUnit,
                    currencyCode,
                    currencyScale,
                    locale,
                  )}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs font-medium text-foreground">
                  <span>Quantity</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={qtyText}
                    onChange={(e) => setQtyText(e.target.value)}
                    className="tabular-nums min-h-11 w-full rounded-control border border-control-border bg-surface px-3 text-sm text-foreground"
                  />
                </label>

                <label className="space-y-1 text-xs font-medium text-foreground">
                  <span>Unit</span>
                  <select
                    value={effectiveUnit}
                    onChange={(e) => setUnit(e.target.value)}
                    className="min-h-11 w-full rounded-control border border-control-border bg-surface px-3 text-sm text-foreground"
                  >
                    {units.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {formError && (
                <p role="alert" className="text-xs font-medium text-danger">
                  {formError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-11 rounded-control border border-border bg-surface px-4 text-sm font-medium text-foreground hover:bg-surface-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || selectedEntry.stockQty <= 0}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-control bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Add item</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
