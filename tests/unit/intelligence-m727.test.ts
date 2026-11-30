import { describe, expect, it } from "vitest";
import type { CartSnapshot } from "@/application/cart";
import type { CatalogueEntry } from "@/application/repositories";
import { isLikelyIncompleteFragment } from "@/intelligence/alternatives";
import {
  doCustomerNamesMatch,
  parseCheckoutVoiceCommand,
} from "@/intelligence/checkout-commands";
import { formatCommandFeedback } from "@/intelligence/feedback";
import { parseTranscript } from "@/intelligence/parser";

const sampleCatalogue: CatalogueEntry[] = [
  {
    productId: "p-kaju",
    name: "Kaju Katli",
    variantId: "v-kaju",
    sku: "S01",
    label: "Kaju Katli",
    barcode: null,
    dimension: "MASS",
    displayUnit: "g",
    priceBasisQty: 1000,
    rateMinor: 100000,
    stockQty: 10000,
    revision: 1,
    lowStockQty: 1000,
    attributes: {},
    aliases: [{ alias: "काजू कतली", locale: "hi-IN" }],
  },
  {
    productId: "p-laddu",
    name: "Motichoor Laddu",
    variantId: "v-laddu",
    sku: "S02",
    label: "Motichoor Laddu",
    barcode: null,
    dimension: "MASS",
    displayUnit: "g",
    priceBasisQty: 1000,
    rateMinor: 40000,
    stockQty: 10000,
    revision: 1,
    lowStockQty: 1000,
    attributes: {},
    aliases: [{ alias: "मोतीचूर लड्डू", locale: "hi-IN" }],
  },
  {
    productId: "p-detergent",
    name: "Detergent packet",
    variantId: "v-detergent",
    sku: "G20",
    label: "Detergent packet",
    barcode: null,
    dimension: "COUNT",
    displayUnit: "packet",
    priceBasisQty: 1,
    rateMinor: 5000,
    stockQty: 50,
    revision: 1,
    lowStockQty: 5,
    attributes: {},
    aliases: [],
  },
];

const emptyCart: CartSnapshot = {
  id: "c1",
  customer_id: null,
  status: "OPEN",
  version: 0,
  currencyCode: "INR",
  currencyScale: 2,
  items: [],
  pending: [],
  totalMinor: 0,
};

describe("M7.2.7 unit tests: customer creation voice confirmation & negative safeguards", () => {
  it("parses English, Hindi, and Hinglish customer creation confirmations contextually", () => {
    const genericPhrases = [
      "Create a new customer.",
      "Create the customer",
      "Yes, create the customer",
      "Create it",
      "Go ahead and create it",
      "Confirm customer creation",
      "नया ग्राहक बना दो",
      "नया कस्टमर बना दो",
      "हाँ, नया ग्राहक जोड़ दो",
      "बना दो",
      "New customer bana do",
      "Customer create kar do",
      "Haan create kar do",
      "कस्टमर क्रिएट कर दो",
    ];
    for (const phrase of genericPhrases) {
      expect(
        parseCheckoutVoiceCommand(phrase, { awaitingCustomerCreationConfirmation: true }),
        phrase,
      ).toEqual({ kind: "CONFIRM_CREATE_CUSTOMER" });
    }

    expect(
      parseCheckoutVoiceCommand("Create Robin", { awaitingCustomerCreationConfirmation: true }),
    ).toEqual({ kind: "CONFIRM_CREATE_CUSTOMER", targetName: "Robin" });
    expect(
      parseCheckoutVoiceCommand("Add Robin as a customer", { awaitingCustomerCreationConfirmation: true }),
    ).toEqual({ kind: "CONFIRM_CREATE_CUSTOMER", targetName: "Robin" });
    expect(
      parseCheckoutVoiceCommand("रॉबिन के नाम से ग्राहक बना दो", { awaitingCustomerCreationConfirmation: true }),
    ).toEqual({ kind: "CONFIRM_CREATE_CUSTOMER", targetName: "रॉबिन" });
    expect(
      parseCheckoutVoiceCommand("Robin ko customer bana do", { awaitingCustomerCreationConfirmation: true }),
    ).toEqual({ kind: "CONFIRM_CREATE_CUSTOMER", targetName: "Robin" });
  });

  it("matches pending customer names cross-script while rejecting conflicting names", () => {
    expect(doCustomerNamesMatch("Robin", "Robin")).toBe(true);
    expect(doCustomerNamesMatch("रॉबिन", "Robin")).toBe(true);
    expect(doCustomerNamesMatch("Amit", "Robin")).toBe(false);
    expect(doCustomerNamesMatch("अमित", "Robin")).toBe(false);
  });

  it("handles context-free creation safely and blocks negative instructions unconditionally", () => {
    expect(
      parseCheckoutVoiceCommand("Create a new customer", { awaitingCustomerCreationConfirmation: false }),
    ).toEqual({ kind: "REQUEST_CREATE_CUSTOMER" });
    expect(
      parseCheckoutVoiceCommand("Yes", { awaitingCustomerCreationConfirmation: false }),
    ).toEqual({ kind: "GENERIC_AFFIRMATIVE" });
    expect(
      parseCheckoutVoiceCommand("हाँ", { awaitingCustomerCreationConfirmation: false }),
    ).toEqual({ kind: "GENERIC_AFFIRMATIVE" });

    const negatives = [
      "Do not create the customer",
      "Don't create Robin",
      "Cancel customer creation",
      "ग्राहक मत बनाओ",
      "नया कस्टमर नहीं बनाना",
    ];
    for (const neg of negatives) {
      expect(
        parseCheckoutVoiceCommand(neg, { awaitingCustomerCreationConfirmation: true }).kind,
        neg,
      ).toBe("CANCEL_CREATE_CUSTOMER");
      expect(
        parseCheckoutVoiceCommand(neg, { awaitingCustomerCreationConfirmation: false }).kind,
        neg,
      ).toBe("CANCEL_CREATE_CUSTOMER");
    }
  });
});

