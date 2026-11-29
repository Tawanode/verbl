export function formatMinorCurrency(
  amountMinor: number | null,
  currencyCode: string,
  currencyScale: number,
  locale: string,
): string {
  if (amountMinor === null) return "—";
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: currencyCode,
      minimumFractionDigits: currencyScale,
      maximumFractionDigits: currencyScale,
    }).format(amountMinor / 10 ** currencyScale);
  } catch {
    return `${currencyCode} ${(amountMinor / 10 ** currencyScale).toFixed(currencyScale)}`;
  }
}

export function formatBasisQuantity(qtyBase: number, dimension: string, displayUnit: string): string {
  switch (dimension) {
    case "MASS":
      return qtyBase >= 1000 && qtyBase % 10 === 0
        ? `${Number((qtyBase / 1000).toFixed(3))} kg`
        : `${qtyBase} g`;
    case "VOLUME":
      return qtyBase >= 1000 && qtyBase % 10 === 0
        ? `${Number((qtyBase / 1000).toFixed(3))} L`
        : `${qtyBase} mL`;
    case "LENGTH":
      return qtyBase >= 100 && qtyBase % 10 === 0
        ? `${Number((qtyBase / 100).toFixed(2))} m`
        : `${qtyBase} cm`;
    default:
      return `${qtyBase} ${displayUnit}${qtyBase === 1 || displayUnit.endsWith("s") ? "" : "s"}`;
  }
}

export function formatRateBasis(
  rateMinor: number,
  priceBasisQty: number,
  dimension: string,
  displayUnit: string,
  currencyCode: string,
  currencyScale: number,
  locale: string,
): string {
  const money = formatMinorCurrency(rateMinor, currencyCode, currencyScale, locale);
  if (dimension === "COUNT") return `${money} / ${displayUnit}`;
  const basisLabel = formatBasisQuantity(priceBasisQty, dimension, displayUnit);
  return `${money} / ${basisLabel}`;
}

export function compatibleUnitsForDimension(dimension: string, displayUnit: string): string[] {
  switch (dimension) {
    case "MASS":
      return ["g", "kg"];
    case "VOLUME":
      return ["mL", "L"];
    case "LENGTH":
      return ["cm", "m"];
    default:
      return displayUnit === "piece" ? ["piece"] : [displayUnit, "piece"];
  }
}

export function toEditableUnitValue(
  qtyBase: number,
  dimension: string,
  preferredUnit: string,
): string {
  if (dimension === "MASS" && preferredUnit === "kg") return String(qtyBase / 1000);
  if (dimension === "VOLUME" && preferredUnit === "L") return String(qtyBase / 1000);
  if (dimension === "LENGTH" && preferredUnit === "m") return String(qtyBase / 100);
  return String(qtyBase);
}
