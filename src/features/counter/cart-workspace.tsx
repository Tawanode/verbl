"use client";

import { useState } from "react";
import { AlertCircle, ArrowRight, Minus, Plus, RotateCcw, ShoppingBag, Trash2 } from "lucide-react";
import type { CartAction } from "@/application/cart-contracts";
import type { CartSnapshot } from "@/application/cart";
import type { CatalogueEntry } from "@/application/repositories";
import { ClarificationList } from "./clarification-list";
import {
  compatibleUnitsForDimension,
  formatBasisQuantity,
  formatMinorCurrency,
  formatRateBasis,
  toEditableUnitValue,
} from "./format";

interface CartWorkspaceProps {
  cart: CartSnapshot | null;
  catalogue: CatalogueEntry[];
  locale: string;
  loading: boolean;
  switchingStore: boolean;
  busy: boolean;
  highlightedVariantIds: string[];
  onAction: (actions: CartAction[], feedback?: string) => Promise<boolean>;
  onOpenManual: (initialQuery?: string) => void;
  onOpenCheckout: () => void;
}

interface LineEditorProps {
  line: CartSnapshot["items"][number];
  busy: boolean;
  highlighted: boolean;
  currencyCode: string;
  currencyScale: number;
  locale: string;
  onAction: (actions: CartAction[], feedback?: string) => Promise<boolean>;
}

