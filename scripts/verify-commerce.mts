// Run with Node 22 on the Docker host. First run "exercise" against a fresh
// isolated Compose project, restart that project, then run "verify".
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { z } from "zod";

const [phase, project] = process.argv.slice(2);
assert(
  ["exercise", "verify"].includes(phase) && /^verbl-m2(?:-[a-z0-9-]+)?$/.test(project),
  "Usage: node scripts/verify-commerce.mts exercise|verify verbl-m2-<isolated-project>",
);

function docker(...args: string[]) {
  return execFileSync("docker", args, { encoding: "utf8" }).trim();
}

// Derive the endpoint from the disposable app's actual labels and mount.
// A typo in a URL must never cause this script to bill a primary store.
const containerId = docker(
  "ps",
  "-q",
  "--filter",
  `label=com.docker.compose.project=${project}`,
  "--filter",
  "label=com.docker.compose.service=app",
);
assert.match(containerId, /^[0-9a-f]+$/, "Expected exactly one running isolated app");
const inspect = z
  .array(
    z.object({
      Mounts: z.array(
        z.object({ Destination: z.string(), Type: z.string(), Name: z.string().optional() }),
      ),
      Config: z.object({ User: z.string(), Env: z.array(z.string()) }),
      NetworkSettings: z.object({
        Ports: z.object({
          "3000/tcp": z.tuple([
            z.object({ HostIp: z.literal("127.0.0.1"), HostPort: z.string().regex(/^\d+$/) }),
          ]),
        }),
      }),
    }),
  )
  .length(1)
  .parse(JSON.parse(docker("inspect", containerId)))[0];
assert.equal(inspect.Config.User, "node");
assert(inspect.Config.Env.includes("NODE_ENV=production"));
assert(inspect.Config.Env.includes("DATABASE_PATH=/app/data/store.db"));
assert(
  inspect.Mounts.some(
    (m) =>
      m.Destination === "/app/data" && m.Type === "volume" && m.Name === `${project}_verbl_data`,
  ),
  "Unexpected database volume",
);
const port = inspect.NetworkSettings.Ports["3000/tcp"][0].HostPort;
assert.notEqual(port, "3000", "Use a separate port for the isolated Compose project");
const base = `http://127.0.0.1:${port}/api/v1`;

async function request(path: string, body?: unknown): Promise<unknown> {
  const response = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  const result: unknown = await response.json();
  assert(response.ok, `${path} returned ${response.status}: ${JSON.stringify(result)}`);
  return result;
}

// Independently specified examples from DATABASE.md §4 and TESTING.md §3.
const sales = [
  {
    store: "sweets",
    settlementKind: "CASH",
    totalMinor: 104000,
    customerId: null,
    lines: [
      {
        sku: "S01",
        label: "Kaju Katli",
        value: "0.75",
        unit: "kg",
        qtyBase: 750,
        opening: 10000,
        lineTotalMinor: 75000,
      },
      {
        sku: "S02",
        label: "Motichoor Laddu",
        value: "500",
        unit: "g",
        qtyBase: 500,
        opening: 15000,
        lineTotalMinor: 20000,
      },
      {
        sku: "S03",
        label: "Samosa",
        value: "6",
        unit: "piece",
        qtyBase: 6,
        opening: 100,
        lineTotalMinor: 9000,
      },
    ],
  },
  {
    store: "grocery",
    settlementKind: "CREDIT",
    totalMinor: 26000,
    customerId: "grocery-ramesh",
    lines: [
      {
        sku: "G03",
        label: "Good Day ₹50",
        value: "2",
        unit: "packet",
        qtyBase: 2,
        opening: 40,
        lineTotalMinor: 10000,
      },
      {
        sku: "G07",
        label: "Fortune Mustard Oil (loose demo)",
        value: "1",
        unit: "L",
        qtyBase: 1000,
        opening: 20000,
        lineTotalMinor: 16000,
      },
    ],
  },
] as const;
type Sale = (typeof sales)[number];
const ids = z.array(z.object({ id: z.string().min(1) }));

async function checkStock(sale: Sale, sold: boolean) {
  const catalogue = z
    .array(z.object({ sku: z.string(), stockQty: z.number() }))
    .parse(await request(`/stores/${sale.store}/products`));
  assert.equal(catalogue.length, 20);
  for (const { sku, opening, qtyBase } of sale.lines) {
    assert.equal(
      catalogue.find((row) => row.sku === sku)?.stockQty,
      opening - (sold ? qtyBase : 0),
      sku,
    );
  }
}

async function exercise(sale: Sale) {
  const path = `/stores/${sale.store}/carts/${sale.store}-draft`;
  const actions = sale.lines.map(({ sku, value, unit }) => ({
    kind: "ADD_ITEM",
    variantId: `${sale.store}-${sku}`,
    quantity: { value, unit },
  }));
  const edited = await request(path + "/actions", {
    commandId: "smoke-basket",
    source: "touch",
    expectedVersion: 0,
    actions,
  });
  assert.partialDeepStrictEqual(edited, { cartVersion: 1, cart: { totalMinor: sale.totalMinor } });
  const selection = {
    expectedVersion: 1,
    settlementKind: sale.settlementKind,
    customerId: sale.customerId,
  };
  const quote = z
    .object({ totalMinor: z.number(), quoteFingerprint: z.string().regex(/^[a-f0-9]{64}$/) })
    .parse(await request(path + "/quote", selection));
  assert.equal(quote.totalMinor, sale.totalMinor);
  await checkStock(sale, false);
  assert.deepEqual(await request(`/stores/${sale.store}/invoices`), []);
  const confirmation = {
    ...selection,
    quoteFingerprint: quote.quoteFingerprint,
    requestKey: "smoke-sale",
    confirmed: true,
    ...(sale.settlementKind === "CASH" ? { fundsReceived: true } : {}),
  };
  const invoice = await request(path + "/checkout", confirmation);
  assert.deepEqual(
    await request(path + "/checkout", confirmation),
    invoice,
    "Lost-response retry changed receipt",
  );
}

