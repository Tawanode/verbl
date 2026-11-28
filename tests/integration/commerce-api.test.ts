import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDatabase, database, openDatabase } from "../../src/infrastructure/db/connection.mts";
import { POST as actions } from "../../src/app/api/v1/stores/[storeId]/carts/[cartId]/actions/route";
import { POST as quote } from "../../src/app/api/v1/stores/[storeId]/carts/[cartId]/quote/route";
import { POST as checkout } from "../../src/app/api/v1/stores/[storeId]/carts/[cartId]/checkout/route";
import { POST as repay } from "../../src/app/api/v1/stores/[storeId]/customers/[customerId]/repayments/route";
import { POST as adjust } from "../../src/app/api/v1/stores/[storeId]/variants/[variantId]/stock-adjustments/route";
import { POST as createProduct } from "../../src/app/api/v1/stores/[storeId]/products/route";
import { POST as createCustomer } from "../../src/app/api/v1/stores/[storeId]/customers/route";
import { PATCH as editVariant } from "../../src/app/api/v1/stores/[storeId]/variants/[variantId]/route";

let dir: string, filename: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "verbl-http-"));
  filename = join(dir, "store.db");
  vi.stubEnv("DATABASE_PATH", filename);
});
afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});
const ctx = { params: Promise.resolve({ storeId: "sweets", cartId: "sweets-draft" }) };
const add = { kind: "ADD_ITEM", variantId: "sweets-S03", quantity: { value: 1, unit: "piece" } };
const command = { commandId: "manual", expectedVersion: 0, actions: [add] };
const cash = { expectedVersion: 1, settlementKind: "CASH" };

it("resolves an unknown item to an explicitly created SKU and requotes a changed rate before extending credit", async () => {
  const store = { params: Promise.resolve({ storeId: "sweets" }) };
  const pending = await actions(
    post({
      ...command,
      actions: [
        {
          kind: "PENDING_CLARIFICATION",
          reason: "UNKNOWN_PRODUCT",
          proposal: {
            intent: "ADD_ITEM",
            phrase: "sample ribbon",
            quantity: { value: "2.5", unit: "m" },
          },
          candidateIds: [],
        },
      ],
    }),
    ctx,
  );
  const { pendingClarifications } = await pending.json();
  const sku = {
    productName: "Ribbon",
    label: "Blue ribbon",
    sku: "RB",
    dimension: "LENGTH",
    displayUnit: "m",
    priceBasisQty: 100,
    rateMinor: 25000,
    openingQty: 300,
  };
  const created = await createProduct(post(sku), store);
  expect(created.status).toBe(201);
  const { variantId } = await created.json();
  const target = { params: Promise.resolve({ storeId: "sweets", variantId }) };
  await error(await createProduct(post(sku), store), 409, "DUPLICATE_VARIANT");
  expect(
    database().prepare("SELECT COUNT(*) FROM products WHERE name='Ribbon'").pluck().get(),
  ).toBe(1);
  expect(
    database()
      .prepare("SELECT delta_qty FROM inventory_movements WHERE variant_id=? AND kind='OPENING'")
      .pluck()
      .get(variantId),
  ).toBe(300);
  await error(
    await createProduct(
      post({ ...sku, sku: "XX", productName: undefined, productId: "grocery-good-day" }),
      store,
    ),
    404,
    "PRODUCT_NOT_FOUND",
  );
  await error(
    await editVariant(post({ expectedRevision: 1, stockQty: 1234 }), target),
    422,
    "INVALID_REQUEST",
  );
  await error(
    await editVariant(post({ expectedRevision: 1, dimension: "MASS", displayUnit: "kg" }), target),
    409,
    "DIMENSION_LOCKED",
  );
  await error(
    await editVariant(post({ expectedRevision: 1, displayUnit: "kg" }), target),
    422,
    "INVALID_BASIS",
  );
  const line = await actions(
    post({
      commandId: "resolve",
      expectedVersion: 1,
      actions: [
        { kind: "RESOLVE_VARIANT", clarificationId: pendingClarifications[0].id, variantId },
      ],
    }),
    ctx,
  );
  expect(await line.json()).toMatchObject({
    cartVersion: 2,
    cart: { totalMinor: 62500, pending: [] },
  });
  const customer = await (await createCustomer(post({ name: "Ramesh" }), store)).json();
  expect(customer.id).not.toBe("sweets-ramesh");
  const selection = { expectedVersion: 2, customerId: customer.id, settlementKind: "CREDIT" };
  const original = await (await quote(post(selection), ctx)).json();
  expect((await editVariant(post({ expectedRevision: 1, rateMinor: 20000 }), target)).status).toBe(
    200,
  );
  await error(
    await editVariant(post({ expectedRevision: 1, rateMinor: 1 }), target),
    409,
    "STALE_VARIANT",
  );
  await error(
    await checkout(
      post({
        ...selection,
        quoteFingerprint: original.quoteFingerprint,
        requestKey: "before",
        confirmed: true,
      }),
      ctx,
    ),
    409,
    "STALE_QUOTE",
  );
  const fresh = await (await quote(post(selection), ctx)).json();
  const sale = await checkout(
    post({
      ...selection,
      quoteFingerprint: fresh.quoteFingerprint,
      requestKey: "after",
      confirmed: true,
    }),
    ctx,
  );
  expect(await sale.json()).toMatchObject({
    customerId: customer.id,
    totalMinor: 50000,
    payments: [],
    items: [{ qtyBase: 250, priceBasisQty: 100, rateMinor: 20000 }],
    creditEntry: { kind: "CREDIT_SALE", amountMinor: 50000 },
  });
});

