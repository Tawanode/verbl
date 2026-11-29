import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as actionsRoute } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/actions/route";
import { POST as commandsRoute } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/commands/route";
import type { CartSnapshot } from "@/application/cart";
import type { Outcome } from "@/application/cart-contracts";
import { cartService } from "@/infrastructure/db/cart-service";
import { closeDatabase, database } from "@/infrastructure/db/connection.mts";
import { parseTranscript } from "@/intelligence/parser";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "verbl-m442-"));
  vi.stubEnv("DATABASE_PATH", join(dir, "store.db"));
});
afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore transient Windows handle lock after connection close
  }
});

type Store = "sweets" | "grocery";

function ctx(storeId: Store, cartId = `${storeId}-draft`) {
  return { params: Promise.resolve({ storeId, cartId }) };
}

function snap(store: Store, cartId = `${store}-draft`) {
  return cartService(database()).snapshot(store, cartId);
}

async function say(
  store: Store,
  text: string,
  options: { source?: "voice" | "text"; commandId?: string; cartId?: string; expectedVersion?: number } = {},
) {
  const cartId = options.cartId ?? `${store}-draft`;
  const pre = snap(store, cartId);
  const res = await commandsRoute(
    new Request("http://localhost/api/v1", {
      method: "POST",
      body: JSON.stringify({
        commandId: options.commandId ?? randomUUID(),
        source: options.source ?? "voice",
        expectedVersion: options.expectedVersion ?? pre.version,
        text,
        locale: "hi-IN",
      }),
    }),
    ctx(store, cartId),
  );
  const body = (await res.json()) as {
    commandId: string;
    cartVersion: number;
    cart: CartSnapshot;
    outcomes: Outcome[];
    pendingClarifications: CartSnapshot["pending"];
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

it("Defect A & Case A: preserves half operation on fuzzy cart target ('काजू कजली का आधा करदो') and executes 1000g -> 500g cleanly on confirmation", async () => {
  await say("sweets", "चार समोसे और एक किलो काजू कतली डाल दो", { source: "text" });
  expect(snap("sweets").totalMinor).toBe(106000);

  // Fuzzy cart target asks targeted clarification preserving the half operation (never discards or mis-mutates Samosa)
  const pendingRes = await say("sweets", "काजू कजली का आधा करदो");
  expect(pendingRes.outcomes[0]).toMatchObject({
    intent: "SET_QUANTITY",
    status: "ambiguous",
    reasonCode: "FUZZY_MATCH",
  });
  expect(pendingRes.feedback).toBe("काजू कतली का आधा कर दूँ?");
  expect(pendingRes.pendingClarifications).toHaveLength(1);
  expect(pendingRes.pendingClarifications[0].candidateIds).toEqual(["sweets-S01"]);
  expect(pendingRes.cart.totalMinor).toBe(106000);

  // Unrelated greetings cannot confirm or discard the open target confirmation
  const greet = await say("sweets", "हेलो");
  expect(greet.outcomes[0]).toMatchObject({ intent: "NO_ACTION", status: "rejected" });
  expect(snap("sweets").pending).toHaveLength(1);

  // Confirm with only the product name -> reduces Kaju Katli from 1000g to 500g, total ₹560
  const confirmed = await say("sweets", "काजू कतली");
  expect(confirmed.outcomes[0]).toMatchObject({ status: "applied", affectedVariantIds: ["sweets-S01"] });
  expect(confirmed.cart.pending).toHaveLength(0);
  const kaju = confirmed.cart.items.find((i) => i.variant_id === "sweets-S01");
  expect(kaju?.qty_base).toBe(500);
  expect(confirmed.cart.totalMinor).toBe(56000);

  // Undo restores both cart quantity (1000g) and pending clarification cleanly
  await say("sweets", "undo");
  expect(snap("sweets").items.find((i) => i.variant_id === "sweets-S01")?.qty_base).toBe(1000);
  expect(snap("sweets").pending).toHaveLength(1);

  // Explicit voice confirmation ("हाँ कर दो") also resolves single open TARGET clarification
  const confirmed2 = await say("sweets", "हाँ कर दो");
  expect(confirmed2.cart.items.find((i) => i.variant_id === "sweets-S01")?.qty_base).toBe(500);
  expect(confirmed2.cart.totalMinor).toBe(56000);

  // Unrelated non-cart item never arbitrarily mutates Samosa or Kaju Katli
  const unrelated = await say("sweets", "पनीर टिक्का का आधा करदो");
  expect(unrelated.outcomes[0]).toMatchObject({ intent: "SET_QUANTITY", status: "rejected", reasonCode: "LINE_NOT_FOUND" });
  expect(snap("sweets").totalMinor).toBe(56000);
});

it("Defect B & D, Cases B/C/L: resolves multi-error phonetic numerical spans without leaking modifiers into unknown products", async () => {
  // Case B: "सादे साथ सौ ग्राम काजू कतली" -> 750 g cleanly
  const b = await say("sweets", "सादे साथ सौ ग्राम काजू कतली");
  expect(b.outcomes[0]).toMatchObject({ intent: "ADD_ITEM", status: "applied", affectedVariantIds: ["sweets-S01"] });
  expect(b.cart.items[0].qty_base).toBe(750);
  expect(b.cart.totalMinor).toBe(75000);
  expect(b.cart.pending).toHaveLength(0);
  expect(b.diagnostics?.normalizedTranscript).toBe("750 ग्राम काजू कतली");
  await say("sweets", "undo");

  // Case C / Defect D: "सार्धे 800 ग्राम काजू कतली" -> 850 g cleanly, ZERO "सार्धे काजू कतली" unknown product
  const d = await say("sweets", "सार्धे 800 ग्राम काजू कतली");
  expect(d.outcomes[0]).toMatchObject({ intent: "ADD_ITEM", status: "applied", affectedVariantIds: ["sweets-S01"] });
  expect(d.cart.items[0].qty_base).toBe(850);
  expect(d.cart.totalMinor).toBe(85000);
  expect(d.cart.pending).toHaveLength(0);
  await say("sweets", "undo");

  // Unreliable modifier before exact non-round number ("सार्धे 750 ग्राम काजू कतली") -> quantity clarification on Kaju Katli, NEVER UNKNOWN_PRODUCT
  const brokenMod = await say("sweets", "सार्धे 750 ग्राम काजू कतली");
  expect(brokenMod.outcomes[0].reasonCode).not.toBe("UNKNOWN_PRODUCT");
  expect(brokenMod.cart.pending).toHaveLength(1);
  expect(brokenMod.cart.pending[0].kind).not.toBe("UNKNOWN_PRODUCT");
  expect(brokenMod.cart.pending[0].candidateIds).toEqual(["sweets-S01"]);
  await say("sweets", "discard pending");

  // Guard: "साथ समोसे" (without सौ/modifier) STILL prompts homophone [7, 60]; "सादे समोसे" does NOT become साढ़े
  const homophone = await say("sweets", "साथ समोसे और डाल दो");
  expect(homophone.outcomes[0].reasonCode).toBe("UNCERTAIN_NUMBER");
  const plainSamosa = parseTranscript("सादे समोसे");
  expect(plainSamosa.normalizedText).not.toContain("साढ़े");

  // Case L: clean 725 g and 750 g remain strictly disjoint
  const exact725 = await say("sweets", "सवा सात सौ ग्राम काजू कतली");
  expect(exact725.cart.items[0].qty_base).toBe(725);
  await say("sweets", "undo");
  const exact750 = await say("sweets", "साढ़े सात सौ ग्राम काजू कतली");
  expect(exact750.cart.items[0].qty_base).toBe(750);
});

it("Defect C, Cases D/F/G/H: guards single-utterance phrase repetition safely while allowing intentional repeated utterances and rejecting retries", async () => {
  // Case D (with commas): never blindly doubles 775 g to 1550 g and never throws UNSUPPORTED_NUMBER
  const repComma = await say("sweets", "पौने आठ सौ ग्राम काजू कतली, पौने आठ सौ ग्राम काजू कतली,");
  expect(repComma.outcomes[0]).toMatchObject({
    intent: "ADD_ITEM",
    status: "ambiguous",
    reasonCode: "UNCERTAIN_NUMBER",
  });
  expect(repComma.cart.items).toHaveLength(0);
  expect(repComma.pendingClarifications).toHaveLength(1);
  expect(repComma.pendingClarifications[0].candidateIds).toEqual(["sweets-S01"]);
  expect(repComma.feedback).toBe("775 ग्राम या 1550 ग्राम?");

  // Operator confirms single quantity ("775 ग्राम") -> 775 g Kaju Katli
  const pick775 = await say("sweets", "775 ग्राम");
  expect(pick775.cart.items[0].qty_base).toBe(775);
  expect(pick775.cart.totalMinor).toBe(77500);
  expect(pick775.cart.pending).toHaveLength(0);

  // Case D (without commas): concatenated verbatim repeat also clarifies cleanly instead of UNSUPPORTED_CLAUSE
  const repNoComma = await say("sweets", "पौने आठ सौ ग्राम काजू कतली पौने आठ सौ ग्राम काजू कतली");
  expect(repNoComma.outcomes[0]).toMatchObject({ intent: "ADD_ITEM", status: "ambiguous", reasonCode: "UNCERTAIN_NUMBER" });
  const clarifyId = repNoComma.pendingClarifications[0].id;
  // Touch confirm 1550 g
  const touchRes = await actionsRoute(
    new Request("http://localhost/api/v1", {
      method: "POST",
      body: JSON.stringify({
        commandId: randomUUID(),
        expectedVersion: snap("sweets").version,
        source: "touch",
        actions: [
          {
            kind: "RESOLVE_VARIANT",
            clarificationId: clarifyId,
            variantId: "sweets-S01",
            quantity: { value: 1550, unit: "g" },
          },
        ],
      }),
    }),
    ctx("sweets"),
  );
  expect(touchRes.status).toBe(200);
  expect(snap("sweets").items[0].qty_base).toBe(775 + 1550);

  // Case F (Positive control): 925g adds cleanly
  await say("sweets", "undo"); // undo touch resolve -> pending
  await say("sweets", "discard pending");
  await say("sweets", "950 ग्राम काजू कतली"); // 775 + 950 = 1725
  const pos = await say("sweets", "925 ग्राम काजू कतली");
  expect(pos.cart.items[0].qty_base).toBe(2650);
  expect(pos.cart.totalMinor).toBe(265000);

  // Case G & H: Intentional repeated separate utterances execute twice; replayed commandId does not duplicate
  const r1 = await say("sweets", "दो समोसे");
  const replayId = randomUUID();
  const r2PreVer = snap("sweets").version;
  const r2 = await say("sweets", "दो समोसे", { commandId: replayId, expectedVersion: r2PreVer });
  const r2Replay = await say("sweets", "दो समोसे", { commandId: replayId, expectedVersion: r2PreVer });
  expect(r1.cart.items.find((i) => i.variant_id === "sweets-S03")?.qty_base).toBe(2);
  expect(r2.cart.items.find((i) => i.variant_id === "sweets-S03")?.qty_base).toBe(4);
  expect(r2Replay.cart.items.find((i) => i.variant_id === "sweets-S03")?.qty_base).toBe(4);
  expect(r2Replay.cartVersion).toBe(r2.cartVersion);
});

it("Defect E & Cases E/I/J/K: executes compound clauses sequentially, reports partial failures safely, and handles unseen phonetic variants across grocery", async () => {
  // Case E: Initial 4 Samosas + "चार समोसे और डो समोसे हटा देना।" -> 6 Samosas, ₹90.00
  await say("sweets", "चार समोसे डाल दो", { source: "text" });
  const compound = await say("sweets", "चार समोसे और डो समोसे हटा देना।");
  expect(compound.outcomes).toHaveLength(2);
  expect(compound.outcomes[0]).toMatchObject({ intent: "ADD_ITEM", status: "applied" });
  expect(compound.outcomes[1]).toMatchObject({ intent: "DECREMENT_QUANTITY", status: "applied" });
  expect(compound.cart.items.find((i) => i.variant_id === "sweets-S03")?.qty_base).toBe(6);
  expect(compound.cart.totalMinor).toBe(9000);

  // Additional compound patterns from §9
  const c2 = await say("sweets", "चार समोसे और डाल दो फिर दो निकाल देना");
  expect(c2.cart.items.find((i) => i.variant_id === "sweets-S03")?.qty_base).toBe(8);

  // Partial failure with idempotent retry safety
  const partialId = randomUUID();
  const partialPreVer = snap("sweets").version;
  const partial = await say("sweets", "दो समोसे और दो रसगुल्ले हटा देना", { commandId: partialId, expectedVersion: partialPreVer });
  expect(partial.outcomes[0]).toMatchObject({ intent: "ADD_ITEM", status: "applied" });
  expect(partial.outcomes[1]).toMatchObject({ intent: "DECREMENT_QUANTITY", status: "rejected", reasonCode: "LINE_NOT_FOUND" });
  expect(partial.cart.items.find((i) => i.variant_id === "sweets-S03")?.qty_base).toBe(10);
  const partialRetry = await say("sweets", "दो समोसे और दो रसगुल्ले हटा देना", { commandId: partialId, expectedVersion: partialPreVer });
  expect(partialRetry.cart.items.find((i) => i.variant_id === "sweets-S03")?.qty_base).toBe(10);

  // Case I & J: Genuine unknown with cue persists UNKNOWN_PRODUCT; greetings mutate nothing
  const unk = await say("sweets", "दो किलो पनीर मसाला डाल दो");
  expect(unk.outcomes[0]).toMatchObject({ status: "ambiguous", reasonCode: "UNKNOWN_PRODUCT" });
  const preGreet = snap("sweets");
  for (const g of ["हेलो", "नमस्ते", "हाँ", "ठीक है", "अच्छा", "Hello"]) {
    const gr = await say("sweets", g);
    expect(gr.outcomes[0]).toMatchObject({ intent: "NO_ACTION", status: "rejected" });
    expect(gr.cart.totalMinor).toBe(preGreet.totalMinor);
    expect(gr.pendingClarifications).toHaveLength(1);
  }
  await say("sweets", "discard pending");

  // Grocery compound + pronoun resolution + Case K ambiguous target + unseen phonetic variants
  const riceFlow = await say("grocery", "दो किलो चावल डालो और उसमें से आधा किलो निकाल दो");
  expect(riceFlow.outcomes).toHaveLength(2);
  expect(riceFlow.cart.items.find((i) => i.variant_id === "grocery-G06")?.qty_base).toBe(1500);
  expect(riceFlow.cart.totalMinor).toBe(18000);

  await say("grocery", "एक मैगी चौदह वाली डाल दो", { source: "text" });
  await say("grocery", "दो मैगी अट्ठाईस वाली डाल दो", { source: "text" });
  const caseK = await say("grocery", "Maggi चार कर दो");
  expect(caseK.outcomes[0]).toMatchObject({ intent: "SET_QUANTITY", status: "rejected", reasonCode: "AMBIGUOUS_TARGET" });

  // Parameterized unseen phonetic variants on sweets + grocery
  const unseen: Array<[Store, string, string, number]> = [
    ["sweets", "शार्धे 900 ग्राम काजू कतली", "sweets-S01", 950],
    ["sweets", "पौने आट सौ ग्राम काजू कतली", "sweets-S01", 775],
    ["grocery", "डो लीटर तेल डाल दो", "grocery-G07", 2000],
  ];
  for (const [store, text, expectedVid, expectedDelta] of unseen) {
    const preQty = snap(store).items.find((i) => i.variant_id === expectedVid)?.qty_base ?? 0;
    const res = await say(store, text);
    expect(res.outcomes[0].status, text).toBe("applied");
    expect(res.cart.items.find((i) => i.variant_id === expectedVid)?.qty_base, text).toBe(preQty + expectedDelta);
  }

  expect(database().prepare("SELECT COUNT(*) FROM invoices").pluck().get()).toBe(0);
});
