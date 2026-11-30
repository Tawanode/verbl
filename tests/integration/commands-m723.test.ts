import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as checkout } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/checkout/route";
import { POST as commands } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/commands/route";
import { POST as quote } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/quote/route";
import type { CartSnapshot } from "@/application/cart";
import type { Outcome } from "@/application/cart-contracts";
import { cartService } from "@/infrastructure/db/cart-service";
import { closeDatabase, database } from "@/infrastructure/db/connection.mts";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "verbl-m723-"));
  vi.stubEnv("DATABASE_PATH", join(dir, "store.db"));
});

afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

type Store = "sweets" | "grocery";

interface CommandApiResponse {
  commandId: string;
  cartVersion: number;
  cart: CartSnapshot;
  outcomes: Outcome[];
  pendingClarifications: CartSnapshot["pending"];
  feedback: string;
  normalized?: string;
}

async function runCmd(
  store: Store,
  text: string,
  options: { source?: "voice" | "text"; locale?: string; cartId?: string } = {},
): Promise<{ status: number; data: CommandApiResponse }> {
  const cartId = options.cartId ?? `${store}-draft`;
  const current = cartService(database()).snapshot(store, cartId);
  const response = await commands(
    new Request(`http://localhost/api/v1/stores/${store}/carts/${cartId}/commands`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        commandId: randomUUID(),
        source: options.source ?? "voice",
        expectedVersion: current.version,
        text,
        locale: options.locale ?? "hi-IN",
      }),
    }),
    { params: Promise.resolve({ storeId: store, cartId }) },
  );
  const data: CommandApiResponse = await response.json();
  return { status: response.status, data };
}