it("rejects a fractional piece even when JSON number decoding rounds it to one", async () => {
  const body = JSON.stringify(command).replace('"value":1', '"value":1.00000000000000001');
  await error(
    await actions(new Request("http://localhost", { method: "POST", body }), ctx),
    422,
    "INVALID_REQUEST",
  );
  expect(database().prepare("SELECT COUNT(*) FROM cart_items").pluck().get()).toBe(0);
});
function post(body: unknown) {
  return new Request("http://localhost/api/v1", { method: "POST", body: JSON.stringify(body) });
}
async function error(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toMatchObject({ error: { code, message: expect.any(String) } });
}

it("X43–47 rejects malformed JSON, price overrides, invalid action sources and resources before applying the command", async () => {
  await error(
    await actions(new Request("http://localhost", { method: "POST", body: "{" }), ctx),
    400,
    "INVALID_JSON",
  );
  for (const payload of [
    { ...command, source: "unknown" },
    { ...command, actions: [{ ...add, rateMinor: 1 }] },
    { ...command, totalMinor: 1 },
  ])
    await error(await actions(post(payload), ctx), 422, "INVALID_REQUEST");
  await error(
    await actions(post(command), {
      params: Promise.resolve({ storeId: "grocery", cartId: "sweets-draft" }),
    }),
    404,
    "NOT_FOUND",
  );
  await error(
    await actions(post(command), {
      params: Promise.resolve({ storeId: "missing", cartId: "any" }),
    }),
    404,
    "NOT_FOUND",
  );
  expect(database().prepare("SELECT COUNT(*) FROM command_receipts").pluck().get()).toBe(0);
});

it("X34/49/50 commits once on explicit funds confirmation, and a closed draft rejects undo", async () => {
  const edits = await actions(post(command), ctx);
  expect(edits.status).toBe(200);
  expect(await edits.json()).toMatchObject({ cartVersion: 1, cart: { totalMinor: 1500 } });
  const review = await (await quote(post(cash), ctx)).json();
  const confirmed = {
    ...cash,
    quoteFingerprint: review.quoteFingerprint,
    requestKey: "sale",
    confirmed: true,
  };
  await error(await checkout(post(confirmed), ctx), 422, "FUNDS_NOT_CONFIRMED");
  const sale = { ...confirmed, fundsReceived: true };
  const invoice = await (await checkout(post(sale), ctx)).json();
  expect(invoice).toMatchObject({
    totalMinor: 1500,
    payments: [{ status: "CONFIRMED", method: "CASH" }],
  });
  expect(await (await checkout(post(sale), ctx)).json()).toEqual(invoice);
  await error(
    await actions(
      post({ commandId: "undo", expectedVersion: 2, actions: [{ kind: "UNDO" }] }),
      ctx,
    ),
    409,
    "CART_CLOSED",
  );
  expect(database().prepare("SELECT COUNT(*) FROM invoices").pluck().get()).toBe(1);
});

it("requires explicit acknowledgement on repayments and a signed canonical adjustment with a reason", async () => {
  const customer = { params: Promise.resolve({ storeId: "sweets", customerId: "sweets-ramesh" }) };
  const variant = { params: Promise.resolve({ storeId: "sweets", variantId: "sweets-S03" }) };
  await error(
    await repay(
      post({ requestKey: "r", amountMinor: 100, method: "CASH", confirmed: false }),
      customer,
    ),
    422,
    "INVALID_REQUEST",
  );
  for (const body of [
    { deltaQty: 1, reason: "", confirmed: true },
    { deltaQty: 1, reason: "delivery", confirmed: false },
    { deltaQty: 0, reason: "delivery", confirmed: true },
  ])
    await error(await adjust(post({ ...body, requestKey: "a" }), variant), 422, "INVALID_REQUEST");
});

it("X60/61 returns recoverable database contention and sanitizes an unexpected write failure", async () => {
  const db = database();
  db.pragma("busy_timeout=20");
  const competing = openDatabase(filename);
  try {
    competing.exec("BEGIN IMMEDIATE");
    await error(await actions(post(command), ctx), 503, "DATABASE_UNAVAILABLE");
  } finally {
    competing.close();
  }
  db.exec(
    "CREATE TEMP TRIGGER fail BEFORE INSERT ON cart_items BEGIN SELECT RAISE(ABORT,'private debug details'); END",
  );
  const failed = await actions(post(command), ctx);
  expect(failed.status).toBe(500);
  expect(await failed.json()).toEqual({
    error: { code: "INTERNAL_ERROR", message: "Unable to complete the requested operation." },
  });
  expect(db.prepare("SELECT COUNT(*) FROM command_receipts").pluck().get()).toBe(0);
  db.exec("DROP TRIGGER fail");
  expect((await actions(post(command), ctx)).status).toBe(200);
});
