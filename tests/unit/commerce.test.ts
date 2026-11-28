import { describe, expect, it } from "vitest";
import {
  formatMoney,
  lineTotal,
  MAX_MONEY,
  MAX_QTY,
  normalizeQuantity,
  sumMoney,
} from "../../src/domain/commerce";
import { businessDay } from "../../src/domain/business-day";

describe("M2 exact quantities and minor-unit pricing", () => {
  it.each([
    ["COUNT", "6", "pieces", 6, 1500, 1, 9000],
    ["MASS", "0.75", "kg", 750, 100000, 1000, 75000],
    ["MASS", "0.5", "kilograms", 500, 40000, 1000, 20000],
    ["VOLUME", "1.5", "litres", 1500, 10000, 1000, 15000],
    ["LENGTH", "2.5", "m", 250, 25000, 100, 62500],
  ] as const)(
    "%s converts %s %s and prices its basis",
    (dimension, value, unit, base, rate, basis, expected) => {
      expect(normalizeQuantity(dimension, { value, unit })).toBe(base);
      expect(lineTotal(base, rate, basis)).toBe(expected);
    },
  );
  it("converts rational measurements exactly and rejects residual base fractions", () => {
    expect(normalizeQuantity("MASS", { numerator: 3, denominator: 4, unit: "kg" })).toBe(750);
    expect(() =>
      normalizeQuantity("VOLUME", { numerator: 1, denominator: 3, unit: "L" }),
    ).toThrow();
    expect(normalizeQuantity("COUNT", { value: 2, unit: "packets" }, "packet")).toBe(2);
    expect(() => normalizeQuantity("COUNT", { value: 2, unit: "boxes" }, "packet")).toThrow();
  });
  it.each([
    "1.5",
    "-1",
    "0",
    "NaN",
    "Infinity",
    "",
    "2e2",
    "1/3",
    "12garbage",
    "1.",
    "1000000001",
    "0.0000000000000001",
  ])("rejects malformed, fractional or out-of-range count %j", (value) => {
    expect(() => normalizeQuantity("COUNT", { value, unit: "piece" })).toThrow();
  });
  it("rejects incompatible dimensions, unconfigured units and unsafe intermediates at the boundary", () => {
    expect(() => normalizeQuantity("LENGTH", { value: 1, unit: "L" })).toThrow();
    expect(() => normalizeQuantity("MASS", { value: 1, unit: "tonne" })).toThrow();
    expect(() => normalizeQuantity("COUNT", { value: Infinity, unit: "piece" })).toThrow();
    expect(lineTotal(MAX_QTY, MAX_MONEY, MAX_QTY)).toBe(MAX_MONEY);
    for (const [qty, rate, basis] of [
      [MAX_QTY, MAX_MONEY, 1],
      [1, -1, 2],
      [1, 10, 0],
      [1, NaN, 10],
      [MAX_QTY + 1, 1, 1],
    ])
      expect(() => lineTotal(qty, rate, basis)).toThrow();
    expect(() => sumMoney([MAX_MONEY, 1])).toThrow();
  });
  it("DB04 rounds each line half up before summing", () => {
    const lines = [333, 500, 5].map((qty) => lineTotal(qty, 100, 1000));
    expect(lines).toEqual([33, 50, 1]);
    expect(sumMoney(lines)).toBe(84);
    expect(lineTotal(1, 0, 1)).toBe(0);
  });
  it("X63 formats configured minor-unit scale for non-INR stores", () => {
    expect(formatMoney(12345, "USD", 2, "en-US")).toBe("$123.45");
    expect(formatMoney(12345, "JPY", 0, "en-US")).toBe("¥12,345");
    expect(formatMoney(12345, "KWD", 3, "en-US")).toContain("12.345");
  });
  it("uses local midnights through DST and rejects impossible calendar dates", () => {
    const spring = businessDay("America/New_York", "2025-03-09");
    expect(spring.end - spring.start).toBe(23 * 3600000);
    expect(new Date(spring.start).toISOString()).toBe("2025-03-09T05:00:00.000Z");
    expect(() => businessDay("UTC", "2026-02-29")).toThrow();
  });
});
