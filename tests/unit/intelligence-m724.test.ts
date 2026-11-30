import { describe, expect, it } from "vitest";
import {
  describeCheckoutCommandIntent,
  parseCheckoutVoiceCommand,
} from "@/intelligence/checkout-commands";
import { parseTranscript } from "@/intelligence/parser";

describe("M7.2.4 unit tests: multilingual math transformation, total queries & checkout normalization", () => {
  it("parses English and Devanagari-English half scaling commands as relative transformations without converting to '0.5'", () => {
    const setHalfVariants = [
      "मेक द काजू कतली हाफ",
      "Make the Kaju Katli half",
      "Make Kaju Katli half",
      "काजू कतली का आधा कर दो",
      "Kaju Katli half kar do",
    ];
    for (const phrase of setHalfVariants) {
      const parsed = parseTranscript(phrase);
      expect(parsed.tooManyClauses, phrase).toBe(false);
      expect(parsed.normalizedText, phrase).not.toContain("0.5");
      expect(parsed.clauses[0], phrase).toMatchObject({
        kind: "SET_QUANTITY",
        halfOfCurrent: true,
        scaleMultiplier: { numerator: 1, denominator: 2 },
      });
    }

    const reduceHalf = parseTranscript("Reduce Kaju Katli to half");
    expect(reduceHalf.normalizedText).not.toContain("0.5");
    expect(reduceHalf.clauses[0]).toMatchObject({
      kind: "DECREMENT_QUANTITY",
      phrase: "kaju katli",
      fractionOfCurrent: { numerator: 1, denominator: 2 },
    });

    // Double scaling & explicit fractional additions preserved cleanly
    expect(parseTranscript("Make Kaju Katli double").clauses[0]).toMatchObject({
      kind: "SET_QUANTITY",
      scaleMultiplier: { numerator: 2, denominator: 1 },
    });
    expect(parseTranscript("half kg kaju katli").clauses[0]).toMatchObject({
      kind: "ADD_ITEM",
      unit: "kg",
      quantity: { ok: true, value: { numerator: 1, denominator: 2 } },
    });
    // Contextual Hindi "इस" is NEVER globally rewritten to "is"
    expect(parseTranscript("इस समोसे को हटा दो").clauses[0]).toMatchObject({
      kind: "REMOVE_ITEM",
      contextualRef: "pronoun_it",
    });
  });

  it("recognizes English, Devanagari-English, and Hindi read-only cart total queries", () => {
    const queries = [
      "What is the total?",
      "What's the total?",
      "Tell me the total.",
      "Total amount?",
      "व्हाट इस द टोटल",
      "व्हाट इज द टोटल",
      "टोटल कितना है?",
      "कितने पैसे हुए?",
    ];
    for (const q of queries) {
      const parsed = parseTranscript(q);
      expect(parsed.clauses, q).toHaveLength(1);
      expect(parsed.clauses[0], q).toMatchObject({
        kind: "QUERY_CART",
        queryType: "total",
      });
    }
  });

  it("handles cross-script checkout commands safely, rejecting ambiguous 'कैश पेमेंट हाँ कर दो'", () => {
    expect(parseCheckoutVoiceCommand("कंफर्म सेल")).toEqual({ kind: "CONFIRM_SALE" });
    expect(parseCheckoutVoiceCommand("कन्फर्म सेल")).toEqual({ kind: "CONFIRM_SALE" });
    expect(parseCheckoutVoiceCommand("Finalize the bill")).toEqual({ kind: "CONFIRM_SALE" });
    expect(parseCheckoutVoiceCommand("बिल कन्फर्म कर दो")).toEqual({ kind: "CONFIRM_SALE" });
    expect(parseCheckoutVoiceCommand("बिक्री पूरी कर दो")).toEqual({ kind: "CONFIRM_SALE" });

    // Failure D: ambiguous mixed settlement + affirmative must NOT acknowledge payment or confirm
    expect(parseCheckoutVoiceCommand("कैश पेमेंट हाँ कर दो")).toEqual({
      kind: "AMBIGUOUS_SETTLEMENT_ACK",
      method: "CASH",
    });
    expect(parseCheckoutVoiceCommand("cash payment ok")).toEqual({
      kind: "AMBIGUOUS_SETTLEMENT_ACK",
      method: "CASH",
    });

    // Generic affirmatives never confirm
    for (const g of ["yes", "okay", "हाँ", "ठीक है"]) {
      expect(parseCheckoutVoiceCommand(g), g).toEqual({ kind: "GENERIC_AFFIRMATIVE" });
    }

    // Settlement selection
    expect(parseCheckoutVoiceCommand("कैश पेमेंट")).toEqual({ kind: "SELECT_SETTLEMENT", method: "CASH" });
    expect(parseCheckoutVoiceCommand("नकद भुगतान")).toEqual({ kind: "SELECT_SETTLEMENT", method: "CASH" });
    expect(parseCheckoutVoiceCommand("Payment by UPI")).toEqual({ kind: "SELECT_SETTLEMENT", method: "DIGITAL" });
    expect(parseCheckoutVoiceCommand("डिजिटल पेमेंट")).toEqual({ kind: "SELECT_SETTLEMENT", method: "DIGITAL" });
    expect(parseCheckoutVoiceCommand("Put it on credit")).toEqual({ kind: "SELECT_SETTLEMENT", method: "CREDIT" });

    // Unambiguous payment acknowledgements (method-aware)
    expect(parseCheckoutVoiceCommand("Payment received")).toEqual({ kind: "ACKNOWLEDGE_PAYMENT" });
    expect(parseCheckoutVoiceCommand("पेमेंट रिसीव्ड")).toEqual({ kind: "ACKNOWLEDGE_PAYMENT" });
    expect(parseCheckoutVoiceCommand("पेमेंट मिल गई है")).toEqual({ kind: "ACKNOWLEDGE_PAYMENT" });
    expect(parseCheckoutVoiceCommand("पैसे मिल गए हैं")).toEqual({ kind: "ACKNOWLEDGE_PAYMENT" });
    expect(parseCheckoutVoiceCommand("कैश मिल गया है")).toEqual({
      kind: "ACKNOWLEDGE_PAYMENT",
      explicitMethod: "CASH",
    });
    expect(parseCheckoutVoiceCommand("Cash received")).toEqual({
      kind: "ACKNOWLEDGE_PAYMENT",
      explicitMethod: "CASH",
    });
    expect(parseCheckoutVoiceCommand("UPI payment received")).toEqual({
      kind: "ACKNOWLEDGE_PAYMENT",
      explicitMethod: "DIGITAL",
    });
    expect(parseCheckoutVoiceCommand("यूपीआई का भुगतान मिल गया है")).toEqual({
      kind: "ACKNOWLEDGE_PAYMENT",
      explicitMethod: "DIGITAL",
    });

    // Customer name preservation
    expect(parseCheckoutVoiceCommand("कस्टमर नेम राहुल शर्मा")).toEqual({
      kind: "SELECT_CUSTOMER",
      query: "राहुल शर्मा",
    });
    expect(parseCheckoutVoiceCommand("राहुल शर्मा के नाम से बिल बनाओ")).toEqual({
      kind: "SELECT_CUSTOMER",
      query: "राहुल शर्मा",
    });
    expect(parseCheckoutVoiceCommand("Customer ka naam Rahul Sharma hai")).toEqual({
      kind: "SELECT_CUSTOMER",
      query: "rahul sharma",
    });

    expect(describeCheckoutCommandIntent({ kind: "CONFIRM_SALE" })).toBe("Explicit sale confirmation");
  });

  it("never derives sale confirmation, payment receipt, or customer creation from explicit negative instructions", () => {
    const forbidden = [
      "CONFIRM_SALE",
      "ACKNOWLEDGE_PAYMENT",
      "AMBIGUOUS_SETTLEMENT_ACK",
      "CONFIRM_CREATE_CUSTOMER",
    ];
    const negatives = [
      "Do not confirm the sale.",
      "Don't confirm the sale",
      "Payment has not been received.",
      "पेमेंट नहीं मिली है।",
      "बिल कन्फर्म मत करो।",
      "सेल कन्फर्म मत करो",
    ];
    for (const phrase of negatives) {
      const cmd = parseCheckoutVoiceCommand(phrase);
      expect(forbidden, phrase).not.toContain(cmd.kind);
      expect(cmd.kind, phrase).toBe("REVOKE_PAYMENT_OR_CONFIRMATION");
    }

    // "Do not confirm" wording must also stay inert while awaiting customer-creation confirmation
    for (const phrase of negatives) {
      const cmd = parseCheckoutVoiceCommand(phrase, { awaitingCustomerCreationConfirmation: true });
      expect(forbidden, phrase).not.toContain(cmd.kind);
      expect(cmd.kind, phrase).toBe("REVOKE_PAYMENT_OR_CONFIRMATION");
    }
  });
});