describe("M7.2.3 transactional multilingual billing & clarification reliability", () => {
  it("Phase A: speaks pure English feedback when locale is en-IN and Hinglish/Hindi feedback for hi-IN", async () => {
    const enRes = await runCmd("grocery", "Add 2 kg sugar", { locale: "en-IN" });
    expect(enRes.status).toBe(200);
    expect(enRes.data.feedback).toMatch(/Sugar/i);
    expect(enRes.data.feedback).not.toMatch(/[\u0900-\u097F]/u);

    const hiRes = await runCmd("grocery", "एक किलो चीनी डाल दो", { locale: "hi-IN" });
    expect(hiRes.status).toBe(200);
    expect(hiRes.data.feedback).toMatch(/[\u0900-\u097F]/u);
  });

  it("B1: creates pending unit clarification for 'एड 1 क काजू कतली' & adds 3 Samosas cleanly without UNKNOWN_PRODUCT 'क'", async () => {
    const res = await runCmd("sweets", "एड 1 क का काजू कतली एंड थ्री समोसा");
    expect(res.status).toBe(200);
    expect(res.data.cart.items).toHaveLength(1);
    expect(res.data.cart.items[0]).toMatchObject({
      sku: "S03",
      qty_base: 3,
      displayUnit: "piece",
    });
    expect(res.data.pendingClarifications).toHaveLength(1);
    expect(res.data.pendingClarifications[0]).toMatchObject({
      candidateIds: ["sweets-S01"],
      kind: "INVALID_UNIT",
      proposal: {
        missingSlot: "UNIT",
        repairOptions: [
          { label: "1 kg", quantity: { unit: "kg" } },
          { label: "1 gram", quantity: { unit: "g" } },
        ],
      },
    });
    expect(
      res.data.pendingClarifications.some(
        (p) =>
          p.kind === "UNKNOWN_PRODUCT" &&
          (p.proposal as { phrase?: string } | null)?.phrase?.trim() === "क",
      ),
    ).toBe(false);

    // Resolving with unit "kg" completes S01 cleanly
    const resolved = await runCmd("sweets", "kg");
    expect(resolved.status).toBe(200);
    expect(resolved.data.pendingClarifications).toHaveLength(0);
    expect(resolved.data.cart.items).toHaveLength(2);
    expect(resolved.data.cart.totalMinor).toBe(104500);
  });

  it("B2: decrements exactly 775g on '7:45 सौ ग्राम', and asks NUMBER_CONFIRM on ambiguous '7:45 ग्राम' without mutating cart", async () => {
    await runCmd("sweets", "एक किलो काजू कतली डाल दो");

    const ambiguous = await runCmd("sweets", "7:45 ग्राम काजू कतली निकाल दो");
    expect(ambiguous.status).toBe(200);
    expect(ambiguous.data.cart.items[0]?.qty_base).toBe(1000);
    expect(ambiguous.data.pendingClarifications).toHaveLength(1);
    expect(ambiguous.data.pendingClarifications[0]).toMatchObject({
      candidateIds: ["sweets-S01"],
      proposal: {
        missingSlot: "NUMBER_CONFIRM",
        repairOptions: [{ label: "775 ग्राम" }, { label: "7.75 ग्राम" }],
      },
    });
    expect(ambiguous.data.feedback).toContain("Did you mean 775 grams? (775 ग्राम या 7.75 ग्राम?)");

    // Dismissing ambiguous pending keeps 1000g intact, then exact '7:45 सौ ग्राम' reduces to 225g
    await runCmd("sweets", "पेंडिंग हटाओ");
    const exact = await runCmd("sweets", "7:45 सौ ग्राम काजू कतली निकाल दो");
    expect(exact.status).toBe(200);
    expect(exact.data.pendingClarifications).toHaveLength(0);
    expect(exact.data.cart.items[0]?.qty_base).toBe(225);
    expect(exact.data.cart.items[0]?.displayUnit).toBe("kg");
    expect(exact.data.cart.totalMinor).toBe(22500);
  });

  it("B3: undoes last draft command with 'पिछला कम वापस कर दो' while leaving committed invoices immutable", async () => {
    await runCmd("sweets", "एक किलो काजू कतली डाल दो");
    await runCmd("sweets", "दो समोसे डाल दो");
    expect(cartService(database()).snapshot("sweets", "sweets-draft").totalMinor).toBe(103000);

    const undone = await runCmd("sweets", "पिछला कम वापस कर दो");
    expect(undone.status).toBe(200);
    expect(undone.data.outcomes[0]).toMatchObject({ intent: "UNDO", status: "applied" });
    expect(undone.data.cart.totalMinor).toBe(100000);
    expect(undone.data.cart.items).toHaveLength(1);

    // Quote + commit checkout cleanly
    const snap = undone.data.cart;
    const qRes = await quote(
      new Request("http://localhost/api/v1/stores/sweets/carts/sweets-draft/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedVersion: snap.version,
          settlementKind: "CASH",
        }),
      }),
      { params: Promise.resolve({ storeId: "sweets", cartId: "sweets-draft" }) },
    );
    expect(qRes.status).toBe(200);
    const qData = await qRes.json();

    const chk = await checkout(
      new Request("http://localhost/api/v1/stores/sweets/carts/sweets-draft/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestKey: randomUUID(),
          expectedVersion: snap.version,
          settlementKind: "CASH",
          quoteFingerprint: qData.quoteFingerprint,
          confirmed: true,
          fundsReceived: true,
        }),
      }),
      { params: Promise.resolve({ storeId: "sweets", cartId: "sweets-draft" }) },
    );
    expect(chk.status).toBe(200);

    // Executing UNDO on the now-checked-out / empty draft must never alter the committed invoice
    const postUndo = await runCmd("sweets", "पिछला कम वापस कर दो");
    expect(postUndo.status).toBe(409);
  });

  it("Phase C: clears targeted or all pending clarifications without modifying confirmed cart items", async () => {
    await runCmd("sweets", "दो समोसे डाल दो");
    await runCmd("sweets", "दो ब्रेड और तीन चॉकलेट जोड़ो");
    const mid = cartService(database()).snapshot("sweets", "sweets-draft");
    expect(mid.items).toHaveLength(1);
    expect(mid.items[0].sku).toBe("S03");
    expect(mid.pending).toHaveLength(2);

    // Singular ambiguous dismiss with 2 pending items must not silently delete both
    const ambiguous = await runCmd("sweets", "इस पेंडिंग आइटम को हटाओ");
    expect(ambiguous.data.outcomes[0]).toMatchObject({
      intent: "DISCARD_PENDING",
      status: "rejected",
      reasonCode: "AMBIGUOUS_TARGET",
    });
    expect(ambiguous.data.pendingClarifications).toHaveLength(2);

    // Targeted pending dismiss removes only ब्रेड
    const targeted = await runCmd("sweets", "पेंडिंग ब्रेड हटाओ");
    expect(targeted.data.pendingClarifications).toHaveLength(1);
    expect(targeted.data.cart.items).toHaveLength(1);
    expect(targeted.data.cart.items[0].sku).toBe("S03");

    // Batch dismiss remaining pending without touching confirmed Samosa line
    await runCmd("sweets", "दो चिप्स जोड़ो");
    const clearedAll = await runCmd("sweets", "डिस्कार्ड अननोन प्रोडक्ट्स");
    expect(clearedAll.data.pendingClarifications).toHaveLength(0);
    expect(clearedAll.data.cart.items).toHaveLength(1);
    expect(clearedAll.data.cart.items[0]).toMatchObject({
      sku: "S03",
      qty_base: 2,
      displayUnit: "piece",
    });
    expect(clearedAll.data.feedback).toContain("कन्फर्म किए हुए सामान में कोई बदलाव नहीं किया गया");

    // Empty pending dismissal returns NO_PENDING_CLARIFICATION gracefully
    const emptyDismiss = await runCmd("sweets", "pending हटाओ");
    expect(emptyDismiss.data.outcomes[0]).toMatchObject({
      intent: "DISCARD_PENDING",
      status: "rejected",
      reasonCode: "NO_PENDING_CLARIFICATION",
    });
  });
});
