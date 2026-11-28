import { expect, test } from "@playwright/test";

test("the branded shell loads and links to live readiness", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle("Verbl — Words into action.");
  await expect(page.getByRole("heading", { name: "verbl.", exact: true })).toBeVisible();
  await expect(page.getByText("Words into action.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const link = page.getByRole("link", { name: "Application health" });
  await page.keyboard.press("Tab");
  await expect(link).toBeFocused();
  const healthResponse = page.waitForResponse(res => res.url().endsWith("/api/v1/health"));
  await page.keyboard.press("Enter");
  const health = await healthResponse;
  expect(health.status()).toBe(200);
  expect((await health.json()).services.application.status).toBe("ready");
});