describe("M7.2.7 unit tests: incomplete product command parsing & English feedback consistency", () => {
  it("parses incomplete order fragments with quantity+unit as ADD_ITEM / INCREMENT_QUANTITY instead of NO_ACTION", () => {
    const cases: Array<[string, number, string, "ADD_ITEM" | "INCREMENT_QUANTITY"]> = [
      ["Add one kilogram of", 1, "kg", "ADD_ITEM"],
      ["Add two packets of", 2, "packet", "ADD_ITEM"],
      ["Add 500 grams of", 500, "g", "ADD_ITEM"],
      ["Add three pieces of", 3, "piece", "ADD_ITEM"],
      ["एक किलो डाल दो", 1, "kg", "ADD_ITEM"],
      ["500 gram add karo", 500, "g", "ADD_ITEM"],
      ["आधा किलो और डाल दो", 1, "kg", "INCREMENT_QUANTITY"],
    ];

    for (const [utterance, expectedNum, expectedUnit, expectedKind] of cases) {
      const parsed = parseTranscript(utterance, { catalogue: sampleCatalogue });
      expect(parsed.clauses, utterance).toHaveLength(1);
      expect(parsed.clauses[0], utterance).toMatchObject({
        kind: expectedKind,
        phrase: "",
        unit: expectedUnit,
        quantity: { ok: true, value: { numerator: expectedNum } },
      });
    }

    // Standalone slot-fill answer continues to parse as PROVIDE_QUANTITY
    expect(parseTranscript("साढ़े आठ सौ ग्राम").clauses[0]).toMatchObject({
      kind: "PROVIDE_QUANTITY",
      unit: "g",
    });

    // Incomplete trailing prepositions coalesce cleanly in live speech sessions
    expect(isLikelyIncompleteFragment("Add one kilogram of", sampleCatalogue, false)).toBe(true);
  });

  it("produces pure English feedback for en-IN without Devanagari mixing", () => {
    const newBillEn = formatCommandFeedback(
      [{ clauseIndex: 0, intent: "START_NEW_BILL", status: "applied", affectedVariantIds: [] }],
      emptyCart,
      sampleCatalogue,
      "en-IN",
      emptyCart,
      { responseLocale: "en-IN", originalText: "Start a new bill" },
    );
    expect(newBillEn).toBe("New bill started. Ready for your next order.");
    expect(newBillEn).not.toMatch(/[\u0900-\u097F]/u);

    const missingProdCart: CartSnapshot = {
      ...emptyCart,
      pending: [
        {
          id: "p1",
          kind: "AMBIGUOUS_TARGET",
          proposal: {
            intent: "ADD_ITEM",
            phrase: "add 1 kilogram of",
            quantity: { numerator: 1, denominator: 1, unit: "kg" },
            missingSlot: "PRODUCT",
            unitHint: "kg",
            reasonCode: "MISSING_PRODUCT",
          },
          candidateIds: ["v-kaju", "v-laddu"],
        },
      ],
    };
    const missingProdEn = formatCommandFeedback(
      [{ clauseIndex: 0, intent: "ADD_ITEM", status: "ambiguous", reasonCode: "MISSING_PRODUCT", affectedVariantIds: [], clarificationId: "p1" }],
      missingProdCart,
      sampleCatalogue,
      "en-IN",
      emptyCart,
      { responseLocale: "en-IN", originalText: "Add one kilogram of" },
    );
    expect(missingProdEn).toBe("1 kilogram of which product?");
    expect(missingProdEn).not.toMatch(/[\u0900-\u097F]/u);
    const missingQty = formatCommandFeedback(
      [{ clauseIndex: 0, intent: "ADD_ITEM", status: "ambiguous", reasonCode: "MISSING_QUANTITY", affectedVariantIds: [], clarificationId: "p1" }],
      {
        ...emptyCart,
        pending: [
          {
            id: "p1",
            kind: "OTHER",
            proposal: {
              intent: "ADD_ITEM",
              phrase: "Detergent packet",
              missingSlot: "QUANTITY",
              unitHint: "packet",
              reasonCode: "MISSING_QUANTITY",
            },
            candidateIds: ["v-detergent"],
          },
        ],
      },
      sampleCatalogue,
      "en-IN",
      emptyCart,
      { responseLocale: "en-IN", originalText: "Detergent packet" },
    );
    expect(missingQty).toBe("How much Detergent packet would you like?");
    expect(missingQty).not.toMatch(/[\u0900-\u097F]/u);
  });
});
