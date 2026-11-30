import { describe, expect, it } from "vitest";
import type { CustomerRecord } from "@/features/counter/api-client";
import {
  matchCustomerForCheckout,
  parseCheckoutVoiceCommand,
} from "@/intelligence/checkout-commands";
import { parseTranscript } from "@/intelligence/parser";
import { repairSpeechTranscript } from "@/intelligence/transcript-repair";

describe("M7.2.3 unit tests: B1/B2/B3 parser & transcript repair", () => {
  it("B1: handles 'एड 1 क काजू कतली' and 'एड 1 क का काजू कतली एंड थ्री समोसा' without inventing UNKNOWN_PRODUCT 'क'", () => {
    const single = parseTranscript("एड 1 क काजू कतली");
    expect(single.tooManyClauses).toBe(false);
    expect(single.clauses).toHaveLength(1);
    expect(single.clauses[0]).toMatchObject({
      kind: "ADD_ITEM",
      phrase: "काजू कतली",
      quantity: { ok: true, value: { numerator: 1, denominator: 1 } },
      unit: undefined,
      unresolvedUnitToken: "क",
    });

    const multi = parseTranscript("एड 1 क का काजू कतली एंड थ्री समोसा");
    expect(multi.tooManyClauses).toBe(false);
    expect(multi.clauses).toHaveLength(2);
    expect(multi.clauses[0]).toMatchObject({
      kind: "ADD_ITEM",
      phrase: "काजू कतली",
      quantity: { ok: true, value: { numerator: 1, denominator: 1 } },
      unit: undefined,
      unresolvedUnitToken: "क",
    });
    expect(multi.clauses[1]).toMatchObject({
      kind: "ADD_ITEM",
      phrase: "समोसा",
      quantity: { ok: true, value: { numerator: 3, denominator: 1 } },
    });
  });

  it("B2: repairs unambiguous '7:45 सौ' -> 775, marks '7:45 ग्राम' uncertain, and preserves unrelated clock times", () => {
    const remove775 = repairSpeechTranscript("7:45 सौ ग्राम काजू कतली निकाल दो", [
      "7:45",
      "सौ",
      "ग्राम",
      "काजू",
      "कतली",
      "निकाल",
      "दो",
    ]);
    expect(remove775.repairedTokens).toContain("775");
    expect(Object.keys(remove775.uncertainByMarker)).toHaveLength(0);

    const parsed775 = parseTranscript("7:45 सौ ग्राम काजू कतली निकाल दो");
    expect(parsed775.clauses[0]).toMatchObject({
      kind: "DECREMENT_QUANTITY",
      phrase: "काजू कतली",
      quantity: { ok: true, value: { numerator: 775, denominator: 1 } },
      unit: "g",
    });

    const ambiguous = repairSpeechTranscript("7:45 ग्राम काजू कतली निकाल दो", [
      "7:45",
      "ग्राम",
      "काजू",
      "कतली",
      "निकाल",
      "दो",
    ]);
    const markers = Object.values(ambiguous.uncertainByMarker);
    expect(markers).toHaveLength(1);
    expect(markers[0]).toMatchObject({
      kind: "time_format",
      rawToken: "7:45",
      reasonCode: "UNCERTAIN_NUMBER",
    });
    expect(markers[0].candidates.map((c) => c.quantity)).toEqual([775, 7.75]);

    const savaa = repairSpeechTranscript("7:15 सौ ग्राम काजू कतली डाल दो", [
      "7:15",
      "सौ",
      "ग्राम",
      "काजू",
      "कतली",
      "डाल",
      "दो",
    ]);
    expect(savaa.repairedTokens).toContain("725");

    const clockTime = repairSpeechTranscript("at 7:45 open counter", ["at", "7:45", "open", "counter"]);
    expect(clockTime.repairedTokens).toEqual(["at", "7:45", "open", "counter"]);
    expect(Object.keys(clockTime.uncertainByMarker)).toHaveLength(0);

    const bajeTime = repairSpeechTranscript("7:45 बजे दुकान बंद करो", ["7:45", "बजे", "दुकान", "बंद", "करो"]);
    expect(bajeTime.repairedTokens).toEqual(["7:45", "बजे", "दुकान", "बंद", "करो"]);
    expect(Object.keys(bajeTime.uncertainByMarker)).toHaveLength(0);
  });

  it("B3: supports natural undo phrases while preserving genuine 'कम' decrement commands", () => {
    expect(parseTranscript("पिछला कम वापस कर दो").clauses[0]?.kind).toBe("UNDO");
    expect(parseTranscript("पिछला कम वापस करो").clauses[0]?.kind).toBe("UNDO");
    expect(parseTranscript("पिछला चेंज वापस कर दो").clauses[0]?.kind).toBe("UNDO");
    expect(parseTranscript("अनडू कर दो").clauses[0]?.kind).toBe("UNDO");

    const decrement = parseTranscript("दो समोसे कम कर दो").clauses[0];
    expect(decrement).toMatchObject({
      kind: "DECREMENT_QUANTITY",
      phrase: "समोसे",
      quantity: { ok: true, value: { numerator: 2, denominator: 1 } },
    });
  });

  it("Phase C: parses targeted vs batch pending dismissal separately from confirmed REMOVE_ITEM", () => {
    expect(parseTranscript("डिस्कार्ड अननोन प्रोडक्ट्स").clauses[0]).toMatchObject({
      kind: "DISCARD_PENDING",
      discardAll: true,
    });
    expect(parseTranscript("जो सामान समझ नहीं आया उसे हटा दो").clauses[0]).toMatchObject({
      kind: "DISCARD_PENDING",
      discardAll: true,
    });

    const targeted = parseTranscript("पेंडिंग ब्रेड हटाओ").clauses[0];
    expect(targeted).toMatchObject({
      kind: "DISCARD_PENDING",
      phrase: "ब्रेड",
    });
    expect("discardAll" in targeted ? targeted.discardAll : undefined).toBeFalsy();

    const single = parseTranscript("इस पेंडिंग आइटम को हटाओ").clauses[0];
    expect(single.kind).toBe("DISCARD_PENDING");
    expect("discardAll" in single ? single.discardAll : undefined).toBeFalsy();

    // Confirmed item removal must remain REMOVE_ITEM
    expect(parseTranscript("काजू कतली हटा दो").clauses[0]?.kind).toBe("REMOVE_ITEM");
  });
});

