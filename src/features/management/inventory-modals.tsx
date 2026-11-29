"use client";

import { useState } from "react";
import type {
  InventoryListItem,
  InventoryOverview,
  VariantDetailsSnapshot,
} from "@/application/management";
import {
  compatibleUnitsForDimension,
  formatBasisQuantity,
  formatRateBasis,
} from "@/features/counter/format";
import { parseDecimalToMinorUnits } from "@/features/shared/preferences";
import { managementApi } from "./management-api";
import { DrawerShell, ErrorBanner, ModalShell } from "./ui-bits";

const UNIT_MULTIPLIER: Record<string, number> = {
  piece: 1,
  packet: 1,
  box: 1,
  g: 1,
  kg: 1000,
  mL: 1,
  L: 1000,
  cm: 1,
  m: 100,
};

function parseUnitToBase(raw: string, unit: string, allowNegative = false): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const re = allowNegative ? /^-?\d+(?:\.\d+)?$/ : /^\d+(?:\.\d+)?$/;
  if (!re.test(trimmed)) return null;
  const negative = trimmed.startsWith("-");
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [whole, decimals = ""] = unsigned.split(".");
  const mult = UNIT_MULTIPLIER[unit] ?? 1;
  const denom = 10n ** BigInt(decimals.length);
  const scaled = BigInt(whole + decimals) * BigInt(mult);
  if (scaled % denom !== 0n) return null;
  const result = Number(scaled / denom);
  if (!Number.isSafeInteger(result)) return null;
  return negative ? -result : result;
}

const DEFAULT_UNIT_BY_DIM: Record<string, string> = {
  COUNT: "piece",
  MASS: "kg",
  VOLUME: "L",
  LENGTH: "m",
};

