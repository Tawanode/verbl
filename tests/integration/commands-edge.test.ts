import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as commands } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/commands/route";
import { POST as actions } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/actions/route";
import { POST as quote } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/quote/route";
import { POST as checkout } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/checkout/route";
import type { CartSnapshot } from "@/application/cart";
import type { Outcome } from "@/application/cart-contracts";
import { cartService } from "@/infrastructure/db/cart-service";
import { closeDatabase, database } from "@/infrastructure/db/connection.mts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "verbl-cmd-edge-"));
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
async function say(store: Store, text: string) {
  const res = await commands(
    post({
      commandId: randomUUID(),
      source: "voice",
      expectedVersion: snap(store).version,
      text,
      locale: "hi-IN",
    }),
    ctx(store),
  );
  const body = (await res.json()) as {
    cartVersion: number;
    cart: CartSnapshot;
    outcomes: Outcome[];
    feedback: string;
  };
  expect(res.status).toBe(200);
  return body;
}

it("X39 requires explicit confirmation for fuzzy suggestions before billing", async () => {
  const fuzzy = await say("sweets", "please add 500 gram kaju katlee");
  expect(fuzzy.outcomes[0]).toMatchObject({
    intent: "ADD_ITEM",
    status: "ambiguous",
    reasonCode: "FUZZY_MATCH",
  });
  expect(fuzzy.cart.items).toEqual([]);
  expect(fuzzy.cart.pending[0].candidateIds).toEqual(["sweets-S01"]);

  const confirmed = await actions(
    post({
      commandId: randomUUID(),
      expectedVersion: fuzzy.cartVersion,
      source: "touch",
      actions: [
        {
          kind: "RESOLVE_VARIANT",
          clarificationId: fuzzy.cart.pending[0].id,
          variantId: "sweets-S01",
        },
      ],
    }),
    ctx("sweets"),
  );
  expect(confirmed.status).toBe(200);
  expect(snap("sweets")).toMatchObject({ totalMinor: 50000, pending: [] });
});

it("handles contextual bare increment, dependent clause safety, and cross-store isolation (X46)", async () => {
  await say("sweets", "bhaiya give me 2 pieces samosa");
  const inc = await say("sweets", "do aur daal do");
  expect(inc.cart.items[0].qty_base).toBe(4);
  expect(inc.cart.totalMinor).toBe(6000);

  // Adding a second line makes bare "do aur daal do" ambiguous
  await say("sweets", "1 rasmalai box");
  const ambig = await say("sweets", "do aur daal do");
  expect(ambig.outcomes[0]).toMatchObject({ status: "rejected", reasonCode: "AMBIGUOUS_TARGET" });
  expect(ambig.cart.items).toHaveLength(2);

  // Cross-store isolation: sweets cart cannot match grocery SKU/product
  const cross = await say("sweets", "two Good Day 50 wale");
  expect(cross.outcomes[0]).toMatchObject({ status: "ambiguous", reasonCode: "UNKNOWN_PRODUCT" });
  expect(cross.cart.pending[0].candidateIds).toEqual([]);

  // Dependent clause safety in grocery
  await say("grocery", "one Maggi chaudah wale");
  const dep = await say("grocery", "two Maggi and Maggi chaar kar do");
  expect(dep.outcomes[0]).toMatchObject({ status: "ambiguous", reasonCode: "AMBIGUOUS_SKU" });
  expect(dep.outcomes[1]).toMatchObject({ status: "rejected", reasonCode: "DEPENDENT_CLAUSE" });
  expect(snap("grocery").items[0].qty_base).toBe(1);
});

it("X28, X29, X40, X44, X58, X59 enforce limits, inactive variants, and treat hostile strings safely", async () => {
  // X28: > 500 chars
  const overChars = await commands(
    post({ commandId: randomUUID(), source: "text", expectedVersion: 0, text: "a".repeat(501), locale: "en-IN" }),
    ctx("sweets"),
  );
  expect(overChars.status).toBe(422);

  // X29: > 12 clauses
  const thirteen = Array.from({ length: 13 }, () => "1 samosa").join(", ");
  const overClauses = await commands(
    post({ commandId: randomUUID(), source: "text", expectedVersion: 0, text: thirteen, locale: "en-IN" }),
    ctx("sweets"),
  );
  expect(overClauses.status).toBe(422);

  // X44: invalid JSON
  const badJson = await commands(
    new Request("http://localhost/api/v1", { method: "POST", body: "{broken" }),
    ctx("sweets"),
  );
  expect(badJson.status).toBe(400);

  // X40: inactive variant cannot be billed even by exact alias
  database().exec("UPDATE product_variants SET active=0 WHERE id='sweets-S03'");
  const disabled = await say("sweets", "two samose");
  expect(disabled.outcomes[0].status).not.toBe("applied");
  expect(snap("sweets").items).toEqual([]);

  // X58 / X59: SQL-like / HTML-like strings do not execute SQL or invent SKUs
  const sqlAttempt = await say("grocery", "one '; DROP TABLE invoices;--");
  expect(sqlAttempt.outcomes[0].status).not.toBe("applied");
  const htmlAttempt = await say("grocery", "one <script>alert</script>");
  expect(htmlAttempt.outcomes[0]).toMatchObject({ status: "ambiguous", reasonCode: "UNKNOWN_PRODUCT" });
  expect(database().prepare("SELECT COUNT(*) FROM product_variants").pluck().get()).toBe(40);
});

