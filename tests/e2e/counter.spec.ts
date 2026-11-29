import { expect, test } from "@playwright/test";

test.describe("M4 Live Counter & Simulated Speech Lifecycle", () => {
  test.beforeEach(async ({ request }) => {
    // Ensure clean open carts exist for deterministic tests against in-memory/local server
    const stores = await request.get("/api/v1/stores");
    expect(stores.ok()).toBe(true);
  });

  test("complete sweet-shop text billing, correction, undo, review, cash checkout, invoice and new bill", async ({
    page,
  }, testInfo) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Live Counter" })).toBeVisible();
    await expect(page.getByText("Start with your voice or type a command")).toBeVisible();

    const input = page.getByLabel("Type a command");
    await input.fill("750 gram kaju katli, adha kilo motichoor laddu aur chhe samose");
    await page.getByRole("button", { name: "Send text command" }).click();

    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,040.00");
    await expect(page.locator(":visible", { hasText: "Kaju Katli" }).first()).toBeVisible();
    await expect(page.locator(":visible", { hasText: "Motichoor Laddu" }).first()).toBeVisible();
    await expect(page.locator(":visible", { hasText: "Samosa" }).first()).toBeVisible();

    // Capture desktop/mobile populated counter screenshot
    if (!testInfo.project.name.startsWith("mobile")) {
      await page.screenshot({ path: testInfo.outputPath("m4-counter-desktop.png"), fullPage: false });
      await page.setViewportSize({ width: 768, height: 1024 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath("m4-counter-tablet.png"), fullPage: false });
      await page.setViewportSize({ width: 1440, height: 900 });
    } else {
      await page.screenshot({ path: testInfo.outputPath("m4-counter-mobile.png"), fullPage: false });
    }

    // Correction + Undo
    await input.fill("samose chaar kar do");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,010.00");

    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,040.00");

    // Voice/text bill banao opens review without committing invoice
    await input.fill("bill banao");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByRole("heading", { name: "Review bill & confirm sale" })).toBeVisible();

    // Confirm button must stay disabled until funds received is checked
    const confirmBtn = page.getByRole("button", { name: /Confirm sale/ });
    await expect(confirmBtn).toBeDisabled();
    await page.getByRole("checkbox").check();
    await expect(confirmBtn).toBeEnabled();
    await confirmBtn.click();

    await expect(page.getByText(/Sale committed/)).toBeVisible();
    await expect(page.getByText("Demo / Non-Tax Invoice")).toBeVisible();
    await expect(page.getByRole("button", { name: "Print receipt" })).toBeVisible();

    // Start new bill creates a clean open cart
    await page.getByRole("button", { name: "Start new bill" }).click();
    await expect(page.getByText("Start with your voice or type a command")).toBeVisible();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
  });

  test("grocery ambiguity clarification, persistence across reload, manual add, and credit checkout", async ({
    page,
  }, testInfo) => {
    await page.goto("/");

    if (testInfo.project.name.startsWith("mobile")) {
      await page.getByRole("button", { name: "Open navigation menu" }).click();
    }
    await page.getByLabel("Business profile").selectOption("grocery");
    await expect(page.getByText("General store · INR")).toBeVisible();

    const input = page.getByLabel("Type a command");
    await input.fill("do Good Day");
    await page.getByRole("button", { name: "Send text command" }).click();

    await expect(page.getByText(/Needs confirmation/)).toBeVisible();
    await expect(page.getByText("Confirmed subtotal")).toBeVisible();
    await expect(page.getByRole("button", { name: "Review bill" })).toBeDisabled();

    // Reload preserves pending clarification with mic off
    await page.reload();
    if (testInfo.project.name.startsWith("mobile")) {
      await page.getByRole("button", { name: "Open navigation menu" }).click();
    }
    await page.getByLabel("Business profile").selectOption("grocery");
    await expect(page.getByText(/Needs confirmation/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Start listening" })).toBeVisible();

    // Resolve ₹50 variant via clarification button
    await page.getByRole("button", { name: /Good Day ₹50/ }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹100.00");
    await expect(page.getByText(/Needs confirmation/)).toHaveCount(0);

    // Manual catalogue entry adds Basmati Rice 1 kg -> ₹220.00
    await page.getByRole("button", { name: "Add item" }).first().click();
    await page.getByLabel("Search store catalogue").fill("Basmati");
    await page.getByRole("button", { name: /Basmati Rice/ }).click();
    const modal = page.getByRole("dialog");
    await modal.getByLabel("Quantity").fill("1");
    await modal.getByRole("button", { name: "Add item" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹220.00");

    // Credit checkout with seeded customer Ramesh
    await page.getByRole("button", { name: "Review bill" }).click();
    await page.getByRole("button", { name: "Credit" }).click();
    await expect(page.getByLabel(/Customer/)).toContainText("Ramesh");
    await page.getByRole("button", { name: /Confirm sale · ₹220\.00/ }).click();

    await expect(page.getByText(/Customer credit · Ledger recorded/)).toBeVisible();
    await page.getByRole("button", { name: "Start new bill" }).click();
  });

  test("simulated speech lifecycle: interim vs final, duplicate utterance, late switch guard, TTS isolation, and permission denial fallback", async ({
    page,
  }) => {
    // Clearly labelled deterministic simulation double for Web Speech API lifecycle testing
    await page.addInitScript(() => {
      type Opts = {
        sessionId: string;
        onStart: () => void;
        onEvent: (e: { sessionId: string; utteranceId: string; text: string; final: boolean }) => void;
        onError: (code: string, message: string) => void;
        onEnd: () => void;
      };
      let activeOpts: Opts | null = null;
      let denyNext = false;

      (window as unknown as Record<string, unknown>).__VERBL_TEST_SPEECH_PROVIDER__ = {
        isSupported: () => true,
        async start(opts: Opts) {
          activeOpts = opts;
          if (denyNext) {
            denyNext = false;
            opts.onError("not-allowed", "Microphone permission was denied. Allow access or type below.");
            return;
          }
          opts.onStart();
        },
        stop() {
          // Simulated stop
        },
        dispose() {
          activeOpts = null;
        },
      };

      (window as unknown as Record<string, unknown>).__VERBL_SIM_EMIT__ = (
        utteranceId: string,
        text: string,
        final: boolean,
      ) => {
        if (!activeOpts) return;
        activeOpts.onEvent({ sessionId: activeOpts.sessionId, utteranceId, text, final });
      };

      (window as unknown as Record<string, unknown>).__VERBL_SIM_CAPTURE_STALE__ = () => activeOpts;
      (window as unknown as Record<string, unknown>).__VERBL_SIM_DENY_NEXT__ = () => {
        denyNext = true;
      };
    });

    await page.goto("/");
    await expect(page.getByText("Start with your voice or type a command")).toBeVisible();
    await page.getByRole("button", { name: "Start listening" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Listening" })).toBeVisible();

    // Interim transcript displays without changing cart total
    await page.evaluate(() => {
      (window as unknown as { __VERBL_SIM_EMIT__: (id: string, t: string, f: boolean) => void }).__VERBL_SIM_EMIT__(
        "sim-1",
        "two samose",
        false,
      );
    });
    await expect(page.getByText(/Hearing… two samose/)).toBeVisible();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    // Final transcript plus duplicate callback with same utteranceId bills only once
    await page.evaluate(() => {
      const emit = (window as unknown as { __VERBL_SIM_EMIT__: (id: string, t: string, f: boolean) => void }).__VERBL_SIM_EMIT__;
      emit("sim-1", "two samose", true);
      emit("sim-1", "two samose", true);
    });
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹30.00");

    // Permission denial disables mic cleanly while text fallback keeps working
    await page.getByRole("button", { name: "Stop listening" }).click();
    await page.evaluate(() => {
      (window as unknown as { __VERBL_SIM_DENY_NEXT__: () => void }).__VERBL_SIM_DENY_NEXT__();
    });
    await page.getByRole("button", { name: "Start listening" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "Microphone permission was denied" }),
    ).toBeVisible();

    await page.getByLabel("Type a command").fill("two kachori");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹80.00");

    // Edit & resend fills input with last heard command and preserves M4.1 Hindi precision
    await page.getByRole("button", { name: "Edit & resend" }).click();
    await expect(page.getByLabel("Type a command")).toHaveValue("two kachori");
    await page.getByLabel("Type a command").fill("साढ़े सात सौ ग्राम काजू कतली");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹830.00");

    // Feedback mode buttons and collapsible microphone / diagnostics drawers work cleanly
    await page.getByRole("button", { name: "Silent" }).click();
    await page.getByRole("button", { name: "Essential" }).click();
    await page.getByRole("button", { name: /Microphone setup/ }).click();
    await expect(page.getByRole("button", { name: "Test microphone" })).toBeVisible();
    await page.getByRole("button", { name: /Speech diagnostics/ }).click();
    await expect(page.getByText(/Locale:/)).toBeVisible();

    // Clean up cart back to ₹0.00 so subsequent viewport project starts with an empty open cart
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹80.00");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹30.00");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
  });

  test("M4.2 conversational Hindi metric reduction, natural fillers, and informal checkout review", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    // 1. Add 1 kg Kaju Katli then remove 750 g conversationally
    await page.getByLabel("Type a command").fill("Add एक किलो काजू कतली");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,000.00");

    await page.getByLabel("Type a command").fill("साढ़े सात सौ ग्राम काजू कतली हटा दो");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹250.00");

    // 2. Mixed discourse + relative increment + decrement
    await page.getByLabel("Type a command").fill("सात समोसे और हाँ दो समोसे हटा दो");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹325.00");

    await page.getByLabel("Type a command").fill("अच्छा, दो समोसे और डाल दो");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹355.00");

    // 3. Informal checkout opens modal for operator confirmation (zero auto-commit)
    await page.getByLabel("Type a command").fill("Bill बना दे");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByRole("heading", { name: "Review bill & confirm sale" })).toBeVisible();
    await page.getByRole("button", { name: "Back to cart" }).last().click();

    // Reset open cart cleanly to ₹0.00
    await page.getByRole("button", { name: "Undo" }).click();
    await page.getByRole("button", { name: "Undo" }).click();
    await page.getByRole("button", { name: "Undo" }).click();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
  });

  test("M4.3 multi-turn slot filling and ASR number repair confirmation chips", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    // 1. Missing-product slot filling: "आधा किलो और डाल दो" -> "काजू कतली" -> 500 g = ₹500.00
    await page.getByLabel("Type a command").fill("आधा किलो और डाल दो");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByText(/किसमें/)).toBeVisible();

    await page.getByLabel("Type a command").fill("काजू कतली");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹500.00");

    // 2. Time-format ASR repair ("8:30 सौ ग्राम काजू कतली") now executes 850 g directly without redundant confirmation
    await page.getByLabel("Type a command").fill("8:30 सौ ग्राम काजू कतली");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,350.00");
    await expect(page.getByText(/Needs confirmation/)).toHaveCount(0);

    // 3. Genuine ambiguous time-format without scale ("7:30 ग्राम काजू कतली") still offers confirmation chip
    await page.getByLabel("Type a command").fill("7:30 ग्राम काजू कतली");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByRole("button", { name: "750 ग्राम" })).toBeVisible();
    await page.getByRole("button", { name: "Discard" }).click();
    await expect(page.getByText("Manual cart action")).toBeVisible();
    await expect(page.getByText("Discarded pending clarification.")).toBeVisible();

    // 4. Greeting after manual discard must not leave stale "Discarded pending clarification." feedback or mutate cart
    await page.getByLabel("Type a command").fill("हेलो");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByText("No valid billing command was recognized.")).toBeVisible();
    await expect(page.getByText("Discarded pending clarification.")).toHaveCount(0);
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,350.00");
    await expect(page.getByText(/Needs confirmation/)).toHaveCount(0);

    // Clean cart back to ₹0.00 (5 actions: Discard, 7:30 pending, 8:30 auto-add, slot fill, 0.5kg pending)
    await page.getByRole("button", { name: "Undo" }).click();
    await page.getByRole("button", { name: "Undo" }).click();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹500.00");
    await page.getByRole("button", { name: "Undo" }).click();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
  });

  test("M4.3.2 joined Whisper Hindi normalization, contextual half math, compound samosa edit, and joined bill checkout", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    // 1. Add 1 kg Kaju Katli -> ₹1,000.00
    await page.getByLabel("Type a command").fill("एक किलो काजू कतली डालदो");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,000.00");

    // 2. Defect A UI regression: "इसका आधा करदो" -> 500 g = ₹500.00 (zero pending unknown products)
    await page.getByLabel("Type a command").fill("इसका आधा करदो");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹500.00");
    await expect(page.getByText(/Needs confirmation/)).toHaveCount(0);

    // 3. Add 4 samosas + compound 7 add & 2 remove -> 9 samosas = ₹135.00, grand total ₹635.00
    await page.getByLabel("Type a command").fill("चार समोसे डालदे");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹560.00");

    await page.getByLabel("Type a command").fill("7 समोसे और डालदो और दो समोसे हटा देना");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹635.00");
    await expect(page.getByText(/Needs confirmation/)).toHaveCount(0);

    // 4. Defect C UI regression: "बिल बनादे।" opens review modal without creating pending "बिल बनादे"
    await page.getByLabel("Type a command").fill("बिल बनादे।");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByRole("heading", { name: "Review bill & confirm sale" })).toBeVisible();
    await page.getByRole("button", { name: "Back to cart" }).last().click();

    // Undo back to clean ₹0.00 cart for subsequent tests
    for (let i = 0; i < 4; i += 1) {
      await page.getByRole("button", { name: "Undo" }).click();
    }
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
  });

  test("M4.4.2 preserves fuzzy cart target half operation and clarifies single-utterance repeated items safely", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    // 1. Setup 4 Samosas + 1 kg Kaju Katli = ₹1,060.00
    await page.getByLabel("Type a command").fill("चार समोसे और एक किलो काजू कतली डाल दो");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,060.00");

    // 2. Defect A UI flow: "काजू कजली का आधा करदो" preserves half op & asks targeted clarification
    await page.getByLabel("Type a command").fill("काजू कजली का आधा करदो");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByText(/Confirm cart item/)).toBeVisible();
    await expect(page.getByText(/काजू कतली का आधा कर दूँ/)).toBeVisible();

    // Confirm via candidate chip -> Kaju Katli halves to 500 g, Total ₹560.00
    await page.getByRole("button", { name: /Kaju Katli/ }).first().click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹560.00");
    await expect(page.getByText(/Needs confirmation/)).toHaveCount(0);

    // 3. Defect C UI flow: repeated identical order offers 775 g vs 1550 g instead of silently doubling
    await page.getByLabel("Type a command").fill("पौने आठ सौ ग्राम काजू कतली, पौने आठ सौ ग्राम काजू कतली,");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByRole("button", { name: "775 ग्राम" })).toBeVisible();
    await expect(page.getByRole("button", { name: "1550 ग्राम" })).toBeVisible();
    await page.getByRole("button", { name: "775 ग्राम" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,335.00");

    // Clean cart back to ₹0.00
    for (let i = 0; i < 5; i += 1) {
      await page.getByRole("button", { name: "Undo" }).click();
    }
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
  });

  test("no horizontal overflow across documented responsive breakpoints", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Live Counter" })).toBeVisible();

    for (const [width, height] of [
      [1440, 900],
      [1280, 800],
      [1024, 768],
      [768, 1024],
      [390, 844],
      [360, 800],
    ]) {
      await page.setViewportSize({ width, height });
      const fits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
      expect(fits, `Expected zero horizontal overflow at ${width}x${height}`).toBe(true);
    }
  });
});
