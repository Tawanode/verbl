import { describe, expect, it } from "vitest";
import type { CustomerRecord } from "@/features/counter/api-client";
import {
  describeCheckoutCommandIntent,
  doCustomerNamesMatch,
  matchCustomerForCheckout,
  parseCheckoutVoiceCommand,
} from "@/intelligence/checkout-commands";
import { parseTranscript } from "@/intelligence/parser";

const customer = (id: string, name: string, phone = "9876543210"): CustomerRecord => ({
  id,
  store_id: "sweets",
  name,
  phone,
  active: 1,
  created_at: 0,
  updated_at: 0,
});

const quoteContext = { hasValidQuote: true } as const;

describe("M7.2.8: cash and digital selection vs acknowledgement separation", () => {
  it("selects cash without treating it as received payment", () => {
    for (const phrase of [
      "कैश",
      "नकद",
      "कैश में कर दो",
      "कैश पेमेंट",
      "नकद भुगतान",
      "नकद में बिल बना दो",
      "cash",
      "cash payment",
      "Payment by cash",
      "Select cash",
      "cash mein kar do",
      "Cash mein payment hai",
      "पैसे नकद देंगे",
    ]) {
      expect(parseCheckoutVoiceCommand(phrase, quoteContext), phrase).toEqual({
        kind: "SELECT_SETTLEMENT",
        method: "CASH",
      });
    }
  });

  it("selects UPI/digital without treating it as received payment", () => {
    for (const phrase of [
      "UPI",
      "यू पी आई",
      "यूपीआई",
      "यूपीआई से कर दो",
      "ऑनलाइन",
      "ऑनलाइन पेमेंट",
      "डिजिटल",
      "डिजिटल भुगतान",
      "digital",
      "digital payment",
      "Online payment",
      "Payment by UPI",
      "Select digital payment",
      "UPI se payment",
      "upi se payment hai",
      "QR payment",
      "Online kar do",
      "ऑनलाइन कर दो",
    ]) {
      expect(parseCheckoutVoiceCommand(phrase, quoteContext), phrase).toEqual({
        kind: "SELECT_SETTLEMENT",
        method: "DIGITAL",
      });
    }
  });

  it("acknowledges cash only when cash is selected and a quote exists", () => {
    for (const phrase of ["कैश हो गया", "Cash ho gaya", "कैश पेमेंट हो गई"]) {
      expect(
        parseCheckoutVoiceCommand(phrase, { ...quoteContext, activeSettlement: "CASH" }),
        phrase,
      ).toEqual({ kind: "ACKNOWLEDGE_PAYMENT", explicitMethod: "CASH" });
    }
    for (const phrase of [
      "कैश मिल गया",
      "कैश मिल गया है",
      "कैश आ गया",
      "cash received",
      "Cash payment received",
      "I have received the cash",
      "Customer has paid in cash",
      "Cash aa gaya",
      "नकद मिल गया",
      "नकद भुगतान मिल गया",
      "ग्राहक ने कैश दे दिया",
      "कैश प्राप्त हो गया",
    ]) {
      expect(parseCheckoutVoiceCommand(phrase, quoteContext), phrase).toEqual({
        kind: "ACKNOWLEDGE_PAYMENT",
        explicitMethod: "CASH",
      });
    }
  });

  it("downgrades context-free cash completion words to an ambiguity instead of a silent acknowledgement", () => {
    expect(parseCheckoutVoiceCommand("कैश हो गया")).toEqual({
      kind: "AMBIGUOUS_SETTLEMENT_ACK",
      method: "CASH",
    });
    expect(
      parseCheckoutVoiceCommand("cash ho gaya", { ...quoteContext, activeSettlement: "DIGITAL" }),
    ).toEqual({ kind: "AMBIGUOUS_SETTLEMENT_ACK", method: "CASH" });
  });

  it("acknowledges digital payment in natural Hindi, Hinglish and English", () => {
    for (const phrase of [
      "online payment ho gaya",
      "UPI payment received",
      "Online payment received",
      "Digital payment received",
      "UPI ho gaya",
      "Online paise aa gaye",
      "upi payment mil gayi",
      "यूपीआई हो गया",
      "यूपीआई पेमेंट हो गई",
      "यूपीआई से पैसे आ गए",
      "यूपीआई पेमेंट मिल गया",
      "ऑनलाइन पैसे आ गए",
      "ऑनलाइन पैसे मिल गए",
      "ऑनलाइन पेमेंट हो गई",
      "डिजिटल पेमेंट मिल गई",
      "डिजिटल पेमेंट रिसीव्ड",
    ]) {
      expect(parseCheckoutVoiceCommand(phrase, quoteContext), phrase).toEqual({
        kind: "ACKNOWLEDGE_PAYMENT",
        explicitMethod: "DIGITAL",
      });
    }
    for (const phrase of ["payment received", "पेमेंट मिल गया", "पेमेंट मिल गई है", "पैसे मिल गए", "Paise mil gaye", "Payment mil gayi"]) {
      expect(parseCheckoutVoiceCommand(phrase, quoteContext), phrase).toEqual({
        kind: "ACKNOWLEDGE_PAYMENT",
      });
    }
  });

  it("keeps a bare mixed 'cash yes' cue ambiguous so it can be resolved with context", () => {
    expect(parseCheckoutVoiceCommand("कैश हाँ कर दो")).toEqual({
      kind: "AMBIGUOUS_SETTLEMENT_ACK",
      method: "CASH",
    });
  });
});

