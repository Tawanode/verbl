import { describe, expect, it } from "vitest";
import { parseDecimalToMinorUnits } from "@/features/shared/preferences";
import {
  assertValidLocale,
  assertValidTimezone,
  overviewPeriodSchema,
  transactionsQuerySchema,
  updateStoreSettingsRequest,
} from "@/application/management";

describe("M5 management contracts & money parsing", () => {
  it("parses exact decimal strings to minor integer units without floating-point drift", () => {
    expect(parseDecimalToMinorUnits("19.99", 2)).toBe(1999);
    expect(parseDecimalToMinorUnits("125.5", 2)).toBe(12550);
    expect(parseDecimalToMinorUnits("600", 2)).toBe(60000);
    expect(parseDecimalToMinorUnits("0", 2)).toBe(0);
    expect(parseDecimalToMinorUnits("12.345", 2)).toBeNull();
    expect(parseDecimalToMinorUnits("-10", 2)).toBeNull();
    expect(parseDecimalToMinorUnits("abc", 2)).toBeNull();
  });

  it("validates overview period, transaction filters, timezones, and locales", () => {
    expect(overviewPeriodSchema.parse("7d")).toBe("7d");
    expect(() => overviewPeriodSchema.parse("99d")).toThrow();

    const q = transactionsQuerySchema.parse({ settlementKind: "CREDIT", limit: 25, offset: 0 });
    expect(q.settlementKind).toBe("CREDIT");

    expect(() => assertValidTimezone("Asia/Kolkata")).not.toThrow();
    expect(() => assertValidTimezone("Mars/Olympus_Mons")).toThrow(/timezone/i);

    expect(() => assertValidLocale("hi-IN")).not.toThrow();
    expect(() => assertValidLocale("invalid_locale_tag_!!!")).toThrow(/locale/i);

    expect(() => updateStoreSettingsRequest.parse({})).toThrow();
    expect(updateStoreSettingsRequest.parse({ name: "My Counter" }).name).toBe("My Counter");
  });
});
