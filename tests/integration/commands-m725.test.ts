import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as actionsPost } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/actions/route";
import { POST as commandPost } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/commands/route";
import { GET as inventoryGet } from "@/app/api/v1/stores/[storeId]/inventory/route";
import type { CartSnapshot } from "@/application/cart";
import type { Outcome } from "@/application/cart-contracts";
import { closeDatabase } from "@/infrastructure/db/connection.mts";

let activeTempDir: string | null = null;

function freshEnv() {
  if (activeTempDir) {
    closeDatabase();
    rmSync(activeTempDir, { recursive: true, force: true });
    activeTempDir = null;
  }
  activeTempDir = mkdtempSync(join(tmpdir(), "verbl-m725-"));
  vi.stubEnv("DATABASE_PATH", join(activeTempDir, "store.db"));
}

const json = (body: unknown) =>
  new Request("http://test/api", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const ctx = (storeId = "sweets", cartId?: string) => ({
  params: Promise.resolve({ storeId, cartId: cartId ?? `${storeId}-draft` }),
});

async function turn(
  storeId: string,
  expectedVersion: number,
  text: string,
  locale = "en-IN",
  activeClarificationId?: string,
) {
  const payload: Record<string, unknown> = {
    commandId: randomUUID(),
    source: "voice",
    expectedVersion,
    text,
    locale,
  };
  if (activeClarificationId) payload.activeClarificationId = activeClarificationId;
  const res = await commandPost(json(payload), ctx(storeId));
  const body = (await res.json()) as {
    cartVersion: number;
    cart: CartSnapshot;
    outcomes: Outcome[];
    pendingClarifications: CartSnapshot["pending"];
    feedback: string;
  };
  expect(res.status, text).toBe(200);
  return body;
}

afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
  if (activeTempDir) {
    rmSync(activeTempDir, { recursive: true, force: true });
    activeTempDir = null;
  }
});