describe("M7.2.8: credit and customer operations", () => {
  it("selects credit in Hindi, Hinglish and English", () => {
    for (const phrase of [
      "उधार",
      "उधार कर दो",
      "उधार लिख दो",
      "उधार में कर दो",
      "क्रेडिट पर कर दो",
      "खाते में डाल दो",
      "खाते में लिख दो",
      "Add to customer account",
      "Put it on the customer's tab",
      "credit",
      "credit me chalao",
      "udhar kar do",
      "Udhaar kar do",
      "Khate mein daal do",
      "put it on credit",
      "बाकी लिख लो",
    ]) {
      expect(parseCheckoutVoiceCommand(phrase, quoteContext), phrase).toEqual({
        kind: "SELECT_SETTLEMENT",
        method: "CREDIT",
      });
    }
  });

  it("selects a named customer and can switch to credit in the same sentence", () => {
    for (const phrase of [
      "ग्राहक का नाम रमेश है",
      "ग्राहक रमेश",
      "रमेश के नाम से बिल बनाओ",
      "रमेश का खाता चुनो",
      "कस्टमर नेम रमेश",
    ]) {
      expect(parseCheckoutVoiceCommand(phrase), phrase).toEqual({
        kind: "SELECT_CUSTOMER",
        query: "रमेश",
      });
    }
    for (const phrase of [
      "Customer name Ramesh",
      "Customer is Ramesh",
      "Select customer Ramesh",
      "Make the bill in Ramesh's name",
      "Customer ka naam Ramesh hai",
      "Ramesh ke naam se bill banao",
    ]) {
      expect(parseCheckoutVoiceCommand(phrase), phrase).toEqual({
        kind: "SELECT_CUSTOMER",
        query: "ramesh",
      });
    }
    expect(parseCheckoutVoiceCommand("रमेश के खाते में डाल दो")).toEqual({
      kind: "SELECT_CUSTOMER",
      query: "रमेश",
      setSettlement: "CREDIT",
    });
  });

  it("matches cross-script Roman/Devanagari customers accurately and flags ambiguity", () => {
    const list = [customer("c1", "Ramesh"), customer("c2", "Ramesh Sharma")];
    expect(matchCustomerForCheckout("रमेश", list)).toEqual({ kind: "EXACT", customer: list[0] });
    expect(matchCustomerForCheckout("Robin", list)).toEqual({ kind: "UNKNOWN", extractedName: "Robin" });
    expect(doCustomerNamesMatch("Amit", "Robin")).toBe(false);
    expect(doCustomerNamesMatch("रॉबिन", "Robin")).toBe(true);
  });

  it("requests then confirms creation of a named customer across EN/HI/HG", () => {
    expect(parseCheckoutVoiceCommand("नया ग्राहक राहुल")).toEqual({
      kind: "REQUEST_CREATE_CUSTOMER",
      targetName: "राहुल",
    });
    expect(parseCheckoutVoiceCommand("Create a new customer")).toEqual({
      kind: "REQUEST_CREATE_CUSTOMER",
    });
    for (const phrase of [
      "Create a new customer",
      "Create the customer",
      "Yes, create the customer",
      "Create it",
      "Naya customer bana do",
      "नया ग्राहक बना दो",
      "हाँ, ग्राहक बना दो",
      "हाँ, नया ग्राहक जोड़ दो",
    ]) {
      expect(
        parseCheckoutVoiceCommand(phrase, { awaitingCustomerCreationConfirmation: true }),
        phrase,
      ).toEqual({ kind: "CONFIRM_CREATE_CUSTOMER" });
    }
    for (const phrase of [
      "Create Robin",
      "Add Robin as a customer",
      "Robin ke naam se customer bana do",
    ]) {
      expect(
        parseCheckoutVoiceCommand(phrase, { awaitingCustomerCreationConfirmation: true }),
        phrase,
      ).toEqual({ kind: "CONFIRM_CREATE_CUSTOMER", targetName: "Robin" });
    }
    expect(
      parseCheckoutVoiceCommand("रॉबिन के नाम से ग्राहक बना दो", {
        awaitingCustomerCreationConfirmation: true,
      }),
    ).toEqual({ kind: "CONFIRM_CREATE_CUSTOMER", targetName: "रॉबिन" });
  });

  it("supports walk-in selection and numbered candidate disambiguation", () => {
    expect(parseCheckoutVoiceCommand("walk-in customer")).toEqual({
      kind: "SELECT_WALK_IN_CUSTOMER",
    });
    expect(parseCheckoutVoiceCommand("बिना नाम का बिल")).toEqual({
      kind: "SELECT_WALK_IN_CUSTOMER",
    });
    const candidates = [customer("c1", "Rahul"), customer("c2", "Ramesh")];
    expect(parseCheckoutVoiceCommand("2", { customerCandidates: candidates })).toEqual({
      kind: "PICK_CUSTOMER_OPTION",
      optionNumber: 2,
    });
    expect(parseCheckoutVoiceCommand("दूसरा", { customerCandidates: candidates })).toEqual({
      kind: "PICK_CUSTOMER_OPTION",
      optionNumber: 2,
    });
    expect(parseCheckoutVoiceCommand("9876543210", { customerCandidates: candidates })).toEqual({
      kind: "PICK_CUSTOMER_OPTION",
      detailQuery: "9876543210",
    });
  });
});

