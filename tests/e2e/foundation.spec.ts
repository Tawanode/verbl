import { expect, test } from "@playwright/test";

test("the branded counter shell loads and links to live readiness", async ({ page }, testInfo) => {
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle("Verbl — Words into action.");
  await expect(page.getByRole("heading", { name: "Live Counter" })).toBeVisible();
  await expect(page.getByTestId("cart-grand-total")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  if (testInfo.project.name === "mobile") {
    await page.getByRole("button", { name: "Open navigation menu" }).click();
  }

  await expect(page.getByRole("heading", { name: "verbl.", exact: true })).toBeVisible();
  await expect(page.getByText("Words into action.", { exact: true })).toBeVisible();

  const link = page.getByRole("link", { name: /Application health/i });
  await expect(link).toBeVisible();
  await link.focus();
  await expect(link).toBeFocused();
  const healthResponse = page.waitForResponse((res) => res.url().endsWith("/api/v1/health"));
  await page.keyboard.press("Enter");
  const health = await healthResponse;
  expect(health.status()).toBe(200);
  expect((await health.json()).services.application.status).toBe("ready");
});

test("reads the two catalogues and enforces store ownership of drafts", async ({ request }) => {
  const root = "/api/v1/stores";
  const stores = await request.get(root);
  expect(stores.status()).toBe(200);
  expect((await stores.json()).map((store: { id: string }) => store.id)).toEqual(["grocery", "sweets"]);
  for (const id of ["sweets", "grocery"]) {
    const products = await request.get(`${root}/${id}/products`);
    expect(products.status()).toBe(200);
    expect(await products.json()).toHaveLength(20);
    const carts = await request.get(`${root}/${id}/carts`);
    expect(await carts.json()).toHaveLength(1);
    const draft = await request.get(`${root}/${id}/carts/${id}-draft`);
    expect(await draft.json()).toMatchObject({ status: "OPEN", version: 0, items: [], pending: [] });
  }
  for (const path of ["grocery/carts/sweets-draft", "missing/products"]) {
    const missing = await request.get(`${root}/${path}`);
    expect(missing.status()).toBe(404);
    expect(await missing.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
  }
});