it("completes full sweet-shop voice-to-checkout flow using quote and explicit confirmation", async () => {
  await say("sweets", "750 gram kaju katli, adha kilo motichoor laddu aur chhe samose");
  await say("sweets", "samose chaar kar do");
  await say("sweets", "undo");
  const prep = await say("sweets", "bill banao");
  expect(prep.outcomes[0]).toMatchObject({ intent: "PREPARE_CHECKOUT", status: "applied" });
  expect(prep.cart.totalMinor).toBe(104000);
  expect(database().prepare("SELECT COUNT(*) FROM invoices").pluck().get()).toBe(0);

  const qRes = await quote(
    post({ expectedVersion: prep.cartVersion, settlementKind: "CASH", customerId: null }),
    ctx("sweets"),
  );
  const qBody = (await qRes.json()) as { quoteFingerprint: string; totalMinor: number };
  expect(qRes.status).toBe(200);
  expect(qBody.totalMinor).toBe(104000);

  const cRes = await checkout(
    post({
      expectedVersion: prep.cartVersion,
      settlementKind: "CASH",
      customerId: null,
      requestKey: "edge-sale-1",
      quoteFingerprint: qBody.quoteFingerprint,
      confirmed: true,
      fundsReceived: true,
    }),
    ctx("sweets"),
  );
  expect(cRes.status).toBe(200);
  expect(snap("sweets").status).toBe("CHECKED_OUT");
});

it("applies all 750g Kaju Katli Hindi/Hinglish/English variants cleanly without clarification", async () => {
  const expressions = [
    "साढ़े सात सौ ग्राम काजू कतली",
    "Sadhe saat sau gram kaju katli",
    "सात सौ पचास ग्राम काजू कतली",
    "Saat sau pachas gram kaju katli",
    "पौना किलो काजू कतली",
    "750 ग्राम काजू कतली",
    "750 gram kaju katli",
    "Seven hundred fifty grams Kaju Katli",
    "0.75 kg kaju katli",
  ];

  for (const expr of expressions) {
    const added = await say("sweets", expr);
    expect(added.outcomes[0], expr).toMatchObject({ intent: "ADD_ITEM", status: "applied" });
    expect(added.cart.pending, expr).toEqual([]);
    expect(added.cart.totalMinor, expr).toBe(75000);
    await say("sweets", "undo");
  }
});

it("handles Hindi compositional fractions, leading corrections, and short contextual replies cleanly", async () => {
  const s1 = await say("sweets", "आधा किलो मोतीचूर लड्डू और छह समोसे");
  expect(s1.outcomes.every((o) => o.status === "applied")).toBe(true);
  expect(s1.cart.totalMinor).toBe(29000);

  const s2 = await say("sweets", "नहीं, समोसे चार कर दो");
  expect(s2.outcomes[0]).toMatchObject({ intent: "SET_QUANTITY", status: "applied" });
  expect(s2.cart.totalMinor).toBe(26000);

  const s3 = await say("sweets", "दो समोसे और डाल दो");
  expect(s3.outcomes[0]).toMatchObject({ intent: "INCREMENT_QUANTITY", status: "applied" });
  expect(s3.cart.totalMinor).toBe(29000);

  for (const reply of ["pachas wala", "pacchas wala", "पचास वाला", "fifty", "the fifty one"]) {
    const asked = await say("grocery", "do Good Day");
    expect(asked.cart.pending).toHaveLength(1);
    const resolved = await say("grocery", reply);
    expect(resolved.outcomes[0], reply).toMatchObject({ intent: "RESOLVE_VARIANT", status: "applied" });
    expect(resolved.cart.pending).toEqual([]);
    expect(resolved.cart.totalMinor).toBe(10000);
    await say("grocery", "undo");
    await say("grocery", "undo");
  }

  const milkJalebi = await say("grocery", "दो लीटर दूध");
  expect(milkJalebi.outcomes[0]).toMatchObject({ intent: "ADD_ITEM", status: "applied" });
  expect(milkJalebi.cart.totalMinor).toBe(12000);
});