describe("M7.2.8: explicit sale confirmation", () => {
  it("recognizes explicit confirmation phrases in every supported language", () => {
    for (const phrase of [
      "Confirm sale",
      "Confirm the sale",
      "Complete the sale",
      "Finalize the bill",
      "Confirm the bill",
      "confirm the bill",
      "Finalize the sale",
      "बिल कन्फर्म कर दो",
      "बिल कनफर्म कर दो",
      "बिल फाइनल कर दो",
      "बिल पक्का कर दो",
      "बिक्री पूरी कर दो",
      "सेल कन्फर्म कर दो",
      "लेनदेन पूरा कर दो",
      "कंफर्म सेल",
      "Bill confirm kar do",
      "Sale confirm karo",
      "Bill final kar do",
      "Bill pakka kar do",
      "Transaction complete kar do",
    ]) {
      expect(parseCheckoutVoiceCommand(phrase), phrase).toEqual({ kind: "CONFIRM_SALE" });
    }
  });

  it("never commits on a generic affirmative", () => {
    for (const phrase of ["yes", "ok", "okay", "haan", "हाँ", "हाँ जी", "ठीक है", "कर दो", "kar do", "sure"]) {
      expect(parseCheckoutVoiceCommand(phrase), phrase).toEqual({ kind: "GENERIC_AFFIRMATIVE" });
    }
  });
});