function LineQuantityControls({
  line,
  busy,
  onAction,
}: {
  line: CartSnapshot["items"][number];
  busy: boolean;
  onAction: (actions: CartAction[], feedback?: string) => Promise<boolean>;
}) {
  const units = compatibleUnitsForDimension(line.dimension, line.displayUnit);
  const [unit, setUnit] = useState(
    line.dimension === "MASS" && line.qty_base >= 1000 && line.qty_base % 100 === 0
      ? "kg"
      : line.dimension === "VOLUME" && line.qty_base >= 1000 && line.qty_base % 100 === 0
        ? "L"
        : line.dimension === "LENGTH" && line.qty_base >= 100 && line.qty_base % 10 === 0
          ? "m"
          : line.dimension === "COUNT"
            ? line.displayUnit
            : units[0],
  );
  const [draftValue, setDraftValue] = useState<string | null>(null);
  const authoritativeValue = toEditableUnitValue(line.qty_base, line.dimension, unit);
  const value = draftValue ?? authoritativeValue;

  const commitQuantity = async (nextValue: string, nextUnit = unit) => {
    const trimmed = nextValue.trim();
    if (!/^\d+(?:\.\d+)?$/.test(trimmed) || Number(trimmed) <= 0) {
      setDraftValue(null);
      return;
    }
    const currentFormatted = toEditableUnitValue(line.qty_base, line.dimension, nextUnit);
    if (trimmed === currentFormatted && nextUnit === unit) {
      setDraftValue(null);
      return;
    }
    await onAction([
      {
        kind: "SET_QUANTITY",
        lineId: line.id,
        quantity: { value: trimmed, unit: nextUnit },
      },
    ]);
    setDraftValue(null);
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {line.dimension === "COUNT" && (
        <button
          type="button"
          disabled={busy || line.qty_base <= 1}
          aria-label={`Decrease quantity for ${line.label}`}
          onClick={() =>
            void onAction([
              {
                kind: "SET_QUANTITY",
                lineId: line.id,
                quantity: { value: line.qty_base - 1, unit: line.displayUnit },
              },
            ])
          }
          className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-control border border-border bg-surface text-foreground hover:bg-surface-muted disabled:opacity-40"
        >
          <Minus className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}

      <input
        type="text"
        inputMode="decimal"
        aria-label={`Quantity for ${line.label}`}
        value={value}
        disabled={busy}
        onChange={(e) => setDraftValue(e.target.value)}
        onBlur={() => void commitQuantity(value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void commitQuantity(value);
          }
        }}
        className="tabular-nums min-h-10 w-20 rounded-control border border-control-border bg-surface px-2.5 text-center text-sm font-medium text-foreground"
      />

      {line.dimension === "COUNT" && (
        <button
          type="button"
          disabled={busy || line.qty_base >= line.stockQty}
          aria-label={`Increase quantity for ${line.label}`}
          onClick={() =>
            void onAction([
              {
                kind: "INCREMENT_QUANTITY",
                lineId: line.id,
                quantity: { value: 1, unit: line.displayUnit },
              },
            ])
          }
          className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-control border border-border bg-surface text-foreground hover:bg-surface-muted disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}

      {units.length > 1 ? (
        <select
          aria-label={`Unit for ${line.label}`}
          value={unit}
          disabled={busy}
          onChange={(e) => {
            const nextUnit = e.target.value;
            setUnit(nextUnit);
            setDraftValue(null);
          }}
          className="min-h-10 rounded-control border border-border bg-surface px-2 text-xs font-medium text-foreground"
        >
          {units.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </select>
      ) : (
        <span className="px-1 text-xs text-muted-foreground">{line.displayUnit}</span>
      )}
    </div>
  );
}

function DesktopLineRow({
  line,
  busy,
  highlighted,
  currencyCode,
  currencyScale,
  locale,
  onAction,
}: LineEditorProps) {
  return (
    <tr
      className={`border-b border-border transition-colors duration-300 last:border-b-0 ${
        highlighted ? "bg-primary/20" : "bg-surface"
      }`}
    >
      <td className="px-4 py-3.5 align-middle">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">{line.label}</p>
          <p className="text-xs text-muted-foreground">
            {line.sku} · {formatBasisQuantity(line.qty_base, line.dimension, line.displayUnit)}
          </p>
        </div>
      </td>
      <td className="px-4 py-3.5 align-middle">
        <LineQuantityControls line={line} busy={busy} onAction={onAction} />
      </td>
      <td className="tabular-nums px-4 py-3.5 text-right align-middle text-sm text-muted-foreground">
        {formatRateBasis(
          line.rateMinor,
          line.priceBasisQty,
          line.dimension,
          line.displayUnit,
          currencyCode,
          currencyScale,
          locale,
        )}
      </td>
      <td className="tabular-nums px-4 py-3.5 text-right align-middle text-base font-semibold text-foreground">
        {formatMinorCurrency(line.lineTotalMinor, currencyCode, currencyScale, locale)}
      </td>
      <td className="px-3 py-3.5 text-right align-middle">
        <button
          type="button"
          disabled={busy}
          aria-label={`Remove ${line.label}`}
          onClick={() =>
            void onAction(
              [{ kind: "REMOVE_ITEM", lineId: line.id }],
              `Removed ${line.label}.`,
            )
          }
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-control text-muted-foreground transition-colors hover:bg-danger-bg hover:text-danger disabled:opacity-40"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </button>
      </td>
    </tr>
  );
}

export function CartWorkspace({
  cart,
  catalogue,
  locale,
  loading,
  switchingStore,
  busy,
  highlightedVariantIds,
  onAction,
  onOpenManual,
  onOpenCheckout,
}: CartWorkspaceProps) {
  if (loading || switchingStore || !cart) {
    return (
      <section aria-label="Active cart" className="flex flex-1 flex-col justify-between p-4 lg:p-6">
        <div className="space-y-3">
          <div className="h-10 w-48 animate-pulse rounded-control bg-surface-muted" />
          <div className="h-40 w-full animate-pulse rounded-card bg-surface-muted" />
        </div>
      </section>
    );
  }

  const hasPending = cart.pending.length > 0;
  const canReview =
    cart.status === "OPEN" &&
    cart.items.length > 0 &&
    !hasPending &&
    cart.totalMinor !== null &&
    !busy;
  const highlightSet = new Set(highlightedVariantIds);

  return (
    <section
      aria-label="Active cart workspace"
      className="flex min-w-0 flex-1 flex-col justify-between gap-4 p-4 lg:p-6"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-control border border-border bg-surface px-2.5 py-1 text-xs font-medium text-foreground">
              <ShoppingBag className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Walk-in</span>
            </span>
            <span className="text-xs font-medium text-muted-foreground">
              {cart.items.length} {cart.items.length === 1 ? "line" : "lines"}
              {hasPending ? ` · ${cart.pending.length} pending` : ""}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void onAction([{ kind: "UNDO" }])}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-control border border-control-border bg-surface px-3.5 text-sm font-medium text-foreground transition-colors hover:bg-surface-muted disabled:opacity-50"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>Undo</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onOpenManual("")}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-control border border-control-border bg-surface px-3.5 text-sm font-medium text-foreground transition-colors hover:bg-surface-muted disabled:opacity-50"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add item</span>
            </button>
          </div>
        </div>

        <ClarificationList
          pending={cart.pending}
          catalogue={catalogue}
          currencyCode={cart.currencyCode}
          currencyScale={cart.currencyScale}
          locale={locale}
          busy={busy}
          onAction={onAction}
          onSearchCatalogue={(phrase) => onOpenManual(phrase)}
        />

        {cart.items.length === 0 ? (
          <div className="rounded-panel border border-dashed border-border bg-surface px-6 py-12 text-center">
            <p className="text-base font-semibold text-foreground">
              Start with your voice or type a command
            </p>
            <p className="mx-auto mt-1.5 max-w-md text-sm text-muted-foreground">
              Speak or type items in English, Hindi, or Hinglish, or add products manually from the store catalogue.
            </p>
            <div className="mt-5 flex justify-center">
              <button
                type="button"
                onClick={() => onOpenManual("")}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-control border border-control-border bg-surface px-4 text-sm font-medium text-foreground hover:bg-surface-muted"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Add item manually</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden overflow-hidden rounded-panel border border-border bg-surface md:block">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-border bg-surface-muted text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <th scope="col" className="px-4 py-3">
                      Product
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Quantity
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Rate
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Line total
                    </th>
                    <th scope="col" className="px-3 py-3 text-right">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {cart.items.map((line) => (
                    <DesktopLineRow
                      key={line.id}
                      line={line}
                      busy={busy}
                      highlighted={highlightSet.has(line.variant_id)}
                      currencyCode={cart.currencyCode}
                      currencyScale={cart.currencyScale}
                      locale={locale}
                      onAction={onAction}
                    />
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile stacked cards */}
            <div className="space-y-2.5 md:hidden">
              {cart.items.map((line) => (
                <div
                  key={line.id}
                  className={`rounded-card border border-border p-3.5 transition-colors duration-300 ${
                    highlightSet.has(line.variant_id) ? "bg-primary/20" : "bg-surface"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-foreground">{line.label}</p>
                      <p className="tabular-nums text-xs text-muted-foreground">
                        {line.sku} ·{" "}
                        {formatRateBasis(
                          line.rateMinor,
                          line.priceBasisQty,
                          line.dimension,
                          line.displayUnit,
                          cart.currencyCode,
                          cart.currencyScale,
                          locale,
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Remove ${line.label}`}
                      onClick={() =>
                        void onAction(
                          [{ kind: "REMOVE_ITEM", lineId: line.id }],
                          `Removed ${line.label}.`,
                        )
                      }
                      className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-control text-muted-foreground hover:bg-danger-bg hover:text-danger"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <LineQuantityControls line={line} busy={busy} onAction={onAction} />
                    <span className="tabular-nums text-base font-semibold text-foreground">
                      {formatMinorCurrency(
                        line.lineTotalMinor,
                        cart.currencyCode,
                        cart.currencyScale,
                        locale,
                      )}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Sticky totals & checkout review bar */}
      <footer className="sticky bottom-0 z-20 rounded-panel border border-border bg-surface p-4 shadow-sm">
        {hasPending && (
          <div
            role="status"
            className="mb-3 flex items-center gap-2 rounded-control border border-[#D97706]/40 bg-warning-bg px-3 py-2 text-xs font-medium text-warning"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Resolve or discard pending clarifications before checkout.</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {hasPending ? "Confirmed subtotal" : "Grand total"}
            </p>
            <p
              data-testid="cart-grand-total"
              className="tabular-nums text-3xl font-bold leading-none tracking-tight text-foreground sm:text-4xl"
            >
              {formatMinorCurrency(cart.totalMinor, cart.currencyCode, cart.currencyScale, locale)}
            </p>
          </div>

          <button
            type="button"
            disabled={!canReview}
            onClick={onOpenCheckout}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-control bg-primary px-6 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span>Review bill</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </footer>
    </section>
  );
}