const ledgerPath = "/stores/grocery/customers/grocery-ramesh/ledger";
const repaymentPath = "/stores/grocery/customers/grocery-ramesh/repayments";
const repayment = {
  requestKey: "smoke-repayment",
  amountMinor: 6000,
  method: "DIGITAL",
  confirmed: true,
};
assert.partialDeepStrictEqual(await request("/health"), {
  ready: true,
  services: {
    database: { connected: true, migrated: true, seeded: true },
  },
});
if (phase === "exercise") {
  for (const sale of sales) {
    assert.deepEqual(await request(`/stores/${sale.store}/invoices`), []);
    z.object({
      status: z.literal("OPEN"),
      version: z.literal(0),
      items: z.array(z.unknown()).length(0),
      pending: z.array(z.unknown()).length(0),
    }).parse(await request(`/stores/${sale.store}/carts/${sale.store}-draft`));
    await checkStock(sale, false);
  }
  z.object({ outstandingMinor: z.literal(0), entries: z.array(z.unknown()).length(0) }).parse(
    await request(ledgerPath),
  );
  for (const sale of sales) await exercise(sale);
  assert.partialDeepStrictEqual(await request(ledgerPath), { outstandingMinor: 26000 });
  const payment = await request(repaymentPath, repayment);
  assert.partialDeepStrictEqual(payment, {
    method: "DIGITAL",
    purpose: "REPAYMENT",
    amount_minor: 6000,
    status: "CONFIRMED",
  });
  assert.deepEqual(
    await request(repaymentPath, repayment),
    payment,
    "Repayment retry changed receipt",
  );
}

const ledger = z
  .object({
    outstandingMinor: z.literal(20000),
    entries: z
      .array(
        z.object({
          kind: z.string(),
          amount_minor: z.number(),
          created_at: z.number(),
        }),
      )
      .length(2),
  })
  .parse(await request(ledgerPath));
assert.deepEqual(ledger.entries.map(({ kind, amount_minor }) => [kind, amount_minor]).sort(), [
  ["CREDIT_SALE", 26000],
  ["REPAYMENT", 6000],
]);
const repaymentEntry = ledger.entries.find((entry) => entry.kind === "REPAYMENT");
assert(repaymentEntry);
const localDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const repaymentDay = localDate.format(repaymentEntry.created_at);
for (const sale of sales) {
  const root = `/stores/${sale.store}`;
  const history = ids.length(1).parse(await request(root + "/invoices"));
  const invoice = await request(root + "/invoices/" + history[0].id);
  assert.partialDeepStrictEqual(invoice, {
    id: history[0].id,
    invoiceNumber: "VBL-000001",
    currencyCode: "INR",
    currencyScale: 2,
    storeId: sale.store,
    customerId: sale.customerId,
    cartId: sale.store + "-draft",
    settlementKind: sale.settlementKind,
    totalMinor: sale.totalMinor,
  });
  const detail = z
    .object({
      issuedAt: z.number(),
      items: z.array(z.object({ sku: z.string() }).passthrough()),
      payments: z.array(z.unknown()),
      creditEntry: z.unknown(),
    })
    .parse(invoice);
  assert.equal(detail.items.length, sale.lines.length);
  for (const { sku, label, qtyBase, lineTotalMinor } of sale.lines) {
    assert.partialDeepStrictEqual(
      detail.items.find((line) => line.sku === sku),
      { label, variantId: sale.store + "-" + sku, qtyBase, lineTotalMinor },
    );
  }
  const cash = sale.settlementKind === "CASH";
  assert.equal(detail.payments.length, cash ? 1 : 0);
  if (cash) {
    assert.partialDeepStrictEqual(detail.payments[0], {
      method: "CASH",
      status: "CONFIRMED",
      amountMinor: 104000,
    });
    assert.equal(detail.creditEntry, null);
  } else {
    assert.partialDeepStrictEqual(detail.creditEntry, { kind: "CREDIT_SALE", amountMinor: 26000 });
  }
  await checkStock(sale, true);
  assert.partialDeepStrictEqual(await request(root + "/carts/" + sale.store + "-draft"), {
    status: "CHECKED_OUT",
    version: 2,
  });
  const saleDay = localDate.format(detail.issuedAt);
  const sameDayRepayment = !cash && repaymentDay === saleDay ? 6000 : 0;
  assert.partialDeepStrictEqual(await request(root + "/summary?date=" + saleDay), {
    invoiceCount: 1,
    grossSalesMinor: sale.totalMinor,
    cashReceivedMinor: cash ? 104000 : 0,
    digitalReceivedMinor: sameDayRepayment,
    repaymentsMinor: sameDayRepayment,
    outstandingMinor: cash ? 0 : 20000,
  });
  if (!cash && saleDay !== repaymentDay)
    assert.partialDeepStrictEqual(await request(root + "/summary?date=" + repaymentDay), {
      invoiceCount: 0,
      grossSalesMinor: 0,
      digitalReceivedMinor: 6000,
      repaymentsMinor: 6000,
      outstandingMinor: 20000,
    });
  console.log(
    JSON.stringify({
      phase,
      project,
      store: sale.store,
      invoiceId: history[0].id,
      settlementKind: sale.settlementKind,
      totalMinor: sale.totalMinor,
      lines: sale.lines.length,
    }),
  );
}
console.log(
  JSON.stringify({
    phase,
    project,
    repaymentMinor: 6000,
    outstandingMinor: ledger.outstandingMinor,
  }),
);
