import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Review } from "@/application/checkout";
import { POST as cartCreatePost } from "@/app/api/v1/stores/[storeId]/carts/route";
import { POST as commandPost } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/commands/route";
import { POST as quotePost } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/quote/route";
import { catalogueService } from "@/infrastructure/db/catalogue-service";
import { cartService } from "@/infrastructure/db/cart-service";
import { closeDatabase, database } from "@/infrastructure/db/connection.mts";
import { parseCheckoutVoiceCommand } from "@/intelligence/checkout-commands";
import { executeVoiceOrTextCommand } from "@/intelligence/command-service";
import { parseTranscript } from "@/intelligence/parser";

let tempDir: string | null = null;

function freshDb() {
  if (tempDir) {
    closeDatabase();
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
  tempDir = mkdtempSync(join(tmpdir(), "verbl-m7210-"));
  vi.stubEnv("DATABASE_PATH", join(tempDir, "store.db"));
  return database();
}

const jsonPost = (body: unknown) =>
  new Request("http://test/api", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

function runVoice(
  db: ReturnType<typeof database>,
  storeId: string,
  cartId: string,
  expectedVersion: number,
  text: string,
  locale = "en-IN",
) {
  return executeVoiceOrTextCommand(db, storeId, cartId, {
    commandId: randomUUID(),
    source: "voice",
    expectedVersion,
    text,
    locale,
  });
}

afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
});

