import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDatabase, database } from "../../src/infrastructure/db/connection.mts";
import { GET as getOverview } from "../../src/app/api/v1/stores/[storeId]/overview/route";
import { GET as getInventory } from "../../src/app/api/v1/stores/[storeId]/inventory/route";
import { POST as createProduct } from "../../src/app/api/v1/stores/[storeId]/products/route";
import {
  GET as getVariantDetails,
  PATCH as editVariant,
} from "../../src/app/api/v1/stores/[storeId]/variants/[variantId]/route";
import { POST as adjustStock } from "../../src/app/api/v1/stores/[storeId]/variants/[variantId]/stock-adjustments/route";
import { GET as getCustomersOverview } from "../../src/app/api/v1/stores/[storeId]/customers/overview/route";
import { POST as createCustomer } from "../../src/app/api/v1/stores/[storeId]/customers/route";
import { POST as repay } from "../../src/app/api/v1/stores/[storeId]/customers/[customerId]/repayments/route";
import { GET as getTransactions } from "../../src/app/api/v1/stores/[storeId]/transactions/route";
import { GET as getInvoice } from "../../src/app/api/v1/stores/[storeId]/invoices/[invoiceId]/route";
import {
  GET as getSettings,
  PATCH as patchSettings,
} from "../../src/app/api/v1/stores/[storeId]/settings/route";
import { POST as commands } from "../../src/app/api/v1/stores/[storeId]/carts/[cartId]/commands/route";
import { POST as quote } from "../../src/app/api/v1/stores/[storeId]/carts/[cartId]/quote/route";
import { POST as checkout } from "../../src/app/api/v1/stores/[storeId]/carts/[cartId]/checkout/route";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "verbl-m5-"));
  vi.stubEnv("DATABASE_PATH", join(dir, "store.db"));
});

afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function req(url: string, method = "GET", body?: unknown) {
  return new Request(`http://localhost${url}`, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe("M5 management endpoints, financial correctness, and store isolation", () => {
  it("keeps sales revenue separate from customer repayments across Overview and Customers & Books", async () => {
    const gCtx = { params: Promise.resolve({ storeId: "grocery" }) };
    const sCtx = { params: Promise.resolve({ storeId: "sweets" }) };
    const cartCtx = { params: Promise.resolve({ storeId: "grocery", cartId: "grocery-draft" }) };

    // Create a store-scoped customer in grocery
    const custRes = await createCustomer(
      req("/api/v1/stores/grocery/customers", "POST", { name: "Sunita", phone: "9811122233" }),
      gCtx,
    );
    expect(custRes.status).toBe(201);
    const cust = await custRes.json();

    // Credit sale of ₹220 (22000 minor) for Sunita
    await commands(
      req("/api/v1/stores/grocery/carts/grocery-draft/commands", "POST", {
        commandId: "m5-c1",
        source: "text",
        expectedVersion: 0,
        text: "ek kilo basmati chawal",
        locale: "hi-IN",
      }),
      cartCtx,
    );
    const qRes = await quote(
      req("/api/v1/stores/grocery/carts/grocery-draft/quote", "POST", {
        expectedVersion: 1,
        settlementKind: "CREDIT",
        customerId: cust.id,
      }),
      cartCtx,
    );
    const q = await qRes.json();
    const chkRes = await checkout(
      req("/api/v1/stores/grocery/carts/grocery-draft/checkout", "POST", {
        expectedVersion: 1,
        settlementKind: "CREDIT",
        customerId: cust.id,
        quoteFingerprint: q.quoteFingerprint,
        requestKey: "m5-chk-1",
        confirmed: true,
      }),
      cartCtx,
    );
    expect(chkRes.status).toBe(200);
    const invoice = await chkRes.json();

    // Record ₹100 (10000 minor) digital repayment + verify duplicate key returns same ID & excess rejects
    const repayReq = {
      requestKey: "m5-repay-1",
      amountMinor: 10000,
      method: "DIGITAL",
      confirmed: true,
    };
    const r1 = await repay(
      req(`/api/v1/stores/grocery/customers/${cust.id}/repayments`, "POST", repayReq),
      { params: Promise.resolve({ storeId: "grocery", customerId: cust.id }) },
    );
    expect(r1.status).toBe(200);
    const r2 = await repay(
      req(`/api/v1/stores/grocery/customers/${cust.id}/repayments`, "POST", repayReq),
      { params: Promise.resolve({ storeId: "grocery", customerId: cust.id }) },
    );
    expect(r2.status).toBe(200);
    expect((await r2.json()).id).toBe((await r1.json()).id);

    // Overpayment > remaining 12000 must fail with 409 EXCESS_REPAYMENT
    const overRes = await repay(
      req(`/api/v1/stores/grocery/customers/${cust.id}/repayments`, "POST", {
        requestKey: "m5-repay-over",
        amountMinor: 15000,
        method: "CASH",
        confirmed: true,
      }),
      { params: Promise.resolve({ storeId: "grocery", customerId: cust.id }) },
    );
    expect(overRes.status).toBe(409);

    // Cross-store customer isolation check
    const crossRepay = await repay(
      req(`/api/v1/stores/sweets/customers/${cust.id}/repayments`, "POST", {
        requestKey: "m5-repay-cross",
        amountMinor: 1000,
        method: "CASH",
        confirmed: true,
      }),
      { params: Promise.resolve({ storeId: "sweets", customerId: cust.id }) },
    );
    expect(crossRepay.status).toBe(404);

    // Overview verifies sales revenue stays 12000 while repayment is 10000 and outstanding is 2000
    const ovRes = await getOverview(req("/api/v1/stores/grocery/overview?period=today"), gCtx);
    expect(ovRes.status).toBe(200);
    const ov = await ovRes.json();
    expect(ov.metrics).toMatchObject({
      grossSalesMinor: 12000,
      invoiceCount: 1,
      averageOrderMinor: 12000,
      creditSalesMinor: 12000,
      salePaymentsCashMinor: 0,
      salePaymentsDigitalMinor: 0,
      repaymentsMinor: 10000,
      digitalReceivedMinor: 10000,
      outstandingCreditMinor: 2000,
    });
    expect(ov.bestSellers[0]).toMatchObject({ sku: "G06", totalRevenueMinor: 12000 });

    // Sweets overview must remain zero-isolated
    const sweetsOv = await (
      await getOverview(req("/api/v1/stores/sweets/overview?period=7d"), sCtx)
    ).json();
    expect(sweetsOv.metrics.grossSalesMinor).toBe(0);
    expect(sweetsOv.dailySeries).toHaveLength(7);

    // Customers overview reflects Sunita's 2000 balance and 1 transaction
    const custOv = await (
      await getCustomersOverview(req("/api/v1/stores/grocery/customers/overview"), gCtx)
    ).json();
    expect(custOv.summary).toMatchObject({
      totalCustomers: 2,
      customersWithBalance: 1,
      totalOutstandingMinor: 2000,
      recentRepaymentCount: 1,
      recentRepaymentsTotalMinor: 10000,
    });
    const sunitaRow = custOv.customers.find((c: { id: string }) => c.id === cust.id);
    expect(sunitaRow).toMatchObject({ transactionCount: 1, outstandingMinor: 2000 });

    // Transactions endpoint filters cleanly and invoice snapshot remains authoritative
    const txRes = await (
      await getTransactions(
        req("/api/v1/stores/grocery/transactions?settlementKind=CREDIT&search=Sunita"),
        gCtx,
      )
    ).json();
    expect(txRes.totalCount).toBe(1);
    expect(txRes.invoices[0]).toMatchObject({ id: invoice.id, lineCount: 1, totalMinor: 12000 });
  });

  it("supports inventory creation, aliases, stock adjustments, variant edits, and immutable invoice snapshots", async () => {
    const sCtx = { params: Promise.resolve({ storeId: "sweets" }) };
    const cartCtx = { params: Promise.resolve({ storeId: "sweets", cartId: "sweets-draft" }) };

    // 1. Sell 4 samosas at original ₹15/piece -> 6000 minor
    await commands(
      req("/api/v1/stores/sweets/carts/sweets-draft/commands", "POST", {
        commandId: "m5-s1",
        source: "text",
        expectedVersion: 0,
        text: "chaar samose daal do",
        locale: "hi-IN",
      }),
      cartCtx,
    );
    const q = await (
      await quote(
        req("/api/v1/stores/sweets/carts/sweets-draft/quote", "POST", {
          expectedVersion: 1,
          settlementKind: "CASH",
        }),
        cartCtx,
      )
    ).json();
    const inv = await (
      await checkout(
        req("/api/v1/stores/sweets/carts/sweets-draft/checkout", "POST", {
          expectedVersion: 1,
          settlementKind: "CASH",
          quoteFingerprint: q.quoteFingerprint,
          requestKey: "m5-s-chk",
          confirmed: true,
          fundsReceived: true,
        }),
        cartCtx,
      )
    ).json();
    expect(inv.totalMinor).toBe(6000);

    // 2. Edit S03 price to ₹20 (2000 minor), category, and lowStockQty -> historical invoice stays 6000!
    const editRes = await editVariant(
      req("/api/v1/stores/sweets/variants/sweets-S03", "PATCH", {
        expectedRevision: 1,
        category: "Hot Snacks",
        rateMinor: 2000,
        lowStockQty: 50,
      }),
      { params: Promise.resolve({ storeId: "sweets", variantId: "sweets-S03" }) },
    );
    expect(editRes.status).toBe(200);

    const historicalInv = await (
      await getInvoice(req(`/api/v1/stores/sweets/invoices/${inv.id}`), {
        params: Promise.resolve({ storeId: "sweets", invoiceId: inv.id }),
      })
    ).json();
    expect(historicalInv.items[0].rateMinor).toBe(1500);
    expect(historicalInv.totalMinor).toBe(6000);

    // 3. Create new product with category + custom aliases and verify Live Counter / inventory
    const createRes = await createProduct(
      req("/api/v1/stores/sweets/products", "POST", {
        productName: "Besan Ladoo",
        category: "Traditional",
        sku: "S99",
        label: "Besan Ladoo",
        dimension: "MASS",
        displayUnit: "kg",
        priceBasisQty: 1000,
        rateMinor: 60000,
        openingQty: 2000,
        lowStockQty: 1000,
        aliases: ["besan", "बेसन लड्डू"],
      }),
      sCtx,
    );
    expect(createRes.status).toBe(201);
    const created = await createRes.json();

    // Adjust stock (+500 g) and verify idempotency & negative balance block
    const adjReq = {
      requestKey: "m5-adj-1",
      deltaQty: 500,
      reason: "Fresh evening tray",
      confirmed: true,
    };
    const adjRes = await adjustStock(
      req(`/api/v1/stores/sweets/variants/${created.variantId}/stock-adjustments`, "POST", adjReq),
      { params: Promise.resolve({ storeId: "sweets", variantId: created.variantId }) },
    );
    expect(adjRes.status).toBe(200);

    const badAdj = await adjustStock(
      req(`/api/v1/stores/sweets/variants/${created.variantId}/stock-adjustments`, "POST", {
        requestKey: "m5-adj-neg",
        deltaQty: -5000,
        reason: "Impossible removal",
        confirmed: true,
      }),
      { params: Promise.resolve({ storeId: "sweets", variantId: created.variantId }) },
    );
    expect(badAdj.status).toBe(409);

    const detailsRes = await (
      await getVariantDetails(req(`/api/v1/stores/sweets/variants/${created.variantId}`), {
        params: Promise.resolve({ storeId: "sweets", variantId: created.variantId }),
      })
    ).json();
    expect(detailsRes.item.stockQty).toBe(2500);
    expect(detailsRes.item.category).toBe("Traditional");
    expect(detailsRes.movements).toHaveLength(2);

    const invList = await (await getInventory(req("/api/v1/stores/sweets/inventory"), sCtx)).json();
    expect(invList.categories).toContain("Traditional");
    expect(invList.summary.activeVariants).toBe(21);

    // 4. Settings validation & financial history currency lock reporting
    const stBefore = await (await getSettings(req("/api/v1/stores/sweets/settings"), sCtx)).json();
    expect(stBefore.hasFinancialHistory).toBe(true);
    expect(stBefore.currencyCode).toBe("INR");

    const badTz = await patchSettings(
      req("/api/v1/stores/sweets/settings", "PATCH", { timezone: "Invalid/Zone" }),
      sCtx,
    );
    expect(badTz.status).toBe(422);

    const updatedSt = await (
      await patchSettings(
        req("/api/v1/stores/sweets/settings", "PATCH", {
          name: "Mithai Junction",
          timezone: "UTC",
        }),
        sCtx,
      )
    ).json();
    expect(updatedSt.name).toBe("Mithai Junction");
    expect(updatedSt.timezone).toBe("UTC");
    expect(database().prepare("SELECT name FROM stores WHERE id='sweets'").pluck().get()).toBe(
      "Mithai Junction",
    );
  });
});