export function AddProductModal({
  open,
  storeId,
  currencyCode,
  currencyScale,
  existingFamilies,
  onClose,
  onSuccess,
}: {
  open: boolean;
  storeId: string;
  currencyCode: string;
  currencyScale: number;
  existingFamilies: { productId: string; name: string }[];
  onClose: () => void;
  onSuccess: (msg: string) => Promise<void>;
}) {
  const [familyMode, setFamilyMode] = useState<"new" | "existing">("new");
  const [productName, setProductName] = useState("");
  const [productId, setProductId] = useState(existingFamilies[0]?.productId ?? "");
  const [category, setCategory] = useState("");
  const [sku, setSku] = useState("");
  const [label, setLabel] = useState("");
  const [dimension, setDimension] = useState<"COUNT" | "MASS" | "VOLUME" | "LENGTH">("COUNT");
  const [displayUnit, setDisplayUnit] = useState("piece");
  const [basisQtyInput, setBasisQtyInput] = useState("1");
  const [priceInput, setPriceInput] = useState("");
  const [openingInput, setOpeningInput] = useState("0");
  const [lowStockInput, setLowStockInput] = useState("0");
  const [barcode, setBarcode] = useState("");
  const [aliasesRaw, setAliasesRaw] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const unitOptions =
    dimension === "COUNT"
      ? ["piece", "packet", "box"]
      : compatibleUnitsForDimension(dimension, displayUnit);

  function handleDimensionChange(nextDim: "COUNT" | "MASS" | "VOLUME" | "LENGTH") {
    setDimension(nextDim);
    const nextUnit = DEFAULT_UNIT_BY_DIM[nextDim];
    setDisplayUnit(nextUnit);
    setBasisQtyInput(nextDim === "COUNT" ? "1" : "1");
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);

    if (familyMode === "new" && !productName.trim()) {
      setErr("Enter a product name.");
      return;
    }
    if (familyMode === "existing" && !productId) {
      setErr("Select an existing product family.");
      return;
    }
    if (!sku.trim() || !label.trim()) {
      setErr("SKU and variant label are required.");
      return;
    }
    const rateMinor = parseDecimalToMinorUnits(priceInput, currencyScale);
    if (rateMinor === null) {
      setErr(`Enter a valid selling price (${currencyCode}).`);
      return;
    }
    const basisBase =
      dimension === "COUNT" ? 1 : parseUnitToBase(basisQtyInput, displayUnit, false);
    if (!basisBase || basisBase <= 0) {
      setErr("Pricing basis quantity must resolve to a positive integer base quantity.");
      return;
    }
    const openingQty = parseUnitToBase(openingInput || "0", displayUnit, false);
    if (openingQty === null || openingQty < 0) {
      setErr("Initial stock must resolve cleanly in base units.");
      return;
    }
    const lowStockQty = parseUnitToBase(lowStockInput || "0", displayUnit, false);
    if (lowStockQty === null || lowStockQty < 0) {
      setErr("Low-stock threshold must resolve cleanly in base units.");
      return;
    }

    const parsedAliases = aliasesRaw
      .split(",")
      .map((a) => a.trim())
      .filter(Boolean);

    setSubmitting(true);
    try {
      await managementApi.createProduct(storeId, {
        ...(familyMode === "new" ? { productName: productName.trim() } : { productId }),
        category: category.trim() || null,
        sku: sku.trim(),
        label: label.trim(),
        barcode: barcode.trim() || null,
        dimension,
        displayUnit,
        priceBasisQty: basisBase,
        rateMinor,
        openingQty,
        lowStockQty,
        ...(parsedAliases.length > 0 ? { aliases: parsedAliases } : {}),
      });
      await onSuccess(`Added ${label.trim()} (${sku.trim()}) cleanly.`);
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Could not create product.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ModalShell
      open={open}
      title="Add product & SKU"
      subtitle="Creates SKU and records opening stock movement atomically."
      onClose={onClose}
      maxWidth="max-w-xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {err && <ErrorBanner title="Validation error" message={err} />}

        {existingFamilies.length > 0 && (
          <div className="flex gap-2 rounded-control border border-border bg-surface-muted p-1">
            {(["new", "existing"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setFamilyMode(m)}
                className={`min-h-9 flex-1 rounded-[6px] text-xs font-medium ${
                  familyMode === m ? "bg-surface text-foreground shadow-2xs" : "text-muted-foreground"
                }`}
              >
                {m === "new" ? "New product family" : "Add variant to existing"}
              </button>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {familyMode === "new" ? (
            <div>
              <label htmlFor="add-product-name" className="block text-xs font-medium text-foreground">
                Product name *
              </label>
              <input
                id="add-product-name"
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
                placeholder="e.g. Besan Ladoo"
                className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
              />
            </div>
          ) : (
            <div>
              <label htmlFor="add-product-family" className="block text-xs font-medium text-foreground">
                Existing product *
              </label>
              <select
                id="add-product-family"
                value={productId}
                onChange={(e) => setProductId(e.target.value)}
                className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
              >
                {existingFamilies.map((f) => (
                  <option key={f.productId} value={f.productId}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label htmlFor="add-product-category" className="block text-xs font-medium text-foreground">
              Category
            </label>
            <input
              id="add-product-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Optional (e.g. Sweets, Staples)"
              className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="add-product-sku" className="block text-xs font-medium text-foreground">
              SKU *
            </label>
            <input
              id="add-product-sku"
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              placeholder="e.g. S21"
              className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 font-mono text-sm"
            />
          </div>

          <div>
            <label htmlFor="add-product-label" className="block text-xs font-medium text-foreground">
              Variant / display label *
            </label>
            <input
              id="add-product-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Besan Ladoo"
              className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="add-product-dim" className="block text-xs font-medium text-foreground">
              Measurement dimension *
            </label>
            <select
              id="add-product-dim"
              value={dimension}
              onChange={(e) =>
                handleDimensionChange(e.target.value as "COUNT" | "MASS" | "VOLUME" | "LENGTH")
              }
              className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
            >
              <option value="COUNT">COUNT (piece, packet, box)</option>
              <option value="MASS">MASS (g, kg)</option>
              <option value="VOLUME">VOLUME (mL, L)</option>
              <option value="LENGTH">LENGTH (cm, m)</option>
            </select>
          </div>

          <div>
            <label htmlFor="add-product-unit" className="block text-xs font-medium text-foreground">
              Display / pricing unit *
            </label>
            <select
              id="add-product-unit"
              value={displayUnit}
              onChange={(e) => setDisplayUnit(e.target.value)}
              className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
            >
              {unitOptions.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="add-product-basis" className="block text-xs font-medium text-foreground">
              Price basis ({displayUnit}) *
            </label>
            <input
              id="add-product-basis"
              value={dimension === "COUNT" ? "1" : basisQtyInput}
              disabled={dimension === "COUNT"}
              onChange={(e) => setBasisQtyInput(e.target.value)}
              className="tabular-nums mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm disabled:bg-surface-muted"
            />
          </div>

          <div>
            <label htmlFor="add-product-price" className="block text-xs font-medium text-foreground">
              Selling price ({currencyCode}) *
            </label>
            <input
              id="add-product-price"
              value={priceInput}
              onChange={(e) => setPriceInput(e.target.value)}
              placeholder="e.g. 600 or 125.50"
              className="tabular-nums mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="add-product-stock" className="block text-xs font-medium text-foreground">
              Initial stock ({displayUnit})
            </label>
            <input
              id="add-product-stock"
              value={openingInput}
              onChange={(e) => setOpeningInput(e.target.value)}
              className="tabular-nums mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="add-product-low" className="block text-xs font-medium text-foreground">
              Low-stock alert threshold ({displayUnit})
            </label>
            <input
              id="add-product-low"
              value={lowStockInput}
              onChange={(e) => setLowStockInput(e.target.value)}
              className="tabular-nums mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="add-product-barcode" className="block text-xs font-medium text-foreground">
              Barcode (optional)
            </label>
            <input
              id="add-product-barcode"
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              placeholder="Leave blank for unbarcoded"
              className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 font-mono text-sm"
            />
          </div>

          <div>
            <label htmlFor="add-product-aliases" className="block text-xs font-medium text-foreground">
              Voice / search aliases (comma-separated)
            </label>
            <input
              id="add-product-aliases"
              value={aliasesRaw}
              onChange={(e) => setAliasesRaw(e.target.value)}
              placeholder="बेसन लड्डू, besan laddu"
              className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <button
            type="button"
            onClick={onClose}
            className="min-h-10 rounded-control border border-control-border bg-surface px-4 text-sm font-medium hover:bg-surface-muted"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="min-h-10 rounded-control bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
          >
            {submitting ? "Saving…" : "Save product"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function EditVariantModal({
  item,
  storeId,
  currencyCode,
  currencyScale,
  onClose,
  onSuccess,
}: {
  item: InventoryListItem | null;
  storeId: string;
  currencyCode: string;
  currencyScale: number;
  onClose: () => void;
  onSuccess: (msg: string) => Promise<void>;
}) {
  const [productName, setProductName] = useState(item?.name ?? "");
  const [category, setCategory] = useState(item?.category ?? "");
  const [label, setLabel] = useState(item?.label ?? "");
  const [sku, setSku] = useState(item?.sku ?? "");
  const [priceInput, setPriceInput] = useState(
    item ? String(item.rateMinor / 10 ** currencyScale) : "",
  );
  const [lowStockInput, setLowStockInput] = useState(
    item
      ? String(item.lowStockQty / (UNIT_MULTIPLIER[item.displayUnit] ?? 1))
      : "0",
  );
  const [barcode, setBarcode] = useState(item?.barcode ?? "");
  const [aliasesRaw, setAliasesRaw] = useState(
    item?.aliases.map((a) => a.alias).join(", ") ?? "",
  );
  const [active, setActive] = useState(item?.active ?? true);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!item) return null;
  const target = item;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);

    if (!productName.trim() || !label.trim() || !sku.trim()) {
      setErr("Product name, variant label, and SKU are required.");
      return;
    }
    const rateMinor = parseDecimalToMinorUnits(priceInput, currencyScale);
    if (rateMinor === null) {
      setErr(`Enter a valid price in ${currencyCode}.`);
      return;
    }
    const lowStockQty = parseUnitToBase(lowStockInput || "0", target.displayUnit, false);
    if (lowStockQty === null || lowStockQty < 0) {
      setErr(`Threshold must resolve to whole base units using ${target.displayUnit}.`);
      return;
    }

    const aliases = aliasesRaw
      .split(",")
      .map((a) => a.trim())
      .filter(Boolean);

    setSubmitting(true);
    try {
      await managementApi.editVariant(storeId, target.variantId, {
        expectedRevision: target.revision,
        productName: productName.trim(),
        category: category.trim() || null,
        label: label.trim(),
        sku: sku.trim(),
        rateMinor,
        lowStockQty,
        barcode: barcode.trim() || null,
        active,
        aliases,
      });
      await onSuccess(
        `Updated ${label.trim()} (historical invoice snapshots remain unchanged).`,
      );
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Could not save product changes.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ModalShell
      open={Boolean(item)}
      title={`Edit · ${target.label}`}
      subtitle={`SKU ${target.sku} · Revision v${target.revision}`}
      onClose={onClose}
      maxWidth="max-w-xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {err && <ErrorBanner title="Could not update variant" message={err} />}

        <div className="rounded-control border border-border bg-surface-muted px-3 py-2 text-xs text-muted-foreground">
          Measurement dimension <strong className="text-foreground">{target.dimension}</strong> (priced per{" "}
          {formatBasisQuantity(target.priceBasisQty, target.dimension, target.displayUnit)})
          {target.dimensionLocked ? " — locked by historical movements or invoices." : "."}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="edit-product-name" className="block text-xs font-medium text-foreground">
              Product name
            </label>
            <input
              id="edit-product-name"
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
              className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="edit-category" className="block text-xs font-medium text-foreground">
              Category
            </label>
            <input
              id="edit-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="edit-label" className="block text-xs font-medium text-foreground">
              Variant label
            </label>
            <input
              id="edit-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="edit-sku" className="block text-xs font-medium text-foreground">
              SKU
            </label>
            <input
              id="edit-sku"
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 font-mono text-sm"
            />
          </div>

          <div>
            <label htmlFor="edit-price" className="block text-xs font-medium text-foreground">
              Selling price ({currencyCode})
            </label>
            <input
              id="edit-price"
              value={priceInput}
              onChange={(e) => setPriceInput(e.target.value)}
              className="tabular-nums mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="edit-low-stock" className="block text-xs font-medium text-foreground">
              Low-stock threshold ({target.displayUnit})
            </label>
            <input
              id="edit-low-stock"
              value={lowStockInput}
              onChange={(e) => setLowStockInput(e.target.value)}
              className="tabular-nums mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="edit-barcode" className="block text-xs font-medium text-foreground">
              Barcode
            </label>
            <input
              id="edit-barcode"
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 font-mono text-sm"
            />
          </div>

          <div className="flex items-end pb-2">
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-foreground">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
                className="h-4 w-4 accent-foreground"
              />
              <span>Active for counter billing</span>
            </label>
          </div>
        </div>

        <div>
          <label htmlFor="edit-aliases" className="block text-xs font-medium text-foreground">
            Aliases (comma-separated)
          </label>
          <input
            id="edit-aliases"
            value={aliasesRaw}
            onChange={(e) => setAliasesRaw(e.target.value)}
            className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
          />
        </div>

        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <button
            type="button"
            onClick={onClose}
            className="min-h-10 rounded-control border border-control-border bg-surface px-4 text-sm font-medium hover:bg-surface-muted"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="min-h-10 rounded-control bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
          >
            {submitting ? "Saving…" : "Save changes"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function StockAdjustmentModal({
  item,
  storeId,
  onClose,
  onSuccess,
}: {
  item: InventoryListItem | null;
  storeId: string;
  onClose: () => void;
  onSuccess: (msg: string) => Promise<void>;
}) {
  const [mode, setMode] = useState<"receive" | "remove" | "correct">("receive");
  const [unit, setUnit] = useState(item?.displayUnit ?? "piece");
  const [qtyInput, setQtyInput] = useState("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!item) return null;
  const target = item;
  const compatible = compatibleUnitsForDimension(target.dimension, target.displayUnit);

  const parsedQty = parseUnitToBase(qtyInput, unit, mode === "correct");
  const signedDelta =
    parsedQty === null
      ? null
      : mode === "receive"
        ? Math.abs(parsedQty)
        : mode === "remove"
          ? -Math.abs(parsedQty)
          : parsedQty;
  const projectedBalance = signedDelta !== null ? target.stockQty + signedDelta : null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);

    if (signedDelta === null || signedDelta === 0) {
      setErr("Enter a valid non-zero quantity in the selected unit.");
      return;
    }
    if (projectedBalance !== null && projectedBalance < 0) {
      setErr("Stock adjustment cannot reduce balance below zero.");
      return;
    }
    if (!reason.trim()) {
      setErr("An adjustment reason is required for the audit log.");
      return;
    }
    if (!confirmed) {
      setErr("Confirm the projected stock change before saving.");
      return;
    }

    setSubmitting(true);
    try {
      const requestKey = crypto.randomUUID();
      await managementApi.adjustStock(storeId, target.variantId, {
        requestKey,
        deltaQty: signedDelta,
        reason: reason.trim(),
        confirmed: true,
      });
      await onSuccess(`Adjusted stock for ${target.label} cleanly.`);
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Could not record stock adjustment.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ModalShell
      open={Boolean(item)}
      title={`Adjust stock · ${target.label}`}
      subtitle={`Current stock: ${formatBasisQuantity(target.stockQty, target.dimension, target.displayUnit)} (${target.sku})`}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {err && <ErrorBanner title="Stock adjustment blocked" message={err} />}

        <div className="grid grid-cols-3 gap-1.5 rounded-control border border-border bg-surface-muted p-1">
          {[
            { id: "receive" as const, label: "Stock received (+)" },
            { id: "remove" as const, label: "Stock removed (-)" },
            { id: "correct" as const, label: "Correction (+/-)" },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setMode(opt.id);
                setConfirmed(false);
              }}
              className={`min-h-9 rounded-[6px] px-2 text-xs font-medium ${
                mode === opt.id ? "bg-surface text-foreground shadow-2xs" : "text-muted-foreground"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="adj-qty" className="block text-xs font-medium text-foreground">
              {mode === "correct" ? "Signed adjustment *" : "Quantity *"}
            </label>
            <input
              id="adj-qty"
              value={qtyInput}
              onChange={(e) => {
                setQtyInput(e.target.value);
                setConfirmed(false);
              }}
              placeholder={mode === "correct" ? "e.g. -2 or +5" : "e.g. 5"}
              className="tabular-nums mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="adj-unit" className="block text-xs font-medium text-foreground">
              Unit *
            </label>
            <select
              id="adj-unit"
              value={unit}
              onChange={(e) => {
                setUnit(e.target.value);
                setConfirmed(false);
              }}
              className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
            >
              {compatible.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="adj-reason" className="block text-xs font-medium text-foreground">
            Adjustment reason *
          </label>
          <input
            id="adj-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Morning fresh batch, Spoilage write-off, Physical count"
            className="mt-1 min-h-10 w-full rounded-control border border-control-border bg-surface px-3 text-sm"
          />
        </div>

        <div className="rounded-control border border-border bg-surface-muted p-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Current balance</span>
            <span className="tabular-nums font-medium text-foreground">
              {formatBasisQuantity(target.stockQty, target.dimension, target.displayUnit)}
            </span>
          </div>
          <div className="mt-1 flex items-center justify-between">
            <span className="text-muted-foreground">Projected new stock</span>
            <span
              className={`tabular-nums font-semibold ${
                projectedBalance !== null && projectedBalance < 0
                  ? "text-danger"
                  : "text-foreground"
              }`}
            >
              {projectedBalance === null
                ? "—"
                : formatBasisQuantity(Math.max(0, projectedBalance), target.dimension, target.displayUnit)}
              {projectedBalance !== null && projectedBalance < 0 ? " (Invalid: < 0)" : ""}
            </span>
          </div>
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
            className="h-4 w-4 accent-foreground"
          />
          <span>I confirm this inventory adjustment and audit reason</span>
        </label>

        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <button
            type="button"
            onClick={onClose}
            className="min-h-10 rounded-control border border-control-border bg-surface px-4 text-sm font-medium hover:bg-surface-muted"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !confirmed}
            className="min-h-10 rounded-control bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
          >
            {submitting ? "Recording…" : "Confirm adjustment"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function VariantDetailsDrawer({
  details,
  loading,
  error,
  currencyCode,
  currencyScale,
  locale,
  onClose,
}: {
  details: VariantDetailsSnapshot | null;
  loading: boolean;
  error: string | null;
  currencyCode: string;
  currencyScale: number;
  locale: string;
  onClose: () => void;
}) {
  const open = Boolean(details) || loading || Boolean(error);
  return (
    <DrawerShell
      open={open}
      title={details?.item.label ?? "Product details"}
      subtitle={details ? `SKU ${details.item.sku} · ${details.item.dimension}` : undefined}
      onClose={onClose}
    >
      {error && <ErrorBanner title="Unable to load details" message={error} />}
      {loading && !details ? (
        <div className="space-y-3">
          <div className="h-24 animate-pulse rounded-card bg-surface-muted" />
          <div className="h-40 animate-pulse rounded-card bg-surface-muted" />
        </div>
      ) : (
        details && (
          <div className="space-y-5 text-sm">
            <div className="grid grid-cols-2 gap-3 rounded-card border border-border bg-surface-muted p-4 text-xs">
              <div>
                <p className="text-muted-foreground">Product family</p>
                <p className="mt-0.5 font-semibold text-foreground">{details.item.name}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Selling price</p>
                <p className="tabular-nums mt-0.5 font-semibold text-foreground">
                  {formatRateBasis(
                    details.item.rateMinor,
                    details.item.priceBasisQty,
                    details.item.dimension,
                    details.item.displayUnit,
                    currencyCode,
                    currencyScale,
                    locale,
                  )}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Available stock</p>
                <p className="tabular-nums mt-0.5 font-semibold text-foreground">
                  {formatBasisQuantity(
                    details.item.stockQty,
                    details.item.dimension,
                    details.item.displayUnit,
                  )}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Barcode / Status</p>
                <p className="mt-0.5 font-medium text-foreground">
                  {details.item.barcode ?? "No barcode"} · {details.item.active ? "Active" : "Inactive"}
                </p>
              </div>
            </div>

            {details.item.aliases.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Search &amp; voice aliases
                </h4>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {details.item.aliases.map((a, idx) => (
                    <span
                      key={`${a.alias}-${idx}`}
                      className="rounded-control border border-border bg-surface-muted px-2 py-0.5 text-xs text-foreground"
                    >
                      {a.alias}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Recent inventory movements ({details.movements.length})
              </h4>
              {details.movements.length === 0 ? (
                <p className="mt-2 text-xs text-muted-foreground">No movements recorded yet.</p>
              ) : (
                <ul className="mt-2 divide-y divide-border rounded-card border border-border">
                  {details.movements.map((m) => (
                    <li key={m.id} className="flex items-start justify-between gap-3 px-3 py-2.5 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-foreground">
                          {m.kind}{" "}
                          <span
                            className={`tabular-nums ${
                              m.deltaQty >= 0 ? "text-success" : "text-danger"
                            }`}
                          >
                            {m.deltaQty >= 0 ? "+" : ""}
                            {formatBasisQuantity(
                              Math.abs(m.deltaQty),
                              details.item.dimension,
                              details.item.displayUnit,
                            )}
                          </span>
                        </p>
                        {m.reason && <p className="text-muted-foreground">{m.reason}</p>}
                        <p className="text-[11px] text-muted-foreground">
                          {new Intl.DateTimeFormat(locale, {
                            dateStyle: "short",
                            timeStyle: "short",
                          }).format(new Date(m.createdAt))}
                        </p>
                      </div>
                      <span className="tabular-nums shrink-0 font-medium text-foreground">
                        Bal:{" "}
                        {formatBasisQuantity(
                          m.balanceAfter,
                          details.item.dimension,
                          details.item.displayUnit,
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )
      )}
    </DrawerShell>
  );
}

export type _UnusedInventoryTypes = InventoryOverview;