describe("M7.2.10: natural English billing intelligence & contextual commands", () => {
  it("reproduces exact screenshot failure: ₹188 General Store cart + 'Give me Bill' opens checkout cleanly", async () => {
    const db = freshDb();
    const createRes = await cartCreatePost(jsonPost({}), { params: Promise.resolve({ storeId: "grocery" }) });
    const cartId = ((await createRes.json()) as { id: string }).id;

    let version = 0;
    for (const phrase of [
      "1 litre milk",
      "2 kg wheat flour",
      "2 packets maggi 14 rupee",
      "2 packets good day 10 rupee",
    ]) {
      const cmdRes = await commandPost(
        jsonPost({ commandId: randomUUID(), source: "voice", expectedVersion: version, text: phrase, locale: "en-IN" }),
        { params: Promise.resolve({ storeId: "grocery", cartId }) },
      );
      expect(cmdRes.status).toBe(200);
      version = ((await cmdRes.json()) as { cartVersion: number }).cartVersion;
    }

    const giveMeBillRes = await commandPost(
      jsonPost({
        commandId: randomUUID(),
        source: "voice",
        expectedVersion: version,
        text: "Give me Bill",
        locale: "en-IN",
      }),
      { params: Promise.resolve({ storeId: "grocery", cartId }) },
    );
    expect(giveMeBillRes.status).toBe(200);
    const body = (await giveMeBillRes.json()) as {
      cartVersion: number;
      cart: { items: { sku: string; lineTotalMinor: number }[]; totalMinor: number };
      outcomes: { intent: string; status: string }[];
      feedback: string;
    };
    expect(body.outcomes[0]).toMatchObject({ intent: "PREPARE_CHECKOUT", status: "applied" });
    expect(body.cart.items).toHaveLength(4);
    expect(body.cart.totalMinor).toBe(18800);
    expect(body.feedback).toContain("₹188.00");

    const quoteRes = await quotePost(
      jsonPost({ expectedVersion: body.cartVersion, settlementKind: "CASH" }),
      { params: Promise.resolve({ storeId: "grocery", cartId }) },
    );
    expect(quoteRes.status).toBe(200);
    const quote = (await quoteRes.json()) as Review;
    expect(quote.totalMinor).toBe(18800);
    expect(db.prepare("SELECT COUNT(*) FROM invoices WHERE store_id='grocery'").pluck().get()).toBe(0);
  });

  it("recognizes all natural English checkout preparation phrases without committing", () => {
    const db = freshDb();
    const svc = cartService(db);
    const cart = svc.create("grocery");
    const init = runVoice(db, "grocery", cart.id, 0, "1 litre milk");
    let v = init.cartVersion;

    const phrases = [
      "Give me Bill",
      "Give me the bill",
      "Give me my bill",
      "Bill please",
      "The bill please",
      "Can I have the bill?",
      "Make a bill",
      "Make the bill",
      "Prepare the bill",
      "Prepare my bill",
      "Generate bill",
      "Generate the bill",
      "Create the bill",
      "Create an invoice",
      "Generate an invoice",
      "Show me the bill",
      "Get the bill ready",
      "Ready the bill",
      "I need the bill",
      "Please bill these items",
      "Proceed to checkout",
      "Let's check out",
      "Checkout please",
    ];

    for (const p of phrases) {
      const r = runVoice(db, "grocery", cart.id, v, p);
      v = r.cartVersion;
      expect(r.outcomes[0], p).toMatchObject({ intent: "PREPARE_CHECKOUT", status: "applied" });
      expect(r.cart.totalMinor, p).toBe(6000);
    }
    expect(db.prepare("SELECT COUNT(*) FROM invoices").pluck().get()).toBe(0);
  });

  it("handles Failure B ('Two good date and rupees'), brand distortions, and multi-family contextual price variants", () => {
    const db = freshDb();
    const svc = cartService(db);
    const catSvc = catalogueService(db);

    // Custom merchant variant family ("Chai Masala ₹25" / "Chai Masala ₹50")
    catSvc.create("grocery", {
      productName: "Chai Masala",
      category: "Spices",
      sku: "C-CHAI-25",
      label: "Chai Masala ₹25",
      barcode: null,
      dimension: "COUNT",
      displayUnit: "packet",
      priceBasisQty: 1,
      rateMinor: 2500,
      openingQty: 50,
      lowStockQty: 5,
      attributes: { price_point_minor: 2500 },
      aliases: ["chai masala", "चाय मसाला"],
    });
    catSvc.create("grocery", {
      productName: "Chai Masala",
      category: "Spices",
      sku: "C-CHAI-50",
      label: "Chai Masala ₹50",
      barcode: null,
      dimension: "COUNT",
      displayUnit: "packet",
      priceBasisQty: 1,
      rateMinor: 5000,
      openingQty: 50,
      lowStockQty: 5,
      attributes: { price_point_minor: 5000 },
      aliases: ["chai masala", "चाय मसाला"],
    });

    // Exact observed "Two good date and rupees" preserves qty 2 & asks variants without assuming ₹10
    const cartGd = svc.create("grocery");
    const gd = runVoice(db, "grocery", cartGd.id, 0, "Two good date and rupees");
    expect(gd.outcomes).toHaveLength(1);
    expect(gd.outcomes[0]?.status).toBe("ambiguous");
    expect(gd.cart.pending).toHaveLength(1);
    expect(gd.cart.pending[0]?.candidateIds).toHaveLength(3);
    expect(gd.cart.items).toHaveLength(0);

    // Bare "Good date and rupees" defaults COUNT family quantity to 1 and asks variant clarification (M7.2.13)
    const cartGdNoQty = svc.create("grocery");
    const gdNoQty = runVoice(db, "grocery", cartGdNoQty.id, 0, "Good date and rupees");
    expect(gdNoQty.outcomes[0]).toMatchObject({
      intent: "ADD_ITEM",
      status: "ambiguous",
      reasonCode: "FUZZY_MATCH",
    });
    expect(gdNoQty.cart.pending).toHaveLength(1);
    expect(gdNoQty.cart.pending[0]?.candidateIds).toHaveLength(3);
    expect(gdNoQty.feedback).toBe("Which Good Day variant? ₹10, ₹20 or ₹50?");

    // All contextual variant replies resolve pending order to qty=2 Good Day ₹10 cleanly without duplicate pending items
    for (const reply of [
      "Ten rupees",
      "Ten rupees each",
      "The ten-rupee one",
      "The ten one",
      "Ten rupee packet",
      "Good Day ten rupees",
      "The first option",
      "दस वाला",
      "दस रुपये वाला",
    ]) {
      const c = svc.create("grocery");
      const open = runVoice(db, "grocery", c.id, 0, "Two Good Day packets.");
      expect(open.cart.pending).toHaveLength(1);
      const resolved = runVoice(db, "grocery", c.id, open.cartVersion, reply);
      expect(resolved.outcomes[0]?.status, reply).toBe("applied");
      expect(resolved.cart.pending, reply).toHaveLength(0);
      expect(resolved.cart.items[0], reply).toMatchObject({ sku: "G01", qty_base: 2, lineTotalMinor: 2000 });
    }

    // Maggi, Parle-G, and custom Chai Masala variant families
    const cMag = svc.create("grocery");
    const magOpen = runVoice(db, "grocery", cMag.id, 0, "Three Maggi packets");
    expect(magOpen.cart.pending[0]?.candidateIds).toHaveLength(2);
    const magResolved = runVoice(db, "grocery", cMag.id, magOpen.cartVersion, "28 wala");
    expect(magResolved.cart.items[0]).toMatchObject({ sku: "G05", qty_base: 3, lineTotalMinor: 8400 });

    const cParle = svc.create("grocery");
    const parleOpen = runVoice(db, "grocery", cParle.id, 0, "Four Parle-G packets");
    expect(parleOpen.cart.pending[0]?.candidateIds).toHaveLength(3);
    const parleResolved = runVoice(db, "grocery", cParle.id, parleOpen.cartVersion, "Ten rupees");
    expect(parleResolved.cart.items[0]).toMatchObject({ sku: "G10", qty_base: 4, lineTotalMinor: 4000 });

    const cChai = svc.create("grocery");
    const chaiOpen = runVoice(db, "grocery", cChai.id, 0, "Two Chai Masala packets");
    expect(chaiOpen.cart.pending[0]?.candidateIds).toHaveLength(2);
    const chaiResolved = runVoice(db, "grocery", cChai.id, chaiOpen.cartVersion, "50 wala");
    expect(chaiResolved.cart.items[0]).toMatchObject({ sku: "C-CHAI-50", qty_base: 2, lineTotalMinor: 10000 });

    // Parle-G phonetic distortion preserves 2 packets under fuzzy confirmation
    const cParley = svc.create("grocery");
    const parley = runVoice(db, "grocery", cParley.id, 0, "Two parley g 5 rupee");
    expect(parley.outcomes[0]).toMatchObject({ intent: "ADD_ITEM", status: "ambiguous", reasonCode: "FUZZY_MATCH" });
    expect(parley.feedback).toContain("2 packets of Parle-G ₹5");
    const parleyConf = runVoice(db, "grocery", cParley.id, parley.cartVersion, "Yes");
    expect(parleyConf.cart.items[0]).toMatchObject({ sku: "G09", qty_base: 2, lineTotalMinor: 1000 });

    // Other observed brand distortions
    const cDirect = svc.create("grocery");
    const rMag = runVoice(db, "grocery", cDirect.id, 0, "Two maggie 14 rupee");
    expect(rMag.cart.items[0]).toMatchObject({ sku: "G04", qty_base: 2, lineTotalMinor: 2800 });

    const cSweets = svc.create("sweets");
    const s1 = runVoice(db, "sweets", cSweets.id, 0, "1 kg kaju kathli");
    const s2 = runVoice(db, "sweets", cSweets.id, s1.cartVersion, "1 box rashmalai");
    expect(s2.cart.totalMinor).toBe(112000);
  });

  it("supports all natural English cart operations and read-only queries", () => {
    const db = freshDb();
    const svc = cartService(db);

    // Samosa workflow: Include / Put in / Give me / I need / more / Another / Take out / Take away / Reduce / Deduct / less / SET
    const cs = svc.create("sweets");
    const runS = (v: number, text: string) => runVoice(db, "sweets", cs.id, v, text);

    let r = runS(0, "Include two samosas");
    expect(r.cart.items[0]?.qty_base).toBe(2);
    r = runS(r.cartVersion, "Put in two samosas");
    expect(r.cart.items[0]?.qty_base).toBe(4);
    r = runS(r.cartVersion, "Give me two samosas");
    expect(r.cart.items[0]?.qty_base).toBe(6);
    r = runS(r.cartVersion, "I need two samosas");
    expect(r.cart.items[0]?.qty_base).toBe(8);
    r = runS(r.cartVersion, "Two more samosas");
    expect(r.cart.items[0]?.qty_base).toBe(10);
    r = runS(r.cartVersion, "Another two samosas");
    expect(r.cart.items[0]?.qty_base).toBe(12);
    r = runS(r.cartVersion, "Take out two samosas");
    expect(r.cart.items[0]?.qty_base).toBe(10);
    r = runS(r.cartVersion, "Take away two samosas");
    expect(r.cart.items[0]?.qty_base).toBe(8);
    r = runS(r.cartVersion, "Remove two samosas");
    expect(r.cart.items[0]?.qty_base).toBe(6);
    r = runS(r.cartVersion, "Reduce samosas by two");
    expect(r.cart.items[0]?.qty_base).toBe(4);
    r = runS(r.cartVersion, "Deduct two samosas");
    expect(r.cart.items[0]?.qty_base).toBe(2);
    r = runS(r.cartVersion, "Make it two more");
    expect(r.cart.items[0]?.qty_base).toBe(4);
    r = runS(r.cartVersion, "Make it two less");
    expect(r.cart.items[0]?.qty_base).toBe(2);
    r = runS(r.cartVersion, "Make it three");
    expect(r.cart.items[0]?.qty_base).toBe(3);
    r = runS(r.cartVersion, "Change it to five");
    expect(r.cart.items[0]?.qty_base).toBe(5);
    r = runS(r.cartVersion, "Set the quantity to six");
    expect(r.cart.items[0]?.qty_base).toBe(6);
    r = runS(r.cartVersion, "I only need three");
    expect(r.cart.items[0]?.qty_base).toBe(3);

    // Relative transformations + UNDO variants
    const cRel = svc.create("sweets");
    let rr = runVoice(db, "sweets", cRel.id, 0, "2 kg kaju katli");
    rr = runVoice(db, "sweets", cRel.id, rr.cartVersion, "Cut it in half");
    expect(rr.cart.items[0]?.qty_base).toBe(1000);
    rr = runVoice(db, "sweets", cRel.id, rr.cartVersion, "Halve it");
    expect(rr.cart.items[0]?.qty_base).toBe(500);
    rr = runVoice(db, "sweets", cRel.id, rr.cartVersion, "Double it");
    expect(rr.cart.items[0]?.qty_base).toBe(1000);
    rr = runVoice(db, "sweets", cRel.id, rr.cartVersion, "Make it twice as much");
    expect(rr.cart.items[0]?.qty_base).toBe(2000);
    rr = runVoice(db, "sweets", cRel.id, rr.cartVersion, "Reduce it to half");
    expect(rr.cart.items[0]?.qty_base).toBe(1000);
    rr = runVoice(db, "sweets", cRel.id, rr.cartVersion, "Make it three times as much");
    expect(rr.cart.items[0]?.qty_base).toBe(3000);
    rr = runVoice(db, "sweets", cRel.id, rr.cartVersion, "Reverse that");
    expect(rr.cart.items[0]?.qty_base).toBe(1000);
    rr = runVoice(db, "sweets", cRel.id, rr.cartVersion, "Reverse the last change");
    expect(rr.cart.items[0]?.qty_base).toBe(2000);
    rr = runVoice(db, "sweets", cRel.id, rr.cartVersion, "Go back one step");
    expect(rr.cart.items[0]?.qty_base).toBe(1000);
    rr = runVoice(db, "sweets", cRel.id, rr.cartVersion, "Cancel the last change");
    expect(rr.cart.items[0]?.qty_base).toBe(500);

    // Grocery Milk SET / REMOVE / Read-only Queries
    const cg = svc.create("grocery");
    let rg = runVoice(db, "grocery", cg.id, 0, "1 litre milk");
    rg = runVoice(db, "grocery", cg.id, rg.cartVersion, "Make the milk two litres");
    expect(rg.cart.items[0]?.qty_base).toBe(2000);
    expect(rg.cart.totalMinor).toBe(12000);

    for (const q of [
      "What's the total?",
      "What is the total amount?",
      "How much is it?",
      "How much altogether?",
      "How much do I have to pay?",
      "Tell me the final amount",
      "What's my bill total?",
    ]) {
      const qr = runVoice(db, "grocery", cg.id, rg.cartVersion, q);
      expect(qr.outcomes[0], q).toMatchObject({ intent: "QUERY_CART", status: "applied" });
      expect(qr.feedback, q).toContain("₹120.00");
      expect(qr.cartVersion, q).toBe(rg.cartVersion);
    }

    const qCount = runVoice(db, "grocery", cg.id, rg.cartVersion, "How many items are there?");
    expect(qCount.feedback).toContain("1 item");
    const qMilk = runVoice(db, "grocery", cg.id, rg.cartVersion, "How much milk is in the cart?");
    expect(qMilk.feedback).toContain("2000 mL");

    for (const rmPhrase of [
      "Take the milk out",
      "Delete the milk",
      "Cancel the milk",
      "I don't need the milk anymore",
    ]) {
      rg = runVoice(db, "grocery", cg.id, rg.cartVersion, rmPhrase);
      expect(rg.cart.items, rmPhrase).toHaveLength(0);
      rg = runVoice(db, "grocery", cg.id, rg.cartVersion, "Undo that");
      expect(rg.cart.items[0]?.qty_base, rmPhrase).toBe(2000);
    }
  });

  it("enforces checkout English command grammar and safety guards", () => {
    const cases: [string, string][] = [
      ["Payment in cash", "SELECT_SETTLEMENT"],
      ["Pay by cash", "SELECT_SETTLEMENT"],
      ["Cash please", "SELECT_SETTLEMENT"],
      ["Pay by UPI", "SELECT_SETTLEMENT"],
      ["Payment online", "SELECT_SETTLEMENT"],
      ["Digital payment", "SELECT_SETTLEMENT"],
      ["Put it on credit", "SELECT_SETTLEMENT"],
      ["Add it to the customer account", "SELECT_SETTLEMENT"],
      ["Customer name Ramesh", "SELECT_CUSTOMER"],
      ["The customer's name is Ramesh", "SELECT_CUSTOMER"],
      ["Make the bill for Ramesh", "SELECT_CUSTOMER"],
      ["Select Ramesh", "SELECT_CUSTOMER"],
      ["Create a new customer", "REQUEST_CREATE_CUSTOMER"],
      ["Create this customer", "REQUEST_CREATE_CUSTOMER"],
      ["Add this customer", "REQUEST_CREATE_CUSTOMER"],
      ["Cash received", "ACKNOWLEDGE_PAYMENT"],
      ["I've received the cash", "ACKNOWLEDGE_PAYMENT"],
      ["The cash has been received", "ACKNOWLEDGE_PAYMENT"],
      ["UPI payment received", "ACKNOWLEDGE_PAYMENT"],
      ["I received the UPI payment", "ACKNOWLEDGE_PAYMENT"],
      ["Payment has been received", "ACKNOWLEDGE_PAYMENT"],
      ["Confirm sale", "CONFIRM_SALE"],
      ["Confirm the sale", "CONFIRM_SALE"],
      ["Finalize the invoice", "CONFIRM_SALE"],
      ["Complete the sale", "CONFIRM_SALE"],
      ["Confirm the bill", "CONFIRM_SALE"],
      ["Print the bill", "PRINT_RECEIPT"],
      ["Print my receipt", "PRINT_RECEIPT"],
      ["Print the invoice", "PRINT_RECEIPT"],
      ["Next customer", "START_NEW_BILL"],
      ["Start another bill", "START_NEW_BILL"],
      ["Start a new transaction", "START_NEW_BILL"],
      ["Create a new bill", "START_NEW_BILL"],
      ["Back to the cart", "RETURN_TO_CART"],
      ["Edit the bill", "RETURN_TO_CART"],
      ["I need to change the order", "RETURN_TO_CART"],
      ["Return to billing", "RETURN_TO_CART"],
      ["Don't confirm the sale.", "REVOKE_PAYMENT_OR_CONFIRMATION"],
      ["Payment has not been received.", "REVOKE_PAYMENT_OR_CONFIRMATION"],
      ["Cash hasn't been received.", "REVOKE_PAYMENT_OR_CONFIRMATION"],
      ["I haven't received the payment.", "REVOKE_PAYMENT_OR_CONFIRMATION"],
      ["Yes", "GENERIC_AFFIRMATIVE"],
      ["Okay", "GENERIC_AFFIRMATIVE"],
      ["Sure", "GENERIC_AFFIRMATIVE"],
    ];
    for (const [phrase, expectedKind] of cases) {
      expect(parseCheckoutVoiceCommand(phrase, { hasValidQuote: true, activeSettlement: "CASH" }).kind, phrase).toBe(
        expectedKind,
      );
    }

    // Live cart safety guards
    const db = freshDb();
    const svc = cartService(db);
    const c = svc.create("sweets");
    let v = runVoice(db, "sweets", c.id, 0, "1 samosa").cartVersion;
    for (const unsafe of [
      "Do not prepare the bill.",
      "Don't add two samosas.",
      "If the customer asks for the bill.",
      "What happens if I add two samosas?",
      "Can you explain how billing works?",
    ]) {
      const r = runVoice(db, "sweets", c.id, v, unsafe);
      v = r.cartVersion;
      expect(r.outcomes[0]?.status, unsafe).toBe("rejected");
      expect(r.cart.items, unsafe).toHaveLength(1);
      expect(r.cart.pending, unsafe).toHaveLength(0);
    }

    expect(parseTranscript("Print the invoice").clauses[0]?.kind).toBe("PRINT_INVOICE");
    expect(parseTranscript("Create a new bill").clauses[0]?.kind).toBe("START_NEW_BILL");
    expect(parseTranscript("Start another bill").clauses[0]?.kind).toBe("START_NEW_BILL");
  });

  it("verifies full 14-step Sweet Shop English calculation sequence, cart pronouns, phonetic brands, and extended checkout commands", () => {
    const db = freshDb();
    const svc = cartService(db);

    // 1. 14-step Sweet Shop calculation sequence (§13)
    const c = svc.create("sweets");
    let res = runVoice(db, "sweets", c.id, 0, "Add 1 L of lassi");
    expect(res.cart.totalMinor).toBe(10000);

    res = runVoice(db, "sweets", c.id, res.cartVersion, "Add one kilo Kaju Katli");
    expect(res.cart.totalMinor).toBe(110000);

    res = runVoice(db, "sweets", c.id, res.cartVersion, "Add one kilogram of Motichoor Laddu");
    expect(res.cart.totalMinor).toBe(150000);

    res = runVoice(db, "sweets", c.id, res.cartVersion, "Add three Samosas");
    expect(res.cart.totalMinor).toBe(154500);

    res = runVoice(db, "sweets", c.id, res.cartVersion, "Make Kaju Katli half");
    expect(res.cart.totalMinor).toBe(104500);

    res = runVoice(db, "sweets", c.id, res.cartVersion, "Remove two Samosas");
    expect(res.cart.totalMinor).toBe(101500);

    res = runVoice(db, "sweets", c.id, res.cartVersion, "What is the total?");
    expect(res.outcomes[0]).toMatchObject({ intent: "QUERY_CART", status: "applied" });
    expect(res.feedback).toContain("₹1,015.00");

    res = runVoice(db, "sweets", c.id, res.cartVersion, "Give me the bill");
    expect(res.outcomes[0]).toMatchObject({ intent: "PREPARE_CHECKOUT", status: "applied" });
    expect(res.feedback).toContain("₹1,015.00");

    // 2. Single-item contextual modifiers + deletion + pre-checkout print rejection
    const cSingle = svc.create("sweets");
    let rs = runVoice(db, "sweets", cSingle.id, 0, "Add four Samosas");
    expect(rs.cart.totalMinor).toBe(6000);
    rs = runVoice(db, "sweets", cSingle.id, rs.cartVersion, "Halve the quantity");
    expect(rs.cart.items[0]?.qty_base).toBe(2);
    expect(rs.cart.totalMinor).toBe(3000);
    rs = runVoice(db, "sweets", cSingle.id, rs.cartVersion, "Reduce it by one");
    expect(rs.cart.items[0]?.qty_base).toBe(1);
    rs = runVoice(db, "sweets", cSingle.id, rs.cartVersion, "Delete this item");
    expect(rs.cart.items).toHaveLength(0);
    rs = runVoice(db, "sweets", cSingle.id, rs.cartVersion, "Print my invoice");
    expect(rs.outcomes[0]).toMatchObject({
      intent: "PRINT_INVOICE",
      status: "rejected",
      reasonCode: "UNCOMMITTED_BILL",
    });

    // 3. Phonetic Indian sweet variations & Grocery price-variant phrasing
    const cPhon = svc.create("sweets");
    let rp = runVoice(db, "sweets", cPhon.id, 0, "Add one kilo Kaju Kathli");
    expect(rp.outcomes[0]).toMatchObject({ intent: "ADD_ITEM", status: "applied" });
    rp = runVoice(db, "sweets", cPhon.id, rp.cartVersion, "Add half kilo Motichoor Ladoo");
    expect(rp.outcomes[0]).toMatchObject({ intent: "ADD_ITEM", status: "applied" });
    rp = runVoice(db, "sweets", cPhon.id, rp.cartVersion, "Add two boxes of Rashmalai");
    expect(rp.outcomes[0]).toMatchObject({ intent: "ADD_ITEM", status: "applied" });

    const cg = svc.create("grocery");
    let rg = runVoice(db, "grocery", cg.id, 0, "Two Good Day ten-rupee packets");
    expect(rg.cart.totalMinor).toBe(2000);
    rg = runVoice(db, "grocery", cg.id, rg.cartVersion, "Three Maggi packets worth fourteen rupees each");
    expect(rg.cart.totalMinor).toBe(6200);
    rg = runVoice(db, "grocery", cg.id, rg.cartVersion, "Two Parle-G five-rupee packets");
    expect(rg.cart.totalMinor).toBe(7200);
    rg = runVoice(db, "grocery", cg.id, rg.cartVersion, "Add two packets of Maggie fourteen rupees");
    expect(rg.cart.totalMinor).toBe(10000);

    // 4. Extended English checkout phrases
    expect(parseCheckoutVoiceCommand("Credit sale for Ramesh")).toEqual({
      kind: "SELECT_CUSTOMER",
      query: "ramesh",
      setSettlement: "CREDIT",
    });
    expect(parseCheckoutVoiceCommand("Put on Ramesh's account")).toEqual({
      kind: "SELECT_CUSTOMER",
      query: "ramesh",
      setSettlement: "CREDIT",
    });
    expect(parseCheckoutVoiceCommand("Add new customer Suresh")).toEqual({
      kind: "REQUEST_CREATE_CUSTOMER",
      targetName: "Suresh",
    });
    expect(parseCheckoutVoiceCommand("Go back to the bill")).toEqual({
      kind: "RETURN_TO_CART",
    });
    expect(parseCheckoutVoiceCommand("Print my invoice")).toEqual({
      kind: "PRINT_RECEIPT",
    });

    // 5. Hindi / Hinglish non-regression check
    const chi = svc.create("sweets");
    const rhi = runVoice(db, "sweets", chi.id, 0, "चार समोसे और एक किलो काजू कतली डाल दो");
    expect(rhi.cart.totalMinor).toBe(106000);
  });
});