describe("M7.2.8: other checkout operations", () => {
  it("returns to the cart for natural Hindi and English phrasings", () => {
    for (const phrase of [
      "वापस कार्ट पर चलो",
      "कार्ट पर वापस जाओ",
      "कार्ट पर वापस चलो",
      "वापस बिलिंग पर चलो",
      "बिल अभी मत बनाओ",
      "वापस चलो",
      "cart पर वापस जाओ",
      "Back to cart",
      "Return to cart",
      "Go back",
      "Cart par wapas jao",
      "wapas kart par chalo",
      "edit cart",
    ]) {
      expect(parseCheckoutVoiceCommand(phrase), phrase).toEqual({ kind: "RETURN_TO_CART" });
    }
  });

  it("cancels checkout explicitly", () => {
    for (const phrase of [
      "cancel checkout",
      "Close checkout",
      "cancel bill",
      "चेकआउट कैंसल करो",
      "चेकआउट रद्द कर दो",
      "बिल कैंसल कर दो",
    ]) {
      expect(parseCheckoutVoiceCommand(phrase), phrase).toEqual({ kind: "CANCEL_CHECKOUT" });
    }
  });

  it("queries the running total without re-quoting", () => {
    for (const phrase of [
      "total",
      "What is the total?",
      "Tell me the total.",
      "How much is the bill?",
      "Total kitna hai?",
      "bill kitna hua",
      "कुल कितना",
      "टोटल कितना है?",
      "कितने पैसे हुए?",
      "बिल कितने का है?",
      "टोटल बताओ",
      "कितना देना है?",
    ]) {
      expect(parseCheckoutVoiceCommand(phrase), phrase).toEqual({ kind: "QUERY_TOTAL" });
    }
  });

  it("recognizes print receipt requests and refuses to confuse a generic bill request", () => {
    for (const phrase of [
      "print receipt",
      "print the bill",
      "Print invoice",
      "bill print kar do",
      "बिल प्रिंट कर दो",
      "रसीद प्रिंट कर दो",
      "रसीद निकाल दो",
      "बिल की कॉपी निकाल दो",
      "रिसीट प्रिंट कर दो",
    ]) {
      expect(parseCheckoutVoiceCommand(phrase), phrase).toEqual({ kind: "PRINT_RECEIPT" });
      expect(parseTranscript(phrase).clauses[0]?.kind, phrase).toBe("PRINT_INVOICE");
    }
    // "बिल निकाल दो" means "bring up the bill" in this domain, not "print the receipt".
    expect(parseCheckoutVoiceCommand("बिल निकाल दो").kind).not.toBe("PRINT_RECEIPT");
    expect(parseTranscript("बिल निकाल दो").clauses[0]?.kind).toBe("PREPARE_CHECKOUT");
  });

  it("recognizes new-bill requests in Hindi, Hinglish and English", () => {
    for (const phrase of [
      "Start a new bill",
      "new bill",
      "Start next order",
      "next bill",
      "next customer",
      "Naya bill banao",
      "Agla bill shuru karo",
      "नया बिल बनाओ",
      "अगला बिल शुरू करो",
      "नया ऑर्डर शुरू करो",
      "अगले ग्राहक का बिल बनाओ",
      "अगला ग्राहक",
    ]) {
      expect(parseCheckoutVoiceCommand(phrase), phrase).toEqual({ kind: "START_NEW_BILL" });
      expect(parseTranscript(phrase).clauses[0]?.kind, phrase).toBe("START_NEW_BILL");
    }
  });

  it("rejects cart mutations while a checkout quote is on screen", () => {
    expect(parseCheckoutVoiceCommand("दो किलो चीनी और डाल दो")).toEqual({
      kind: "CART_MUTATION_IN_CHECKOUT",
    });
    expect(parseCheckoutVoiceCommand("remove the last item")).toEqual({
      kind: "CART_MUTATION_IN_CHECKOUT",
    });
  });
});

