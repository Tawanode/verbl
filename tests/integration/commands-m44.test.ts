import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as commands } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/commands/route";
import type { CartSnapshot } from "@/application/cart";
import type { Outcome } from "@/application/cart-contracts";
import type { CatalogueEntry } from "@/application/repositories";
import { cartService } from "@/infrastructure/db/cart-service";
import { closeDatabase, database } from "@/infrastructure/db/connection.mts";
import { repository } from "@/infrastructure/db/repository";
import { selectBestTranscriptAlternative } from "@/intelligence/alternatives";
import { generatePhoneticRecoveryCandidates } from "@/intelligence/phonetic-recovery";
import { buildWhisperContextVocabulary } from "@/voice/whisper-context";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "verbl-m44-"));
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
async function say(store: Store, text: string, source: "voice" | "text" = "voice") {
  const res = await commands(
    post({
      commandId: randomUUID(),
      source,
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

const MANDATORY_FRACTIONS: Array<[string, number]> = [
  ["सवा सात सौ ग्राम काजू कतली", 725],
  ["साढ़े सात सौ ग्राम काजू कतली", 750],
  ["पौने आठ सौ ग्राम काजू कतली", 775],
  ["सवा आठ सौ ग्राम काजू कतली", 825],
  ["साढ़े आठ सौ ग्राम काजू कतली", 850],
  ["पौने नौ सौ ग्राम काजू कतली", 875],
  ["सवा नौ सौ ग्राम काजू कतली", 925],
  ["साढ़े नौ सौ ग्राम काजू कतली", 950],
];

const conversation = [
  "Hello", "Hi", "हेलो", "नमस्ते", "हाँ", "ठीक है", "अच्छा",
  "सुन रहे हो", "Can you understand me?", "It is raining outside", "कल सात बजे मिलेंगे",
];

it("preserves cart lines, revision and dialogue slots when conversation contains no order", async () => {
  for (const withPending of [false, true]) {
    if (withPending) {
      await say("sweets", "चार समोसे डाल दो");
      await say("sweets", "काजू कतली डाल दो");
    }
    const before = snap("sweets");
    for (const phrase of conversation) {
      const response = await say("sweets", phrase);
      expect(response.outcomes, phrase).toMatchObject([{ intent: "NO_ACTION", status: "rejected" }]);
      expect(response.cart, phrase).toMatchObject({
        items: before.items, pending: before.pending, version: before.version, totalMinor: before.totalMinor,
      });
      expect(response.feedback).toBe("No valid billing command was recognized.");
    }
  }
  expect(database().prepare("SELECT COUNT(*) FROM invoices").pluck().get()).toBe(0);
});

it("requires evidence of the proposed intent in the primary voice transcript", async () => {
  await say("sweets", "चार समोसे डाल दो");
  await say("sweets", "काजू कतली डाल दो");
  const before = snap("sweets");
  const catalogue = repository(database()).catalogue("sweets");
  for (const primary of ["हेलो", "हाँ", "Can you understand me?", "It is raining outside"]) {
    for (const alternative of ["discard pending", "undo", "चार समोसे", "remove samosa", "बिल बना दे"]) {
      expect(selectBestTranscriptAlternative([{ text: primary }, { text: alternative }], catalogue, before))
        .toEqual({ status: "selected", text: primary, reason: "primary" });
    }
  }
  const result = await say("sweets", "समोसे बता दो");
  expect(result.outcomes).toMatchObject([{ intent: "NO_ACTION", status: "rejected" }]);
  expect(result.cart).toMatchObject({ items: before.items, pending: before.pending, version: before.version });
});

it.each(MANDATORY_FRACTIONS)(
  "preserves exact distinction for %s => %i g cleanly",
  async (transcript, grams) => {
    const res = await say("sweets", transcript);
    expect(res.outcomes[0]).toMatchObject({ intent: "ADD_ITEM", status: "applied" });
    expect(res.cart.items[0].qty_base).toBe(grams);
    expect(res.cart.totalMinor).toBe(grams * 100);
    expect(res.cart.pending).toHaveLength(0);
    await say("sweets", "undo");
  },
);

it("recovers Case B multi-slot Hindi ASR errors ('शादे 800 ग्राम काजू कत्री ताल दो') safely via command API", async () => {
  const recovered = await say("sweets", "शादे 800 ग्राम काजू कत्री ताल दो", "voice");
  expect(recovered.outcomes[0]).toMatchObject({ intent: "ADD_ITEM", status: "applied" });
  expect(recovered.cart.items).toHaveLength(1);
  expect(recovered.cart.items[0].variant_id).toBe("sweets-S01");
  expect(recovered.cart.items[0].qty_base).toBe(850);
  expect(recovered.cart.totalMinor).toBe(85000);
  expect(recovered.cart.pending).toHaveLength(0);
  expect(recovered.diagnostics?.originalTranscript).toBe("शादे 800 ग्राम काजू कत्री ताल दो");
  expect(recovered.diagnostics?.normalizedTranscript).toBe("850 ग्राम काजू कतली डाल दो");

  // Also works dynamically for non-hardcoded custom store catalogues (store-agnostic phonetic recovery)
  const customCatalogue: CatalogueEntry[] = [
    {
      productId: "pharma-p1",
      variantId: "pharma-v1",
      sku: "P01",
      name: "Paracetamol Syrup",
      label: "Paracetamol Syrup",
      barcode: null,
      dimension: "VOLUME",
      displayUnit: "mL",
      priceBasisQty: 100,
      rateMinor: 5000,
      stockQty: 2000,
      revision: 1,
      lowStockQty: 100,
      attributes: {},
      aliases: [{ alias: "पैरासिटामोल सिरप", locale: "hi-IN" }],
    },
  ];
  const vocab = buildWhisperContextVocabulary(customCatalogue);
  expect(vocab.initialPrompt).toContain("पैरासिटामोल सिरप");
  expect(vocab.initialPrompt).toContain("सवा");
  expect(vocab.initialPrompt).not.toMatch(/\b750\b|\b725\b/);

  const customRecovery = selectBestTranscriptAlternative(
    [{ text: "शादे 800 मिली पैरासिटामोल सिरप ताल दो" }],
    customCatalogue,
    null,
  );
  expect(customRecovery).toEqual({
    status: "selected",
    text: "साढ़े 800 मिली पैरासिटामोल सिरप डाल दो",
    reason: "alternative_matched",
  });
});

it("enforces mandatory M4.4 numerical, phonetic, and financial safety boundaries", async () => {
  // 1. Accurately recognized 750 g stays 750 g; accurately recognized 725 g stays 725 g
  const r750 = await say("sweets", "750 gm Kaju Katli");
  expect(r750.cart.items[0].qty_base).toBe(750);
  await say("sweets", "undo");

  const r725 = await say("sweets", "725 gm Kaju Katli");
  expect(r725.cart.items[0].qty_base).toBe(725);
  await say("sweets", "undo");

  // 2. Sawa vs Sadhe remain disjoint in phonetic recovery
  const catalogue = repository(database()).catalogue("sweets");
  const shavaCandidates = generatePhoneticRecoveryCandidates("शवा 700 ग्राम काजू कतली", catalogue);
  expect(shavaCandidates.some((c) => c.includes("साढ़े"))).toBe(false);
  expect(shavaCandidates.some((c) => c.includes("सवा"))).toBe(true);

  const shadeCandidates = generatePhoneticRecoveryCandidates("शादे 800 ग्राम काजू कतली", catalogue);
  expect(shadeCandidates.some((c) => c.includes("सवा"))).toBe(false);
  expect(shadeCandidates.some((c) => c.includes("साढ़े"))).toBe(true);

  // 3. Low-confidence differing numerical alternatives surface conflict rather than guessing
  const conflict = selectBestTranscriptAlternative(
    [
      { text: "750 gm Kaju Katli", confidence: 0.42 },
      { text: "सवा सात सौ ग्राम काजू कतली", confidence: 0.88 },
    ],
    catalogue,
    null,
    true,
  );
  expect(conflict.status).toBe("conflict");

  // 4. Unrelated conversational speech does NOT become a product
  const chitchat = await say("sweets", "अरे ठीक है और हाँ करदो");
  expect(chitchat.outcomes[0].status).toBe("rejected");
  expect(chitchat.cart.items).toHaveLength(0);
  expect(chitchat.cart.pending).toHaveLength(0);

  // 5. Protected modifier boundary: "शादे" before non-numeric word does NOT rewrite to "साढ़े"
  const protectedMod = generatePhoneticRecoveryCandidates("शादे बर्फी मोदक", catalogue);
  expect(protectedMod.some((c) => c.includes("साढ़े"))).toBe(false);

  // 6. Real grocery product words are never wrongly mutated into verbs
  const groceryCat = repository(database()).catalogue("grocery");
  const dalCandidate = generatePhoneticRecoveryCandidates("2 kilo dal chawal", groceryCat);
  expect(dalCandidate.some((c) => c.includes("डाल"))).toBe(false);

  // 7. Store isolation + explicit checkout confirmation invariant
  await say("sweets", "सवा सात सौ ग्राम काजू कतली");
  expect(snap("grocery").items).toHaveLength(0);
  const chk = await say("sweets", "बिल बना दो");
  expect(chk.outcomes[0]).toMatchObject({ intent: "PREPARE_CHECKOUT", status: "applied" });
  expect(database().prepare("SELECT COUNT(*) FROM invoices").pluck().get()).toBe(0);
});
