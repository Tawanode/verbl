import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as commandPost } from "@/app/api/v1/stores/[storeId]/carts/[cartId]/commands/route";
import type { CartSnapshot } from "@/application/cart";
import type { Outcome } from "@/application/cart-contracts";
import type { CommandClientAction } from "@/intelligence/contracts";
import { closeDatabase } from "@/infrastructure/db/connection.mts";

let activeTempDir: string | null = null;

function freshEnv() {
  if (activeTempDir) {
    closeDatabase();
    rmSync(activeTempDir, { recursive: true, force: true });
    activeTempDir = null;
  }
  activeTempDir = mkdtempSync(join(tmpdir(), "verbl-m727-"));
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
    clientAction?: CommandClientAction;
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

describe("M7.2.7 integration: incomplete command slot recovery & locale feedback", () => {
  it("Scenario D: prompts missing product for 'Add one kilogram of' and resolves via 'Motichoor Laddu.'", async () => {
    freshEnv();
    const ask = await turn("sweets", 0, "Add one kilogram of", "en-IN");
    expect(ask.outcomes[0]).toMatchObject({
      intent: "ADD_ITEM",
      status: "ambiguous",
      reasonCode: "MISSING_PRODUCT",
    });
    expect(ask.pendingClarifications).toHaveLength(1);
    expect(ask.cart.items).toEqual([]);
    expect(ask.cart.totalMinor).toBe(0);
    expect(ask.feedback).toBe("1 kilogram of which product?");
    expect(ask.feedback).not.toMatch(/[\u0900-\u097F]/u);

    const resolve = await turn("sweets", ask.cartVersion, "Motichoor Laddu.", "en-IN");
    expect(resolve.outcomes[0]).toMatchObject({
      intent: "RESOLVE_VARIANT",
      status: "applied",
    });
    expect(resolve.pendingClarifications).toEqual([]);
    expect(resolve.cart.items).toHaveLength(1);
    expect(resolve.cart.items[0]).toMatchObject({
      sku: "S02",
      qty_base: 1000,
    });
    expect(resolve.cart.totalMinor).toBe(40000);
    expect(resolve.feedback).not.toMatch(/[\u0900-\u097F]/u);
  });

  it("Scenario D2 & safeguards: handles 'Add two packets of', rejects unrelated speech, and does not leak quantity to full orders", async () => {
    freshEnv();
    const askPkt = await turn("grocery", 0, "Add two packets of", "en-IN");
    expect(askPkt.outcomes[0]).toMatchObject({
      intent: "ADD_ITEM",
      status: "ambiguous",
      reasonCode: "MISSING_PRODUCT",
    });
    expect(askPkt.feedback).toBe("2 packets of which product?");

    // Unrelated speech must NOT consume pending quantity slot
    const hello = await turn("grocery", askPkt.cartVersion, "Hello", "en-IN");
    expect(hello.outcomes[0]).toMatchObject({ intent: "NO_ACTION", status: "rejected" });
    expect(hello.pendingClarifications).toHaveLength(1);
    expect(hello.cart.items).toEqual([]);

    // Resolve Detergent packet -> 2 packets (₹100.00)
    const detergent = await turn("grocery", hello.cartVersion, "Detergent packet", "en-IN");
    expect(detergent.cart.items).toHaveLength(1);
    expect(detergent.cart.items[0]).toMatchObject({ sku: "G20", qty_base: 2 });
    expect(detergent.cart.totalMinor).toBe(10000);

    // Explicit full order after an open incomplete command does NOT inherit pending 1 kg
    const sweetsAsk = await turn("sweets", 0, "Add one kilogram of", "en-IN");
    const explicitFull = await turn("sweets", sweetsAsk.cartVersion, "Add two samosas", "en-IN");
    expect(explicitFull.cart.items).toHaveLength(1);
    expect(explicitFull.cart.items[0]).toMatchObject({ sku: "S03", qty_base: 2 });
    expect(explicitFull.cart.totalMinor).toBe(3000);

    // Discard pending cleans slot without altering confirmed items
    const discard = await turn("sweets", explicitFull.cartVersion, "Cancel pending", "en-IN");
    expect(discard.pendingClarifications).toEqual([]);
    expect(discard.cart.items).toHaveLength(1);
    expect(discard.cart.totalMinor).toBe(3000);
  });

  it("Scenario H: returns clean English feedback and START_NEW_BILL clientAction on English new-bill command", async () => {
    freshEnv();
    const res = await turn("sweets", 0, "Start a new bill", "en-IN");
    expect(res.clientAction).toEqual({ kind: "START_NEW_BILL" });
    expect(res.feedback).toBe("New bill started. Ready for your next order.");
    expect(res.feedback).not.toMatch(/[\u0900-\u097F]/u);
  });
});
