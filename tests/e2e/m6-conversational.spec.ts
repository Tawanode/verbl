import { expect, test } from "@playwright/test";

test.describe("M6 Conversational Billing Completion & Judge Experience", () => {
  test("queries, natural voice undo, nonempty new-bill safeguard, post-checkout print, and new bill flow", async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name.startsWith("mobile");

    // Provide deterministic mock speech + print capture on window for post-checkout testing
    await page.addInitScript(() => {
      type Opts = {
        sessionId: string;
        onStart: () => void;
        onEnd: () => void;
        onEvent: (e: { sessionId: string; utteranceId: string; text: string; final: boolean }) => void;
        onError: (code: string, message: string) => void;
      };
      let active: Opts | null = null;
      let counter = 0;
      (window as unknown as { __verblPrintCalls: number }).__verblPrintCalls = 0;
      window.print = () => {
        (window as unknown as { __verblPrintCalls: number }).__verblPrintCalls += 1;
      };
      (window as unknown as Record<string, unknown>).__VERBL_TEST_SPEECH_PROVIDER__ = {
        isSupported: () => true,
        async start(opts: Opts) {
          active = opts;
          opts.onStart();
        },
        stop() {
          // Simulated stop
        },
        dispose() {
          active = null;
        },
      };
      (window as unknown as { __verblMockSpeech: unknown }).__verblMockSpeech = {
        emitFinal(transcript: string) {
          if (!active) return;
          counter += 1;
          active.onEvent({
            sessionId: active.sessionId,
            utteranceId: `m6-u-${counter}`,
            text: transcript,
            final: true,
          });
        },
      };
    });

    await page.goto("/");
    if (isMobile) await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByLabel("Business profile").selectOption("sweets");

    // 1. Add items and query current total + item quantity without mutating cart
    await page.getByLabel("Type a command").fill("चार समोसे और एक किलो काजू कतली डाल दो");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,060.00");

    await page.getByLabel("Type a command").fill("कितने पैसे हुए?");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByText(/आपका कुल बिल ₹1,060\.00 है/)).toBeVisible();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,060.00");

    await page.getByLabel("Type a command").fill("बिल में कितनी काजू कतली है?");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByText(/1000 ग्राम/)).toBeVisible();

    // 2. Request print before checkout -> safely rejected as uncommitted
    await page.getByLabel("Type a command").fill("बिल प्रिंट कर दो");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByText(/Complete checkout and payment confirmation before printing/)).toBeVisible();

    // 3. Request new bill while draft is nonempty -> explicit retention prompt protects draft!
    await page.getByLabel("Type a command").fill("नया बिल शुरू करो");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByRole("heading", { name: "Current bill already has items" })).toBeVisible();
    await page.getByRole("button", { name: "Keep current bill" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,060.00");

    // 4. Halve Kaju Katli -> ₹560, Undo -> ₹1,060, Prepare checkout -> Confirm cash sale
    await page.getByLabel("Type a command").fill("काजू कतली का आधा कर दो");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹560.00");

    await page.getByLabel("Type a command").fill("पिछला काम वापस कर दो");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,060.00");

    await page.getByLabel("Type a command").fill("चलो अब बिल बना दो");
    await page.getByRole("button", { name: "Send text command" }).click();
    await page.getByLabel(/I confirm cash payment of/).check();
    await page.getByRole("button", { name: /Confirm sale/ }).click();
    await expect(page.getByText(/Sale committed · VBL-/)).toBeVisible();

    // 5. Post-checkout: Resume voice explicitly -> print via voice -> start new bill via voice
    await page.getByRole("button", { name: "Resume voice" }).click();
    await page.evaluate(() => {
      (window as unknown as { __verblMockSpeech: { emitFinal: (t: string) => void } }).__verblMockSpeech.emitFinal(
        "बिल प्रिंट कर दो",
      );
    });
    await expect(page.getByText(/Print dialog opened for VBL-/)).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __verblPrintCalls: number }).__verblPrintCalls)).toBe(1);

    await page.evaluate(() => {
      (window as unknown as { __verblMockSpeech: { emitFinal: (t: string) => void } }).__verblMockSpeech.emitFinal(
        "नया बिल शुरू करो",
      );
    });
    await expect(page.getByText(/Sale committed · VBL-/)).toHaveCount(0);
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
  });

  test("Judge Guide scenarios run cleanly against isolated playground cart without mutating primary draft", async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name.startsWith("mobile");

    await page.goto("/guide");
    await expect(page.getByRole("heading", { level: 2, name: /Judge Guide/ })).toBeVisible();
    await expect(page.getByText(/does not simulate microphone recognition/i)).toBeVisible();

    // Run the published steps in order, including the compound edit on a two-line cart.
    const runButtons = page.getByRole("button", { name: "Run text" });
    await expect(runButtons.first()).toBeEnabled();
    await runButtons.nth(0).click();
    await expect(page.getByText(/Playground cart \(v1\)/)).toBeVisible();
    await runButtons.nth(1).click();
    await expect(page.getByText(/Playground cart \(v2\)/)).toBeVisible();
    await expect(page.getByText("₹1,060.00").first()).toBeVisible();
    const playground = page.getByRole("complementary").filter({ hasText: "Text-mode testing" });
    for (const [index, total] of ["₹560.00", "₹1,285.00", "₹2,135.00", "₹1,360.00", "₹1,390.00"].entries()) {
      await runButtons.nth(index + 2).click();
      await expect(playground.getByText(total, { exact: true }).first()).toBeVisible();
    }

    // Universal Product Testing card renders dynamic catalogue examples and templates
    await expect(page.getByRole("heading", { name: /Universal Product Testing/ })).toBeVisible();
    await page.getByRole("button", { name: "Fresh draft" }).click();
    await expect(playground.getByText("₹0.00", { exact: true }).first()).toBeVisible();
    const liveMassBtn = page.locator("section").filter({ hasText: "Universal Product Testing" }).getByRole("button", { name: "Run text" }).first();
    await expect(liveMassBtn).toBeEnabled();
    await liveMassBtn.click();
    await expect(playground.getByText("Kaju Katli", { exact: true })).toBeVisible();

    // Return to Live Counter and verify primary cart was untouched
    if (isMobile) await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Live Counter", exact: true }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
  });
});
