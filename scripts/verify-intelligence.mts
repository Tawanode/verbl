// Run on the Docker host with Node 22. Both phases inspect the same disposable
// Compose project. Pass its original container ID to verify after recreation.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { z } from "zod";

const [phase, project, priorContainer] = process.argv.slice(2);
assert(
  ["exercise", "verify"].includes(phase) && /^verbl-m3(?:-[a-z0-9-]+)?$/.test(project),
  "Usage: node scripts/verify-intelligence.mts exercise|verify verbl-m3-<project> [original-container-ID]",
);
assert.equal(process.versions.node.split(".")[0], "22", "Run this verifier with Node 22");
function docker(...args: string[]) {
  return execFileSync("docker", args, { encoding: "utf8" }).trim();
}
const container = docker(
  "ps",
  "-q",
  "--no-trunc",
  "--filter",
  "label=com.docker.compose.project=" + project,
  "--filter",
  "label=com.docker.compose.service=app",
);
assert.match(container, /^[a-f0-9]{64}$/, "Expected one running isolated app");
if (phase === "verify") {
  assert.match(priorContainer ?? "", /^[a-f0-9]{12,64}$/, "Supply the original container ID");
  assert(!container.startsWith(priorContainer), "The container must have been recreated");
}
const [app] = z
  .array(
    z.object({
      Mounts: z.array(
        z.object({ Type: z.string(), Destination: z.string(), Name: z.string().optional() }),
      ),
      Config: z.object({ User: z.literal("node"), Env: z.array(z.string()) }),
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
  .parse(JSON.parse(docker("inspect", container)));
assert(app.Config.Env.includes("NODE_ENV=production"));
assert(app.Config.Env.includes("DATABASE_PATH=/app/data/store.db"));
assert(
  app.Mounts.some(
    (m) =>
      m.Type === "volume" && m.Destination === "/app/data" && m.Name === project + "_verbl_data",
  ),
);
const port = app.NetworkSettings.Ports["3000/tcp"][0].HostPort;
assert.notEqual(port, "3000", "Use a separate port for the isolated project");
const base = "http://127.0.0.1:" + port + "/api/v1";

async function request(path: string, body?: unknown): Promise<unknown> {
  const response = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  const payload: unknown = await response.json();
  assert(response.ok, path + " returned " + response.status + " " + JSON.stringify(payload));
  return payload;
}
const cartSchema = z.object({
  version: z.int(),
  status: z.string(),
  totalMinor: z.int(),
  items: z.array(z.object({ sku: z.string(), qty_base: z.int(), lineTotalMinor: z.int() })),
  pending: z.array(z.object({ id: z.string(), candidateIds: z.array(z.string()) })),
});
const commandSchema = z.object({
  commandId: z.string(),
  cartVersion: z.int(),
  cart: cartSchema,
  feedback: z.string().min(1),
  outcomes: z.array(
    z.object({
      intent: z.string(),
      status: z.string(),
      reasonCode: z.string().optional(),
      clarificationId: z.string().optional(),
      affectedVariantIds: z.array(z.string()),
    }),
  ),
});
type Store = "sweets" | "grocery";
const cartPath = (store: Store) => "/stores/" + store + "/carts/" + store + "-draft";
const invoicePath = (store: Store) => "/stores/" + store + "/invoices";
const timings: number[] = [];
async function command(store: Store, commandId: string, expectedVersion: number, text: string) {
  const body = { commandId, source: "text", expectedVersion, text, locale: "hi-IN" };
  const started = performance.now();
  const payload = await request(cartPath(store) + "/commands", body);
  const elapsed = performance.now() - started;
  const result = commandSchema.parse(payload);
  assert.equal(result.commandId, commandId);
  assert.equal(result.cartVersion, result.cart.version);
  timings.push(elapsed);
  console.log(
    JSON.stringify({
      store,
      body,
      outcomes: result.outcomes,
      version: result.cartVersion,
      totalMinor: result.cart.totalMinor,
      feedback: result.feedback,
      httpMs: Number(elapsed.toFixed(3)),
    }),
  );
  return result;
}
function basket(
  cart: z.infer<typeof cartSchema>,
  totalMinor: number,
  items: [string, number, number][],
) {
  assert.equal(cart.totalMinor, totalMinor);
  assert.deepEqual(cart.items.map((i) => [i.sku, i.qty_base, i.lineTotalMinor]).sort(), items);
}
const sweetLines: [string, number, number][] = [
  ["S01", 750, 75000],
  ["S02", 500, 20000],
  ["S03", 6, 9000],
];
const groceryLines: [string, number, number][] = [
  ["G03", 2, 10000],
  ["G04", 4, 5600],
  ["G06", 2000, 24000],
];
const pendingCommand = () => command("grocery", "m3-good-day", 0, "do Good Day");
const checkAmbiguity = (result: z.infer<typeof commandSchema>) => {
  assert.equal(result.outcomes.length, 1);
  assert.partialDeepStrictEqual(result.outcomes[0], {
    intent: "ADD_ITEM",
    status: "ambiguous",
    reasonCode: "AMBIGUOUS_SKU",
  });
  assert(result.outcomes[0].clarificationId);
};
assert.partialDeepStrictEqual(await request("/health"), { ready: true });
if (phase === "exercise") {
  for (const store of ["sweets", "grocery"] as const) {
    assert.deepEqual(await request(invoicePath(store)), []);
    assert.partialDeepStrictEqual(await request(cartPath(store)), {
      status: "OPEN",
      version: 0,
      items: [],
      pending: [],
    });
  }
  const added = await command(
    "sweets",
    "m3-sweets",
    0,
    "750 gram kaju katli, adha kilo motichoor laddu aur chhe samose",
  );
  assert.deepEqual(
    added.outcomes.map((o) => o.status),
    ["applied", "applied", "applied"],
  );
  basket(added.cart, 104000, sweetLines);
  const corrected = await command(
    "sweets",
    "m3-sweets-edit",
    added.cartVersion,
    "samose chaar kar do",
  );
  basket(corrected.cart, 101000, [
    ["S01", 750, 75000],
    ["S02", 500, 20000],
    ["S03", 4, 6000],
  ]);
  const undone = await command("sweets", "m3-sweets-undo", corrected.cartVersion, "pichla hatao");
  basket(undone.cart, 104000, sweetLines);
  const review = await command("sweets", "m3-sweets-review", undone.cartVersion, "bill bana do");
  assert.partialDeepStrictEqual(review.outcomes, [
    { intent: "PREPARE_CHECKOUT", status: "applied" },
  ]);
  basket(review.cart, 104000, sweetLines);
  assert.equal(review.cart.status, "OPEN");
  assert.deepEqual(await request(invoicePath("sweets")), []);
  const sale = { expectedVersion: review.cartVersion, settlementKind: "CASH", customerId: null };
  const quote = z
    .object({ totalMinor: z.literal(104000), quoteFingerprint: z.string().regex(/^[a-f0-9]{64}$/) })
    .parse(await request(cartPath("sweets") + "/quote", sale));
  await request(cartPath("sweets") + "/checkout", {
    ...sale,
    requestKey: "m3-sale",
    quoteFingerprint: quote.quoteFingerprint,
    confirmed: true,
    fundsReceived: true,
  });

  const pending = await pendingCommand();
  checkAmbiguity(pending);
  basket(pending.cart, 0, []);
  assert.equal(pending.cart.pending.length, 1);
  assert.equal(pending.cart.pending[0].id, pending.outcomes[0].clarificationId);
  assert.deepEqual([...pending.cart.pending[0].candidateIds].sort(), [
    "grocery-G01",
    "grocery-G02",
    "grocery-G03",
  ]);
  const resolved = await command("grocery", "m3-choose", pending.cartVersion, "pachaas wala");
  basket(resolved.cart, 10000, [["G03", 2, 10000]]);
  assert.deepEqual(resolved.cart.pending, []);
  const more = await command(
    "grocery",
    "m3-grocery-add",
    resolved.cartVersion,
    "do kilo chawal aur teen Maggi chaudah wale",
  );
  basket(more.cart, 38200, [
    ["G03", 2, 10000],
    ["G04", 3, 4200],
    ["G06", 2000, 24000],
  ]);
  const fixed = await command(
    "grocery",
    "m3-grocery-edit",
    more.cartVersion,
    "Maggi teen nahi chaar kar do",
  );
  basket(fixed.cart, 39600, groceryLines);
  assert.deepEqual((await pendingCommand()).outcomes, pending.outcomes);
}
const sweetCart = cartSchema.parse(await request(cartPath("sweets")));
assert.equal(sweetCart.status, "CHECKED_OUT");
basket(sweetCart, 104000, sweetLines);
const [invoice] = z
  .array(z.object({ id: z.string() }))
  .length(1)
  .parse(await request(invoicePath("sweets")));
assert.partialDeepStrictEqual(await request(invoicePath("sweets") + "/" + invoice.id), {
  totalMinor: 104000,
  settlementKind: "CASH",
  cartId: "sweets-draft",
  payments: [{ status: "CONFIRMED", method: "CASH", amountMinor: 104000 }],
});
const groceryCart = cartSchema.parse(await request(cartPath("grocery")));
assert.equal(groceryCart.status, "OPEN");
assert.deepEqual(groceryCart.pending, []);
basket(groceryCart, 39600, groceryLines);
const retried = await pendingCommand();
checkAmbiguity(retried);
assert.deepEqual(retried.cart, groceryCart);
assert.deepEqual(await request(invoicePath("grocery")), []);

timings.sort((a, b) => a - b);
const percentile = (p: number) => Number(timings[Math.ceil(p * timings.length) - 1].toFixed(3));
console.log(
  JSON.stringify({
    phase,
    project,
    container,
    invoiceId: invoice.id,
    sweetsTotalMinor: sweetCart.totalMinor,
    groceryTotalMinor: groceryCart.totalMinor,
    groceryVersion: groceryCart.version,
    commandHttpMs: { samples: timings.length, p50: percentile(0.5), p95: percentile(0.95) },
  }),
);
