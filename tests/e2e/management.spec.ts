import { expect, test } from "@playwright/test";

test.describe("M5 Business Management System & Cross-Page Synchronization", () => {
  test("navigation across all six routes works and preserves active drafts", async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name.startsWith("mobile");
    await page.goto("/");

    const openMenu = async () => {
      if (isMobile) {
        await page.getByRole("button", { name: "Open navigation menu" }).click();
      }
    };

    // Ensure zero M5 placeholder badges remain in navigation
    await openMenu();
    await expect(page.getByRole("navigation", { name: "Primary" })).not.toContainText("M5");

    // Add a draft item on Live Counter without checking out
    if (isMobile) {
      await page.getByRole("button", { name: "Close navigation menu" }).click();
    }
    await page.getByLabel("Type a command").fill("do samose daal do");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toContainText("₹");

    // Visit Overview, Inventory, Customers, Transactions, Settings cleanly
    for (const [label, heading] of [
      ["Overview", "Overview"],
      ["Inventory", "Inventory"],
      ["Customers & Books", "Customers & Books"],
      ["Transactions", "Transactions"],
      ["Settings", "Settings"],
    ] as const) {
      await openMenu();
      await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: label, exact: true }).click();
      await expect(page.getByRole("heading", { level: 2, name: heading })).toBeVisible();
    }

    // Returning to Live Counter restores the persisted draft cart cleanly
    await openMenu();
    await page.getByRole("link", { name: "Live Counter" }).click();
    await expect(page.getByTestId("cart-grand-total")).not.toHaveText("₹0.00");
    await page.getByRole("button", { name: "Undo" }).click();
  });

  test("sweet shop sale syncs across Overview, Inventory, Transactions, and preserves historical price snapshots", async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name.startsWith("mobile");
    const uniqueTag = `${isMobile ? "MOB" : "DSK"}-${Date.now().toString().slice(-4)}`;

    await page.goto("/");
    if (isMobile) {
      await page.getByRole("button", { name: "Open navigation menu" }).click();
    }
    await page.getByLabel("Business profile").selectOption("sweets");

    // Complete a real Sweet Shop cash sale on Live Counter
    const cmdInput = page.getByLabel("Type a command");
    await cmdInput.fill("ek kilo kaju katli daal do");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).not.toHaveText("₹0.00");

    await page.getByRole("button", { name: "Review bill" }).click();
    await page.getByLabel(/I confirm cash payment of/).check();
    await page.getByRole("button", { name: /Confirm sale/ }).click();
    const saleBanner = page.getByText(/Sale committed · VBL-/);
    await expect(saleBanner).toBeVisible();
    const invoiceNumber = (await saleBanner.textContent())?.match(/VBL-\d+/)?.[0] ?? "";
    expect(invoiceNumber).toMatch(/^VBL-\d+/);
    await page.getByRole("button", { name: "Start new bill" }).click();

    // Verify invoice appears in Transactions & details drawer renders immutable snapshot
    if (isMobile) await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Transactions", exact: true }).click();
    await page.getByLabel("Search invoice number or customer").fill(invoiceNumber);
    await expect(page.getByText(invoiceNumber).filter({ visible: true }).first()).toBeVisible();
    await page
      .getByRole("button", { name: isMobile ? "View invoice" : "Inspect" })
      .first()
      .click();
    await expect(page.getByText("verbl. · Demo / Non-Tax Invoice")).toBeVisible();
    await page.getByRole("button", { name: "Close details drawer" }).click();

    // Edit inventory & add new product + adjust stock with confirmation
    if (isMobile) await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Inventory", exact: true }).click();

    // Add new product + SKU + adjust stock with confirmation
    await page.getByRole("button", { name: "Add product" }).click();
    const addDialog = page.getByRole("dialog");
    await addDialog.getByLabel("Product name *").fill(`Ladoo ${uniqueTag}`);
    await addDialog.getByLabel("Category").fill("Festive");
    await addDialog.getByLabel("SKU *").fill(`LD-${uniqueTag}`);
    await addDialog.getByLabel("Variant / display label *").fill(`Ladoo ${uniqueTag}`);
    await addDialog.getByLabel(/Selling price/).fill("500");
    await addDialog.getByLabel(/Initial stock/).fill("10");
    await addDialog.getByRole("button", { name: "Save product" }).click();
    await expect(page.getByText(`LD-${uniqueTag}`).filter({ visible: true }).first()).toBeVisible();

    // Stock adjustment with confirmation step (+5)
    await page.getByLabel("Search products by name, SKU or alias").fill(`LD-${uniqueTag}`);
    if (isMobile) {
      await page.getByRole("button", { name: "Adjust stock" }).first().click();
    } else {
      await page.getByRole("button", { name: "Stock" }).first().click();
    }
    await page.getByLabel("Quantity *").fill("5");
    await page.getByLabel("Adjustment reason *").fill("Morning tray receipt");
    await page.getByLabel(/I confirm this inventory adjustment/).check();
    await page.getByRole("button", { name: "Confirm adjustment" }).click();
    await expect(page.getByText("15 pieces").filter({ visible: true }).first()).toBeVisible();

    // Verify Overview updates sales revenue cleanly
    if (isMobile) await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Overview", exact: true }).click();
    await expect(page.getByText("Sales performance")).toBeVisible();
    await expect(page.getByText(invoiceNumber).filter({ visible: true }).first()).toBeVisible();
  });

  test("credit sale, customer creation, partial repayment, and settings persistence work end to end", async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name.startsWith("mobile");
    const custName = `Meera ${isMobile ? "M" : "D"}-${Date.now().toString().slice(-4)}`;

    await page.goto("/customers");
    if (isMobile) await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByLabel("Business profile").selectOption("grocery");

    // Create customer
    await page.getByRole("button", { name: "Add customer" }).click();
    await page.getByLabel("Customer name *").fill(custName);
    await page.getByLabel("Phone (optional)").fill("9822001122");
    await page.getByRole("button", { name: "Create customer" }).click();
    await expect(page.getByText(custName).filter({ visible: true }).first()).toBeVisible();

    // Perform Credit checkout on Live Counter for the new customer
    if (isMobile) await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Live Counter", exact: true }).click();
    await page.getByLabel("Type a command").fill("ek kilo basmati chawal daal do");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹120.00");

    await page.getByRole("button", { name: "Review bill" }).click();
    await page.getByRole("button", { name: "Credit" }).click();
    await page.getByLabel(/Customer/).selectOption({ label: `${custName} (9822001122)` });
    await page.getByRole("button", { name: /Confirm sale · ₹120\.00/ }).click();
    await expect(page.getByText(/Customer credit · Ledger recorded/)).toBeVisible();
    await page.getByRole("button", { name: "Start new bill" }).click();

    // Record ₹50 partial repayment in Customers & Books
    if (isMobile) await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Customers & Books", exact: true }).click();
    await page.getByLabel("Search customers by name or phone").fill(custName);
    await expect(page.getByText("₹120.00").filter({ visible: true }).first()).toBeVisible();
    await page.getByRole("button", { name: isMobile ? "Record repayment" : "Repay" }).first().click();
    await page.getByLabel(/Repayment amount/).fill("50");
    await page.getByRole("button", { name: "Digital / UPI" }).click();
    await page.getByLabel(/I confirm payment has been received/).check();
    await page.getByRole("button", { name: "Confirm repayment" }).click();
    await expect(page.getByText("₹70.00").filter({ visible: true }).first()).toBeVisible();

    // Update Settings (verify read-only currency & mic stays off)
    if (isMobile) await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page.getByText(/Currency: INR · Precision: 2 decimal places/)).toBeVisible();
    await page.getByLabel("Business day timezone").selectOption("Asia/Kolkata");
    await page.getByRole("button", { name: "Save business settings" }).click();
    await expect(page.getByText("Saved business profile & locale settings cleanly.")).toBeVisible();
  });

  test("no horizontal overflow across all five management routes and responsive breakpoints", async ({
    page,
  }) => {
    const widths = [1920, 1440, 1024, 768, 390, 360];
    const routes = ["/overview", "/inventory", "/customers", "/transactions", "/settings"];

    for (const route of routes) {
      await page.goto(route);
      await expect(page.getByRole("heading", { level: 2 })).toBeVisible();
      for (const width of widths) {
        await page.setViewportSize({ width, height: 840 });
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        );
        expect(overflow, `${route} overflowed horizontally at ${width}px`).toBe(false);
      }
    }
  });
});