describe("M7.2.8: financial negative, future, conditional & question guards", () => {
  it("revokes payment acknowledgement when payment was not received", () => {
    for (const phrase of [
      "Payment has not been received.",
      "Cash has not arrived.",
      "Payment failed.",
      "UPI is pending.",
      "payment not received",
      "cash not received",
      "कैश नहीं मिला",
      "पैसे अभी नहीं मिले",
      "यूपीआई नहीं हुआ",
      "पेमेंट फेल हो गई",
      "भुगतान बाकी है",
      "payment नहीं आई",
      "पेमेंट नहीं मिली",
      "cash nahi mila",
    ]) {
      expect(parseCheckoutVoiceCommand(phrase, quoteContext), phrase).toEqual({
        kind: "REVOKE_PAYMENT_OR_CONFIRMATION",
        reason: "payment_not_received",
      });
    }
  });

  it("blocks premature confirmation", () => {
    for (const phrase of [
      "Do not confirm the sale.",
      "Don't confirm the bill.",
      "बिल कन्फर्म मत करो",
      "बिल मत पक्का करो",
      "कन्फर्म नहीं करना",
      "अभी मत कन्फर्म करो",
      "bill confirm nahi karna",
    ]) {
      expect(parseCheckoutVoiceCommand(phrase, quoteContext), phrase).toEqual({
        kind: "REVOKE_PAYMENT_OR_CONFIRMATION",
        reason: "do_not_confirm",
      });
    }
  });

  it("treats future or hypothetical payment as not yet received", () => {
    for (const phrase of [
      "I will pay later.",
      "customer will pay later",
      "कैश मिल जाएगा",
      "ग्राहक पैसे देगा",
      "यूपीआई बाद में करेगा",
      "पैसे बाद में मिलेंगे",
      "बाद में पैसे देंगे",
      "cash mil jayega",
      "upi baad mein karega",
    ]) {
      expect(parseCheckoutVoiceCommand(phrase, quoteContext), phrase).toEqual({
        kind: "REVOKE_PAYMENT_OR_CONFIRMATION",
        reason: "future_payment",
      });
    }
  });

  it("blocks conditionals and payment questions without confirming", () => {
    for (const phrase of [
      "If payment arrives, confirm the sale.",
      "Did the payment arrive?",
      "क्या पैसे मिल गए?",
      "अगर पैसे मिल जाएँ तो बिल बनाना",
      "Cash received?",
      "Confirm sale?",
    ]) {
      expect(parseCheckoutVoiceCommand(phrase, quoteContext), phrase).toEqual({
        kind: "REVOKE_PAYMENT_OR_CONFIRMATION",
        reason: "conditional_or_question",
      });
    }
  });

  it("guards negative instructions even outside a checkout quote context", () => {
    expect(parseCheckoutVoiceCommand("do not confirm the sale")).toEqual({
      kind: "REVOKE_PAYMENT_OR_CONFIRMATION",
      reason: "do_not_confirm",
    });
    expect(parseCheckoutVoiceCommand("पैसे नहीं मिले")).toEqual({
      kind: "REVOKE_PAYMENT_OR_CONFIRMATION",
      reason: "payment_not_received",
    });
  });

  it("still allows negative customer-creation instructions to cancel creation", () => {
    for (const phrase of ["ग्राहक मत बनाओ", "नया ग्राहक नहीं बनाना", "Do not create the customer"]) {
      expect(
        parseCheckoutVoiceCommand(phrase, { awaitingCustomerCreationConfirmation: true }),
        phrase,
      ).toEqual({ kind: "CANCEL_CREATE_CUSTOMER" });
    }
  });
});

describe("M7.2.8: interpretable intent descriptions for all checkout operations", () => {
  it("describes every Phase B operation for the operator UI", () => {
    expect(describeCheckoutCommandIntent({ kind: "RETURN_TO_CART" })).toBe("Back to cart");
    expect(describeCheckoutCommandIntent({ kind: "CANCEL_CHECKOUT" })).toBe("Cancel checkout");
    expect(describeCheckoutCommandIntent({ kind: "PRINT_RECEIPT" })).toContain("Print receipt");
    expect(describeCheckoutCommandIntent({ kind: "START_NEW_BILL" })).toContain("Start new bill");
    expect(describeCheckoutCommandIntent({ kind: "QUERY_TOTAL" })).toBeTruthy();
    expect(
      describeCheckoutCommandIntent({ kind: "SELECT_SETTLEMENT", method: "CASH" }),
    ).toBeTruthy();
    expect(
      describeCheckoutCommandIntent({ kind: "ACKNOWLEDGE_PAYMENT", explicitMethod: "DIGITAL" }),
    ).toBeTruthy();
    expect(describeCheckoutCommandIntent({ kind: "CONFIRM_SALE" })).toBeTruthy();
    expect(
      describeCheckoutCommandIntent({
        kind: "REVOKE_PAYMENT_OR_CONFIRMATION",
        reason: "payment_not_received",
      }),
    ).toBeTruthy();
  });
});
