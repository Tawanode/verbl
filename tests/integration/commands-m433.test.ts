import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as commands } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/commands/route";
import type { CartSnapshot } from "@/application/cart";
import type { Outcome } from "@/application/cart-contracts";
import { cartService } from "@/infrastructure/db/cart-service";
import { closeDatabase, database } from "@/infrastructure/db/connection.mts";
import { selectBestTranscriptAlternative } from "@/intelligence/alternatives";
import { repository } from "@/infrastructure/db/repository";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "verbl-m433-"));
  vi.stubEnv("DATABASE_PATH", join(dir, "store.db"));
});
afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

type Store = "sweets" | "grocery";
function ctx(storeId: Store, cartId = storeId + "-draft") {
  return { params: Promise.resolve({ storeId, cartId }) };
}
function post(body: unknown) {
  return new Request("http://localhost/api/v1", { method: "POST", body: JSON.stringify(body) });
}
function snap(store: Store) {
  return cartService(database()).snapshot(store, store + "-draft");
}
async function say(store: Store, text: string, commandId = randomUUID()) {
  const res = await commands(
    post({
      commandId,
      source: "voice",
      expectedVersion: snap(store).version,
      text,
      locale: "hi-IN",
    }),
    ctx(store),
  );
  const body = (await res.json()) as {
    commandId: string;
    cartVersion: number;
    cart: CartSnapshot;
    outcomes: Outcome[];
    feedback: string;
    diagnostics?: {
      originalTranscript: string;
      normalizedTranscript: string;
      providerId: string;
    };
  };
  expect(res.status).toBe(200);
  return body;
}

it("executes the M4.3.3 §12 frictionless Hindi fractional & time-repair workflow without pending confirmations", async () => {
  // Command 1: "साड़े 700 ग्राम काजू कतली" -> 750 g, ₹750.00, ZERO UNKNOWN_PRODUCT
  const c1 = await say("sweets", "साड़े 700 ग्राम काजू कतली");
  expect(c1.outcomes[0]).toMatchObject({ intent: "ADD_ITEM", status: "applied" });
  expect(c1.cart.items).toHaveLength(1);
  expect(c1.cart.items[0].qty_base).toBe(750);
  expect(c1.cart.totalMinor).toBe(75000);
  expect(c1.cart.pending).toHaveLength(0);
  expect(c1.diagnostics).toMatchObject({
    originalTranscript: "साड़े 700 ग्राम काजू कतली",
    normalizedTranscript: "750 ग्राम काजू कतली",
  });

  // Command 2: "8:30 सौ ग्राम और डालदो" -> 1,600 g, ₹1,600.00 directly
  const c2 = await say("sweets", "8:30 सौ ग्राम और डालदो");
  expect(c2.outcomes[0]).toMatchObject({ intent: "INCREMENT_QUANTITY", status: "applied" });
  expect(c2.cart.items[0].qty_base).toBe(1600);
  expect(c2.cart.totalMinor).toBe(160000);
  expect(c2.cart.pending).toHaveLength(0);

  // Command 3: "सवा 700 ग्राम निकाल दो" -> 875 g, ₹875.00
  const c3 = await say("sweets", "सवा 700 ग्राम निकाल दो");
  expect(c3.outcomes[0]).toMatchObject({ intent: "DECREMENT_QUANTITY", status: "applied" });
  expect(c3.cart.items[0].qty_base).toBe(875);
  expect(c3.cart.totalMinor).toBe(87500);
  expect(c3.cart.pending).toHaveLength(0);

  // Command 4: "साढ़े 900 ग्राम करदो" -> 950 g, ₹950.00
  const c4 = await say("sweets", "साढ़े 900 ग्राम करदो");
  expect(c4.outcomes[0]).toMatchObject({ intent: "SET_QUANTITY", status: "applied" });
  expect(c4.cart.items[0].qty_base).toBe(950);
  expect(c4.cart.totalMinor).toBe(95000);
  expect(c4.cart.pending).toHaveLength(0);

  // Command 5: "बिल बनादे" -> checkout review for ₹950 without committing invoice
  const c5 = await say("sweets", "बिल बनादे");
  expect(c5.outcomes[0]).toMatchObject({ intent: "PREPARE_CHECKOUT", status: "applied" });
  expect(c5.cart.totalMinor).toBe(95000);
  expect(c5.feedback).toContain("ready for review");
  expect(database().prepare("SELECT COUNT(*) FROM invoices").pluck().get()).toBe(0);

  // Also ensure voice_events diagnostics never stored raw user transcript text
  const events = database().prepare("SELECT * FROM voice_events").all();
  expect(JSON.stringify(events)).not.toContain("साड़े");
});

const FRACTIONAL_EXPRESSIONS: Array<[string, number]> = [
  ["साढ़े सात सौ ग्राम काजू कतली", 750],
  ["साड़े सात सौ ग्राम काजू कतली", 750],
  ["साढ़े 700 ग्राम काजू कतली", 750],
  ["साड़े 700 ग्राम काजू कतली", 750],
  ["साढे 700 ग्राम काजू कतली", 750],
  ["7:30 सौ ग्राम काजू कतली", 750],
  ["8:30 सौ ग्राम काजू कतली", 850],
  ["9:30 सौ ग्राम काजू कतली", 950],
  ["साढ़े 800 ग्राम काजू कतली", 850],
  ["साढ़े 900 ग्राम काजू कतली", 950],
  ["सवा 700 ग्राम काजू कतली", 725],
  ["पौने 800 ग्राम काजू कतली", 775],
  ["साढ़े ७०० ग्राम काजू कतली", 750],
  ["Sadhe 700 gram Kaju Katli", 750],
  ["Sawa 700 gram Kaju Katli", 725],
  ["साढ़े 7 सौ ग्राम काजू कतली", 750],
  ["साढ़े 8 सौ ग्राम काजू कतली", 850],
  ["Sawa 900 gram Kaju Katli", 925],
  ["७:३० सौ ग्राम काजू कतली", 750],
  ["7:30 हजार ग्राम काजू कतली", 7500],
  ["7:30 किलो काजू कतली", 7500],
  ["साढ़े 3000 ग्राम काजू कतली", 3500],
  ["सवा 2000 ग्राम काजू कतली", 2250],
  ["पौने 2000 ग्राम काजू कतली", 1750],
  ["सवा 600 ग्राम काजू कतली", 625],
  ["पौने 500 ग्राम काजू कतली", 475],
];

