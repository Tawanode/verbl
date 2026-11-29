import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDatabase } from "../../src/infrastructure/db/connection.mts";
import { POST as commands } from "../../src/app/api/v1/stores/[storeId]/carts/[cartId]/commands/route";
import { POST as quote } from "../../src/app/api/v1/stores/[storeId]/carts/[cartId]/quote/route";
import { POST as checkout } from "../../src/app/api/v1/stores/[storeId]/carts/[cartId]/checkout/route";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "verbl-m6-"));
  vi.stubEnv("DATABASE_PATH", join(dir, "store.db"));
});

afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function post(url: string, body: unknown) {
  return new Request(`http://localhost${url}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("M6 conversational billing intents, safety, and read-only queries", () => {
  it("supports natural English/Hindi/Hinglish voice undo while blocking committed invoice undo", async () => {
    const ctx = { params: Promise.resolve({ storeId: "sweets", cartId: "sweets-draft" }) };

    const a1 = await (
      await commands(
        post("/api/v1/stores/sweets/carts/sweets-draft/commands", {
          commandId: "m6-u1",
          source: "voice",
          expectedVersion: 0,
          text: "चार समोसे डाल दो",
          locale: "hi-IN",
        }),
        ctx,
      )
    ).json();
    expect(a1.cart.totalMinor).toBe(6000);

    const a2 = await (
      await commands(
        post("/api/v1/stores/sweets/carts/sweets-draft/commands", {
          commandId: "m6-u2",
          source: "voice",
          expectedVersion: a1.cartVersion,
          text: "एक किलो काजू कतली डाल दो",
          locale: "hi-IN",
        }),
        ctx,
      )
    ).json();
    expect(a2.cart.totalMinor).toBe(106000);

    // Undo natural Hindi phrase
    const u1 = await (
      await commands(
        post("/api/v1/stores/sweets/carts/sweets-draft/commands", {
          commandId: "m6-u3",
          source: "voice",
          expectedVersion: a2.cartVersion,
          text: "पिछला काम वापस कर दो।",
          locale: "hi-IN",
        }),
        ctx,
      )
    ).json();
    expect(u1.outcomes[0]).toMatchObject({ intent: "UNDO", status: "applied" });
    expect(u1.cart.totalMinor).toBe(6000);
    expect(u1.feedback).toContain("₹60.00");

    // Re-add then undo using Hinglish mixed phrasing & "Undo the last action"
    const a3 = await (
      await commands(
        post("/api/v1/stores/sweets/carts/sweets-draft/commands", {
          commandId: "m6-u4",
          source: "voice",
          expectedVersion: u1.cartVersion,
          text: "दो समोसे और डाल दो",
          locale: "hi-IN",
        }),
        ctx,
      )
    ).json();
    expect(a3.cart.totalMinor).toBe(9000);

    const u2 = await (
      await commands(
        post("/api/v1/stores/sweets/carts/sweets-draft/commands", {
          commandId: "m6-u5",
          source: "voice",
          expectedVersion: a3.cartVersion,
          text: "Last action undo करो।",
          locale: "hi-IN",
        }),
        ctx,
      )
    ).json();
    expect(u2.cart.totalMinor).toBe(6000);

    // Checkout & commit invoice, then ensure voice UNDO on committed cart is rejected (409 CART_CLOSED)
    const q = await (
      await quote(
        post("/api/v1/stores/sweets/carts/sweets-draft/quote", {
          expectedVersion: u2.cartVersion,
          settlementKind: "CASH",
        }),
        ctx,
      )
    ).json();
    await checkout(
      post("/api/v1/stores/sweets/carts/sweets-draft/checkout", {
        expectedVersion: u2.cartVersion,
        settlementKind: "CASH",
        quoteFingerprint: q.quoteFingerprint,
        requestKey: "m6-chk-undo",
        confirmed: true,
        fundsReceived: true,
      }),
      ctx,
    );

    const closedUndo = await commands(
      post("/api/v1/stores/sweets/carts/sweets-draft/commands", {
        commandId: "m6-u-after",
        source: "voice",
        expectedVersion: u2.cartVersion + 1,
        text: "Undo the last action",
        locale: "en-IN",
      }),
      ctx,
    );
    expect(closedUndo.status).toBe(409);
  });

  it("answers read-only current-cart total and item quantity queries without mutating cart version or rejecting analytics safely", async () => {
    const ctx = { params: Promise.resolve({ storeId: "sweets", cartId: "sweets-draft" }) };

    const add = await (
      await commands(
        post("/api/v1/stores/sweets/carts/sweets-draft/commands", {
          commandId: "m6-q1",
          source: "voice",
          expectedVersion: 0,
          text: "चार समोसे और सवा सात सौ ग्राम काजू कतली डाल दो",
          locale: "hi-IN",
        }),
        ctx,
      )
    ).json();
    expect(add.cartVersion).toBe(1);
    expect(add.cart.totalMinor).toBe(78500);

    // Total query (Hindi & English) must NOT advance cartVersion
    const qTotal = await (
      await commands(
        post("/api/v1/stores/sweets/carts/sweets-draft/commands", {
          commandId: "m6-q2",
          source: "voice",
          expectedVersion: 1,
          text: "कितने पैसे हुए?",
          locale: "hi-IN",
        }),
        ctx,
      )
    ).json();
    expect(qTotal.cartVersion).toBe(1);
    expect(qTotal.outcomes[0]).toMatchObject({ intent: "QUERY_CART", status: "applied" });
    expect(qTotal.feedback).toContain("₹785.00");

    // Item quantity query
    const qItem = await (
      await commands(
        post("/api/v1/stores/sweets/carts/sweets-draft/commands", {
          commandId: "m6-q3",
          source: "voice",
          expectedVersion: 1,
          text: "बिल में कितनी काजू कतली है?",
          locale: "hi-IN",
        }),
        ctx,
      )
    ).json();
    expect(qItem.cartVersion).toBe(1);
    expect(qItem.outcomes[0].affectedVariantIds).toEqual(["sweets-S01"]);
    expect(qItem.feedback).toContain("725 ग्राम");

    // Item count query
    const qCount = await (
      await commands(
        post("/api/v1/stores/sweets/carts/sweets-draft/commands", {
          commandId: "m6-q4",
          source: "voice",
          expectedVersion: 1,
          text: "How many different items are in the cart?",
          locale: "en-IN",
        }),
        ctx,
      )
    ).json();
    expect(qCount.cartVersion).toBe(1);
    expect(qCount.feedback).toContain("2");

    // Out-of-scope business analytics / balance queries still reject cleanly as UNSUPPORTED_CLAUSE
    const qAnalytics = await (
      await commands(
        post("/api/v1/stores/sweets/carts/sweets-draft/commands", {
          commandId: "m6-q5",
          source: "voice",
          expectedVersion: 1,
          text: "What is today's sales revenue?",
          locale: "en-IN",
        }),
        ctx,
      )
    ).json();
    expect(qAnalytics.cartVersion).toBe(1);
    expect(qAnalytics.outcomes[0].status).toBe("rejected");

    // Idempotent duplicate command ID guard
    const dupReplay = await commands(
      post("/api/v1/stores/sweets/carts/sweets-draft/commands", {
        commandId: "m6-q2",
        source: "voice",
        expectedVersion: 1,
        text: "कितने पैसे हुए?",
        locale: "hi-IN",
      }),
      ctx,
    );
    expect(dupReplay.status).toBe(200);
    const dupConflict = await commands(
      post("/api/v1/stores/sweets/carts/sweets-draft/commands", {
        commandId: "m6-q2",
        source: "voice",
        expectedVersion: 1,
        text: "दो समोसे हटा दो",
        locale: "hi-IN",
      }),
      ctx,
    );
    expect(dupConflict.status).toBe(409);
  });

  it("enforces uncommitted bill safety on print and nonempty draft protection on new bill", async () => {
    const ctx = { params: Promise.resolve({ storeId: "sweets", cartId: "sweets-draft" }) };

    // 1. Empty store has no last invoice -> NO_COMMITTED_INVOICE
    const pEmpty = await (
      await commands(
        post("/api/v1/stores/sweets/carts/sweets-draft/commands", {
          commandId: "m6-p1",
          source: "voice",
          expectedVersion: 0,
          text: "Print the last invoice",
          locale: "en-IN",
        }),
        ctx,
      )
    ).json();
    expect(pEmpty.outcomes[0]).toMatchObject({
      intent: "PRINT_INVOICE",
      status: "rejected",
      reasonCode: "NO_COMMITTED_INVOICE",
    });

    // 2. Populated open cart must reject print (UNCOMMITTED_BILL) and protect draft on new bill (NON_EMPTY_DRAFT)
    await commands(
      post("/api/v1/stores/sweets/carts/sweets-draft/commands", {
        commandId: "m6-p2",
        source: "text",
        expectedVersion: 0,
        text: "चार समोसे डाल दो",
        locale: "hi-IN",
      }),
      ctx,
    );

    const pOpen = await (
      await commands(
        post("/api/v1/stores/sweets/carts/sweets-draft/commands", {
          commandId: "m6-p3",
          source: "voice",
          expectedVersion: 1,
          text: "बिल प्रिंट कर दो",
          locale: "hi-IN",
        }),
        ctx,
      )
    ).json();
    expect(pOpen.outcomes[0]).toMatchObject({
      intent: "PRINT_INVOICE",
      status: "rejected",
      reasonCode: "UNCOMMITTED_BILL",
    });

    const nOpen = await (
      await commands(
        post("/api/v1/stores/sweets/carts/sweets-draft/commands", {
          commandId: "m6-n1",
          source: "voice",
          expectedVersion: 1,
          text: "नया बिल शुरू करो",
          locale: "hi-IN",
        }),
        ctx,
      )
    ).json();
    expect(nOpen.outcomes[0]).toMatchObject({
      intent: "START_NEW_BILL",
      status: "rejected",
      reasonCode: "NON_EMPTY_DRAFT",
    });
    expect(nOpen.clientAction).toEqual({ kind: "PROMPT_NEW_BILL" });
    expect(nOpen.cart.items).toHaveLength(1);
  });
});
