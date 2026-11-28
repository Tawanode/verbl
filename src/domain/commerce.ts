import { z } from "zod";

export const MAX_QTY = 1_000_000_000;
export const MAX_MONEY = 1_000_000_000_000;

export class CommerceError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "CommerceError";
    this.status = status;
    this.code = code;
  }
}

const positiveInteger = z.number().int().positive();
const unit = z.string().min(1).max(24);
export const quantitySchema = z.union([
  z.strictObject({
    value: z.union([
      positiveInteger,
      z
        .string()
        .max(48)
        .regex(/^\d+(?:\.\d+)?$/),
    ]),
    unit,
  }),
  z.strictObject({ numerator: positiveInteger, denominator: positiveInteger, unit }),
]);
export type Quantity = z.infer<typeof quantitySchema>;

const units = {
  piece: ["COUNT", 1],
  packet: ["COUNT", 1],
  box: ["COUNT", 1],
  g: ["MASS", 1],
  kg: ["MASS", 1000],
  mL: ["VOLUME", 1],
  L: ["VOLUME", 1000],
  cm: ["LENGTH", 1],
  m: ["LENGTH", 100],
} as const;
const names = new Map<string, keyof typeof units>([
  ["piece", "piece"],
  ["pieces", "piece"],
  ["packet", "packet"],
  ["packets", "packet"],
  ["box", "box"],
  ["boxes", "box"],
  ["g", "g"],
  ["gram", "g"],
  ["grams", "g"],
  ["kg", "kg"],
  ["kilogram", "kg"],
  ["kilograms", "kg"],
  ["ml", "mL"],
  ["millilitre", "mL"],
  ["millilitres", "mL"],
  ["l", "L"],
  ["litre", "L"],
  ["litres", "L"],
  ["cm", "cm"],
  ["centimetre", "cm"],
  ["centimetres", "cm"],
  ["m", "m"],
  ["metre", "m"],
  ["metres", "m"],
]);

export function validateBasis(dimension: string, displayUnit: string, basis: number) {
  const canonical = names.get(displayUnit.toLowerCase());
  if (
    !canonical ||
    canonical !== displayUnit ||
    units[canonical][0] !== dimension ||
    !Number.isSafeInteger(basis) ||
    basis < 1 ||
    basis > MAX_QTY ||
    (dimension === "COUNT" && basis !== 1)
  ) {
    throw new CommerceError(
      422,
      "INVALID_BASIS",
      "Select a compatible display unit and pricing basis for this variant.",
    );
  }
}

export function normalizeQuantity(
  dimension: string,
  input: Quantity,
  displayUnit?: string,
): number {
  const parsed = quantitySchema.safeParse(input);
  if (!parsed.success)
    throw new CommerceError(
      422,
      "INVALID_QUANTITY",
      "Use a positive decimal string or an exact fraction.",
    );
  const q = parsed.data;
  const canonical = names.get(q.unit.toLowerCase());
  if (
    !canonical ||
    units[canonical][0] !== dimension ||
    (dimension === "COUNT" && canonical !== "piece" && canonical !== displayUnit)
  ) {
    throw new CommerceError(422, "INVALID_UNIT", "Choose a unit configured for this variant.");
  }
  let numerator: bigint, denominator: bigint;
  if ("value" in q) {
    const [whole, decimals = ""] = String(q.value).split(".");
    numerator = BigInt(whole + decimals);
    denominator = 10n ** BigInt(decimals.length);
  } else {
    numerator = BigInt(q.numerator);
    denominator = BigInt(q.denominator);
  }
  const scaled = numerator * BigInt(units[canonical][1]);
  if (scaled <= 0n || scaled % denominator !== 0n || scaled > BigInt(MAX_QTY) * denominator) {
    throw new CommerceError(
      422,
      "INVALID_QUANTITY",
      "Quantity must resolve to whole base units within the supported range.",
    );
  }
  return Number(scaled / denominator);
}

export function checkedMoney(value: bigint): number {
  if (value < 0n || value > BigInt(MAX_MONEY)) {
    throw new CommerceError(
      422,
      "MONEY_OUT_OF_RANGE",
      "Amount exceeds the supported monetary range.",
    );
  }
  return Number(value);
}

export function lineTotal(qtyBase: number, rateMinor: number, priceBasisQty: number): number {
  for (const qty of [qtyBase, priceBasisQty]) {
    if (!Number.isSafeInteger(qty) || qty < 1 || qty > MAX_QTY)
      throw new CommerceError(422, "INVALID_QUANTITY", "Invalid quantity or pricing basis.");
  }
  if (!Number.isSafeInteger(rateMinor) || rateMinor < 0 || rateMinor > MAX_MONEY)
    throw new CommerceError(422, "INVALID_RATE", "Invalid catalogue rate.");
  const divisor = BigInt(priceBasisQty);
  return checkedMoney((2n * BigInt(qtyBase) * BigInt(rateMinor) + divisor) / (2n * divisor));
}

export function sumMoney(values: readonly number[]): number {
  let total = 0n;
  for (const amount of values) {
    if (!Number.isSafeInteger(amount) || amount < 0)
      throw new CommerceError(422, "INVALID_AMOUNT", "Expected a nonnegative integer amount.");
    total += BigInt(amount);
  }
  return checkedMoney(total);
}

export function formatMoney(
  amountMinor: number,
  code: string,
  scale: number,
  locale: string,
): string {
  sumMoney([amountMinor]);
  if (!Number.isInteger(scale) || scale < 0 || scale > 3 || !/^[A-Z]{3}$/.test(code))
    throw new CommerceError(422, "INVALID_CURRENCY", "Invalid store currency configuration.");
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: code,
    minimumFractionDigits: scale,
    maximumFractionDigits: scale,
  }).format(amountMinor / 10 ** scale);
}