describe("M7.2.3 unit tests: checkout command parser & customer matching", () => {
  const customers: CustomerRecord[] = [
    {
      id: "cust-1",
      store_id: "sweets",
      name: "Ananya Verma",
      phone: "9811100011",
      active: 1,
      created_at: 1,
      updated_at: 1,
    },
    {
      id: "cust-2",
      store_id: "sweets",
      name: "Ravi Kumar",
      phone: "9811100022",
      active: 1,
      created_at: 1,
      updated_at: 1,
    },
    {
      id: "cust-3",
      store_id: "sweets",
      name: "Ravi Sharma",
      phone: "9811100033",
      active: 1,
      created_at: 1,
      updated_at: 1,
    },
  ];

  it("distinguishes explicit final sale confirmation from generic affirmatives", () => {
    expect(parseCheckoutVoiceCommand("Confirm sale")).toEqual({ kind: "CONFIRM_SALE" });
    expect(parseCheckoutVoiceCommand("बिल कन्फर्म कर दो")).toEqual({ kind: "CONFIRM_SALE" });
    expect(parseCheckoutVoiceCommand("बिक्री पूरी कर दो")).toEqual({ kind: "CONFIRM_SALE" });

    expect(parseCheckoutVoiceCommand("yes")).toEqual({ kind: "GENERIC_AFFIRMATIVE" });
    expect(parseCheckoutVoiceCommand("ok")).toEqual({ kind: "GENERIC_AFFIRMATIVE" });
    expect(parseCheckoutVoiceCommand("हाँ")).toEqual({ kind: "GENERIC_AFFIRMATIVE" });
  });

  it("handles settlement methods, payment acknowledgement, walk-in, back to cart, and checkout item-edit rejection", () => {
    expect(parseCheckoutVoiceCommand("Cash payment")).toEqual({
      kind: "SELECT_SETTLEMENT",
      method: "CASH",
    });
    expect(parseCheckoutVoiceCommand("UPI se payment hai")).toEqual({
      kind: "SELECT_SETTLEMENT",
      method: "DIGITAL",
    });
    expect(parseCheckoutVoiceCommand("उधार में डाल दो")).toEqual({
      kind: "SELECT_SETTLEMENT",
      method: "CREDIT",
    });
    expect(parseCheckoutVoiceCommand("Payment received")).toEqual({
      kind: "ACKNOWLEDGE_PAYMENT",
    });
    expect(parseCheckoutVoiceCommand("पेमेंट मिल गया")).toEqual({
      kind: "ACKNOWLEDGE_PAYMENT",
    });
    expect(parseCheckoutVoiceCommand("Walk-in customer")).toEqual({
      kind: "SELECT_WALK_IN_CUSTOMER",
    });
    expect(parseCheckoutVoiceCommand("Back to cart")).toEqual({ kind: "RETURN_TO_CART" });
    expect(parseCheckoutVoiceCommand("कार्ट पर वापस चलो")).toEqual({ kind: "RETURN_TO_CART" });
    expect(parseCheckoutVoiceCommand("दो समोसे और डाल दो")).toEqual({
      kind: "CART_MUTATION_IN_CHECKOUT",
    });
    expect(parseCheckoutVoiceCommand("good morning everyone")).toEqual({ kind: "NO_ACTION" });
  });

  it("handles customer extraction, disambiguation picks, and explicit create-customer confirmation", () => {
    expect(parseCheckoutVoiceCommand("Customer name राहुल शर्मा")).toEqual({
      kind: "SELECT_CUSTOMER",
      query: "राहुल शर्मा",
    });
    expect(
      parseCheckoutVoiceCommand("Option 2", {
        customerCandidates: [customers[1], customers[2]],
      }),
    ).toEqual({ kind: "PICK_CUSTOMER_OPTION", optionNumber: 2 });

    expect(
      parseCheckoutVoiceCommand("Yes create", {
        awaitingCustomerCreationConfirmation: true,
      }),
    ).toEqual({ kind: "CONFIRM_CREATE_CUSTOMER" });

    expect(
      parseCheckoutVoiceCommand("No", {
        awaitingCustomerCreationConfirmation: true,
      }),
    ).toEqual({ kind: "CANCEL_CREATE_CUSTOMER" });
  });

  it("matches exact/cross-script customers, requires confirmation on near/ambiguous candidates, and returns clean UNKNOWN", () => {
    const exactSingleToken = matchCustomerForCheckout("अनन्या", customers);
    expect(exactSingleToken).toEqual({ kind: "EXACT", customer: customers[0] });

    const nearSpelling = matchCustomerForCheckout("अनन्या वर्मा", customers);
    expect(nearSpelling).toEqual({ kind: "AMBIGUOUS", candidates: [customers[0]] });

    const ambiguous = matchCustomerForCheckout("Ravi", customers);
    expect(ambiguous.kind).toBe("AMBIGUOUS");
    if (ambiguous.kind === "AMBIGUOUS") {
      expect(ambiguous.candidates.map((c) => c.id)).toEqual(["cust-2", "cust-3"]);
    }

    const unknown = matchCustomerForCheckout("rahul sharma", customers);
    expect(unknown).toEqual({ kind: "UNKNOWN", extractedName: "Rahul Sharma" });
  });
});