describe("M7.2.5 English acceptance fixtures A–J against seeded SQLite", () => {
  it("Fixture A–D: resolves controlled Indian-English Sweet Shop orders directly to authoritative totals", async () => {
    freshEnv();
    const a = await turn("sweets", 0, "Add one kilogram of kaju kathli");
    expect(a.pendingClarifications).toHaveLength(0);
    expect(a.cart.items[0]).toMatchObject({ sku: "S01", qty_base: 1000 });
    expect(a.cart.totalMinor).toBe(100000);

    freshEnv();
    const b = await turn("sweets", 0, "Add one kilogram of moti choor ladoo");
    expect(b.pendingClarifications).toHaveLength(0);
    expect(b.cart.items[0]).toMatchObject({ sku: "S02", qty_base: 1000 });
    expect(b.cart.totalMinor).toBe(40000);

    freshEnv();
    const c = await turn("sweets", 0, "Add two kilograms of motichur laddoo and three samosas");
    expect(c.pendingClarifications).toHaveLength(0);
    expect(c.cart.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sku: "S02", qty_base: 2000 }),
        expect.objectContaining({ sku: "S03", qty_base: 3 }),
      ]),
    );
    expect(c.cart.totalMinor).toBe(84500);

    freshEnv();
    const d = await turn(
      "sweets",
      0,
      "Add one kilogram of kaju katlee, one kilogram of motichoor ladoo and one box of rasmalai",
    );
    expect(d.pendingClarifications).toHaveLength(0);
    expect(d.cart.items).toHaveLength(3);
    expect(d.cart.totalMinor).toBe(152000);
  });

  it("Fixture E: exact human failed transcript resolves Kaju Katli cleanly and confirms Motichoor via voice", async () => {
    freshEnv();
    const first = await turn("sweets", 0, "Add one kilogram of kaju kathli and 1 kilo muti");
    expect(first.cart.items).toHaveLength(1);
    expect(first.cart.items[0]).toMatchObject({ sku: "S01", qty_base: 1000 });
    expect(first.cart.totalMinor).toBe(100000);
    expect(first.pendingClarifications).toHaveLength(1);
    expect(first.pendingClarifications[0].candidateIds).toEqual(["sweets-S02"]);
    expect(first.feedback).toContain("muti");
    expect(first.feedback).toContain("Motichoor Laddu");

    const confirmed = await turn("sweets", first.cartVersion, "Confirm");
    expect(confirmed.pendingClarifications).toHaveLength(0);
    expect(confirmed.cart.items).toHaveLength(2);
    expect(confirmed.cart.totalMinor).toBe(140000);
    expect(confirmed.feedback).toContain("Motichoor Laddu");

    freshEnv();
    const s2 = await turn("sweets", 0, "Add 1 kilo muti");
    const c2 = await turn("sweets", s2.cartVersion, "Yes, that's correct");
    expect(c2.pendingClarifications).toHaveLength(0);
    expect(c2.cart.totalMinor).toBe(40000);

    freshEnv();
    const s3 = await turn("sweets", 0, "Add 1 kilo muti");
    const c3 = await turn("sweets", s3.cartVersion, "हाँ, डाल दो");
    expect(c3.pendingClarifications).toHaveLength(0);
    expect(c3.cart.totalMinor).toBe(40000);
  });

  it("Fixture F: multiple pending suggestions confirm only ONE active item at a time and support targeted discard", async () => {
    freshEnv();
    const twoPending = await turn("sweets", 0, "Add 1 kg kaju katly and 1 kilo muti");
    expect(twoPending.cart.items).toHaveLength(0);
    expect(twoPending.pendingClarifications).toHaveLength(2);
    expect(twoPending.feedback).toContain("2 product suggestions");

    const afterFirstConfirm = await turn(
      "sweets",
      twoPending.cartVersion,
      "Confirm",
      "en-IN",
      twoPending.pendingClarifications[0].id,
    );
    expect(afterFirstConfirm.cart.items).toHaveLength(1);
    expect(afterFirstConfirm.cart.totalMinor).toBe(100000);
    expect(afterFirstConfirm.pendingClarifications).toHaveLength(1);
    expect(afterFirstConfirm.feedback).toContain("Motichoor Laddu");

    const afterDiscard = await turn(
      "sweets",
      afterFirstConfirm.cartVersion,
      "Discard the Motichoor suggestion",
    );
    expect(afterDiscard.pendingClarifications).toHaveLength(0);
    expect(afterDiscard.cart.items).toHaveLength(1);
    expect(afterDiscard.cart.totalMinor).toBe(100000);

    // Multi-candidate AMBIGUOUS_SKU (e.g. Good Day): generic "Confirm" remains inert
    freshEnv();
    const ambig = await turn("grocery", 0, "2 Good Day");
    expect(ambig.pendingClarifications).toHaveLength(1);
    expect(ambig.pendingClarifications[0].candidateIds.length).toBeGreaterThan(1);
    const inertConfirm = await turn("grocery", ambig.cartVersion, "Confirm");
    expect(inertConfirm.cart.items).toHaveLength(0);
    expect(inertConfirm.pendingClarifications).toHaveLength(1);

    const picked = await turn("grocery", inertConfirm.cartVersion, "Select the first suggestion");
    expect(picked.pendingClarifications).toHaveLength(0);
    expect(picked.cart.items).toHaveLength(1);
  });

  it("Fixtures G–J: scaling, removal, read-only total query, and safety boundaries", async () => {
    freshEnv();
    const invBefore = await (
      await inventoryGet(new Request("http://test/api"), { params: Promise.resolve({ storeId: "sweets" }) })
    ).json();
    const s01Before = invBefore.items.find((x: { sku: string }) => x.sku === "S01").stockQty;

    const init = await turn("sweets", 0, "Add one kilogram of kaju kathli and 3 samosas");
    expect(init.cart.totalMinor).toBe(104500);

    const g = await turn("sweets", init.cartVersion, "Make the kaju kathli half");
    expect(g.cart.items.find((i) => i.sku === "S01")?.qty_base).toBe(500);
    expect(g.cart.totalMinor).toBe(54500);

    const h = await turn("sweets", g.cartVersion, "Remove two samosas");
    expect(h.cart.items.find((i) => i.sku === "S03")?.qty_base).toBe(1);
    expect(h.cart.totalMinor).toBe(51500);

    const i = await turn("sweets", h.cartVersion, "What is the total?");
    expect(i.cartVersion).toBe(h.cartVersion);
    expect(i.cart.totalMinor).toBe(51500);
    expect(i.feedback).toContain("₹515.00");
    const invAfter = await (
      await inventoryGet(new Request("http://test/api"), { params: Promise.resolve({ storeId: "sweets" }) })
    ).json();
    expect(invAfter.items.find((x: { sku: string }) => x.sku === "S01").stockQty).toBe(s01Before);

    const j1 = await turn("sweets", i.cartVersion, "Add 1 kg moon pebble");
    expect(j1.pendingClarifications[0]?.kind).toBe("UNKNOWN_PRODUCT");
    expect(j1.cart.totalMinor).toBe(51500);

    const j2 = await turn("sweets", j1.cartVersion, "Add 1 kg samosa");
    expect(j2.outcomes[0]).toMatchObject({ status: "rejected", reasonCode: "INVALID_UNIT" });

    const j3 = await turn("sweets", j2.cartVersion, "Add 7:30 gram kaju katli");
    expect(j3.outcomes[0]).toMatchObject({ status: "ambiguous", reasonCode: "UNCERTAIN_NUMBER" });

    const noop = await turn("sweets", j3.cartVersion, "Confirm");
    expect(noop.outcomes[0]).toMatchObject({ status: "rejected", reasonCode: "NO_ACTION" });

    const cRes = await actionsPost(
      json({ commandId: randomUUID(), expectedVersion: j3.cartVersion, source: "touch", actions: [{ kind: "CANCEL_CART" }] }),
      ctx("sweets"),
    );
    expect(cRes.status).toBe(200);
  });
});