it.each(FRACTIONAL_EXPRESSIONS)(
  "executes %s directly via command API as %i grams without spurious confirmations",
  async (transcript, expectedGrams) => {
    const res = await say("sweets", transcript);
    expect(res.outcomes[0]).toMatchObject({ intent: "ADD_ITEM", status: "applied" });
    expect(res.cart.items).toHaveLength(1);
    expect(res.cart.items[0].variant_id).toBe("sweets-S01");
    expect(res.cart.items[0].qty_base).toBe(expectedGrams);
    expect(res.cart.totalMinor).toBe(expectedGrams * 100);
    expect(res.cart.pending).toHaveLength(0);
    await say("sweets", "undo");
  },
);

it("enforces negative safety cases (clock times, decimals, conflicting alternatives, incomplete modifiers, invalid counts, real unknowns)", async () => {
  // 1. Genuine clock times never become quantities or unknown products
  for (const clockText of ["7:30 pm", "at 7:30", "7:30 बजे", "10:15 baje"]) {
    const r = await say("sweets", clockText);
    expect(r.outcomes[0].status).toBe("rejected");
    expect(r.cart.items).toHaveLength(0);
    expect(r.cart.pending).toHaveLength(0);
  }

  // 2. Genuine decimal quantity "7.30 kg Kaju Katli" MUST mean 7.3 kg (7,300 g), NEVER 7.5 kg (7,500 g)
  const decKg = await say("sweets", "7.30 kg Kaju Katli");
  expect(decKg.outcomes[0]).toMatchObject({ intent: "ADD_ITEM", status: "applied" });
  expect(decKg.cart.items[0].qty_base).toBe(7300);
  await say("sweets", "undo");

  // 3. Conflicting ASR alternatives ("7:30 सौ ग्राम" -> 750 vs "सात सौ ग्राम" -> 700) surface conflict
  const catalogue = repository(database()).catalogue("sweets");
  const conflict = selectBestTranscriptAlternative(
    [{ text: "7:30 सौ ग्राम काजू कतली" }, { text: "सात सौ ग्राम काजू कतली" }],
    catalogue,
    null,
  );
  expect(conflict.status).toBe("conflict");

  // 4. Incomplete/ambiguous scale modifiers preserve valid Kaju Katli identity and ask quantity (NEVER UNKNOWN_PRODUCT)
  for (const broken of ["साढ़े ग्राम काजू कतली", "साड़े काजू कतली", "साढ़े 1500 ग्राम काजू कतली"]) {
    const r = await say("sweets", broken);
    expect(r.outcomes[0].reasonCode).not.toBe("UNKNOWN_PRODUCT");
    expect(r.cart.pending).toHaveLength(1);
    expect(r.cart.pending[0].kind).not.toBe("UNKNOWN_PRODUCT");
    expect(r.cart.pending[0].candidateIds).toEqual(["sweets-S01"]);
    await say("sweets", "discard pending");
  }

  // 5. Invalid fractional counts ("सवा समोसे", "साढ़े तीन समोसे") never bill fractional pieces
  for (const badCount of ["सवा समोसे", "साढ़े तीन समोसे"]) {
    const r = await say("sweets", badCount);
    expect(r.outcomes[0].status).toBe("rejected");
    expect(r.outcomes[0].reasonCode).toBe("INVALID_QUANTITY");
    expect(r.cart.items).toHaveLength(0);
  }

  // 6. Genuine unknown product still triggers UNKNOWN_PRODUCT
  const unk = await say("sweets", "दो काजू मून पेबल");
  expect(unk.outcomes[0]).toMatchObject({ status: "ambiguous", reasonCode: "UNKNOWN_PRODUCT" });
  expect(unk.cart.pending).toHaveLength(1);
  await say("sweets", "discard pending");
});

it("supports mixed-script fractional normalization across decrement, set, and multi-action commands", async () => {
  await say("sweets", "1 kg Kaju Katli");
  const dec = await say("sweets", "साढ़े सात सौ ग्राम काजू कतली हटा दो");
  expect(dec.cart.items[0].qty_base).toBe(250);

  const setQty = await say("sweets", "साढ़े 800 ग्राम काजू कतली कर दो");
  expect(setQty.cart.items[0].qty_base).toBe(850);

  const multi = await say("sweets", "सवा 100 ग्राम और डाल दो फिर 75 ग्राम कम कर दे");
  expect(multi.outcomes).toHaveLength(2);
  expect(multi.outcomes[0]).toMatchObject({ intent: "INCREMENT_QUANTITY", status: "applied" });
  expect(multi.outcomes[1]).toMatchObject({ intent: "DECREMENT_QUANTITY", status: "applied" });
  expect(multi.cart.items[0].qty_base).toBe(900);
});
