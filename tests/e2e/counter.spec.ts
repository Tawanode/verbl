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

    // Credit checkout with seeded customer Ramesh (must require explicit selection)
    await page.getByRole("button", { name: "Review bill" }).click();
    await page.getByRole("button", { name: "Credit" }).click();
    await expect(page.getByRole("button", { name: /Confirm sale/ })).toBeDisabled();
    await page.getByLabel(/Customer/).selectOption({ label: "Ramesh" });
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

      let staleOpts: Opts | null = null;
      (window as unknown as Record<string, unknown>).__VERBL_SIM_CAPTURE_STALE__ = () => {
        staleOpts = activeOpts;
      };
      (window as unknown as Record<string, unknown>).__VERBL_SIM_EMIT_STALE__ = (
        utteranceId: string,
        text: string,
      ) => {
        staleOpts?.onEvent({ sessionId: staleOpts.sessionId, utteranceId, text, final: true });
      };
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

  test("M7.2.2 blocks text, keyboard, and mic submission until delayed initial and switched carts are ready", async ({
    page,
  }, testInfo) => {
    const commandRequests: string[] = [];
    page.on("request", (req) => {
      if (req.method() === "POST" && /\/api\/v1\/stores\/[^/]+\/carts\/[^/]+\/commands$/.test(req.url())) {
        commandRequests.push(req.url());
      }
    });

    let releaseSweetsCart!: () => void;
    const sweetsCartGate = new Promise<void>((resolve) => {
      releaseSweetsCart = resolve;
    });
    let delayedSweetsOnce = true;

    await page.route("**/api/v1/stores/sweets/carts*", async (route) => {
      if (delayedSweetsOnce && route.request().method() === "GET") {
        delayedSweetsOnce = false;
        await sweetsCartGate;
      }
      await route.continue();
    });

    await page.goto("/");

    const input = page.getByLabel("Type a command");
    const sendBtn = page.getByRole("button", { name: "Send text command" });
    const micBtn = page.getByRole("button", { name: "Start listening" });
    const sampleBtn = page.getByRole("button", { name: "bill banao" });

    // Cart is still loading: controls disabled and loading indicator shown
    await expect(page.getByText("Loading cart…")).toBeVisible();
    await expect(micBtn).toBeDisabled();
    await expect(sampleBtn).toBeDisabled();

    // Entering text and pressing Enter while loading must preserve input and block submission
    await input.fill("two samose");
    await expect(sendBtn).toBeDisabled();
    await input.press("Enter");
    await expect(input).toHaveValue("two samose");
    await expect(page.getByText("Loading cart…")).toBeVisible();
    expect(commandRequests).toHaveLength(0);

    // Release delayed Sweets cart response -> controls enable and preserved text submits once
    releaseSweetsCart();
    await expect(page.getByText("Ready for your order.")).toBeVisible();
    await expect(sendBtn).toBeEnabled();
    await expect(micBtn).toBeEnabled();
    await expect(input).toHaveValue("two samose");
    await sendBtn.click();

    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹30.00");
    expect(commandRequests).toHaveLength(1);
    expect(commandRequests[0]).toContain("/stores/sweets/carts/");

    // Delayed store switch to Grocery must block commands against both old and unavailable carts
    let releaseGroceryCart!: () => void;
    const groceryCartGate = new Promise<void>((resolve) => {
      releaseGroceryCart = resolve;
    });
    let delayedGroceryOnce = true;

    await page.route("**/api/v1/stores/grocery/carts*", async (route) => {
      if (delayedGroceryOnce && route.request().method() === "GET") {
        delayedGroceryOnce = false;
        await groceryCartGate;
      }
      await route.continue();
    });

    const isMobile = testInfo.project.name.startsWith("mobile");
    if (isMobile) {
      await page.getByRole("button", { name: "Open navigation menu" }).click();
    }
    await page.getByLabel("Business profile").selectOption("grocery");

    await expect(page.getByText("Loading cart…")).toBeVisible();
    await expect(micBtn).toBeDisabled();
    await input.fill("one kilo basmati rice");
    await expect(sendBtn).toBeDisabled();
    await input.press("Enter");
    await expect(input).toHaveValue("one kilo basmati rice");
    expect(commandRequests).toHaveLength(1);

    // Release delayed Grocery cart -> keyboard Enter works once ready against Grocery only
    releaseGroceryCart();
    await expect(page.getByText("Ready for your order.")).toBeVisible();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
    await expect(sendBtn).toBeEnabled();
    await expect(input).toHaveValue("one kilo basmati rice");
    await input.press("Enter");

    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹120.00");
    expect(commandRequests).toHaveLength(2);
    expect(commandRequests[1]).toContain("/stores/grocery/carts/");

    // Reset both test carts cleanly to ₹0.00 for downstream test isolation
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
    if (isMobile) {
      await page.getByRole("button", { name: "Open navigation menu" }).click();
    }
    await page.getByLabel("Business profile").selectOption("sweets");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹30.00");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
  });

  test("M7.2.3 Section 13 & 14: complete voice-controlled Sweet Shop checkout, B1/B2/C reliability, language switching, and safety guards", async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => {
      type Opts = {
        sessionId: string;
        locale: string;
        onStart: () => void;
        onEvent: (e: { sessionId: string; utteranceId: string; text: string; final: boolean }) => void;
        onError: (code: string, message: string) => void;
        onEnd: () => void;
      };
      let activeOpts: Opts | null = null;
      const startedLocales: string[] = [];
      let disposeCount = 0;

      (window as unknown as Record<string, unknown>).__VERBL_TEST_SPEECH_PROVIDER__ = {
        isSupported: () => true,
        async start(opts: Opts) {
          activeOpts = opts;
          startedLocales.push(opts.locale);
          opts.onStart();
        },
        stop() {
          // Simulated stop
        },
        dispose() {
          disposeCount += 1;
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
      let staleOpts: Opts | null = null;
      (window as unknown as Record<string, unknown>).__VERBL_SIM_CAPTURE_STALE__ = () => {
        staleOpts = activeOpts;
      };
      (window as unknown as Record<string, unknown>).__VERBL_SIM_EMIT_STALE__ = (
        utteranceId: string,
        text: string,
      ) => {
        staleOpts?.onEvent({ sessionId: staleOpts.sessionId, utteranceId, text, final: true });
      };
      (window as unknown as Record<string, unknown>).__VERBL_TEST_FEEDBACK_PROVIDER__ = {
        isSupported: () => true,
        speak(_text: string, opts: { onStart?: () => void; onEnd?: () => void }) {
          opts.onStart?.();
          setTimeout(() => opts.onEnd?.(), 15);
        },
        cancel() {
          // Simulated cancel
        },
      };
      (window as unknown as Record<string, unknown>).__VERBL_SIM_STATS__ = () => ({
        startedLocales: [...startedLocales],
        disposeCount,
        activeLocale: activeOpts?.locale ?? null,
      });
      window.print = () => {
        (window as unknown as Record<string, unknown>).__VERBL_PRINT_CALLED__ =
          (((window as unknown as Record<string, unknown>).__VERBL_PRINT_CALLED__ as number) || 0) + 1;
      };
    });

    const uniqueCustomer = `Customer ${testInfo.project.name === "mobile-counter" ? "Mob" : "Desk"} ${Date.now()}`;

    await page.goto("/");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    // Verify Browser STT single-locale disclosure caveat is visible
    await expect(page.getByText(/single locale\/session/)).toBeVisible();

    // Start listening
    await page.getByRole("button", { name: "Start listening" }).click();
    await expect(page.getByRole("button", { name: "Stop listening" })).toBeVisible();

    // 1. Language switch English -> Hinglish disposes old recognizer cleanly & blocks stale events
    const setLang = async (mode: "en" | "hinglish") => {
      await page
        .getByRole("group", { name: "Speech recognition language" })
        .getByRole("button", { name: mode === "en" ? "English" : "Hinglish", exact: true })
        .click();
    };

    await setLang("en");
    await page.waitForFunction(() => {
      const s = (window as unknown as { __VERBL_SIM_STATS__?: () => { activeLocale: string | null } }).__VERBL_SIM_STATS__?.();
      return s?.activeLocale === "en-IN";
    });
    await page.evaluate(() =>
      (window as unknown as { __VERBL_SIM_CAPTURE_STALE__: () => void }).__VERBL_SIM_CAPTURE_STALE__(),
    );
    await setLang("hinglish");
    await page.waitForFunction(() => {
      const s = (
        window as unknown as { __VERBL_SIM_STATS__?: () => { activeLocale: string | null; disposeCount: number } }
      ).__VERBL_SIM_STATS__?.();
      return s?.activeLocale === "hi-IN" && (s?.disposeCount ?? 0) >= 1;
    });
    // Late event on stale EN recognizer must be ignored silently
    await page.evaluate(() => {
      (window as unknown as { __VERBL_SIM_EMIT_STALE__: (id: string, text: string) => void }).__VERBL_SIM_EMIT_STALE__(
        "stale-en-1",
        "two samose",
      );
    });
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    const emitVoice = async (utteranceId: string, text: string, final = true) => {
      await expect(
        page.getByRole("status").filter({ hasText: /^(Listening|Hearing you…)$/ }),
      ).toBeVisible();
      await page.evaluate(
        ([id, t, f]) => {
          (
            window as unknown as {
              __VERBL_SIM_EMIT__: (id: string, t: string, f: boolean) => void;
            }
          ).__VERBL_SIM_EMIT__(id, t, f);
        },
        [utteranceId, text, final] as const,
      );
    };

    // 2. B1 + Phase C verification on live counter
    await emitVoice("m723-b1", "एड 1 क का काजू कतली एंड थ्री समोसा");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹45.00");
    await expect(page.getByRole("button", { name: "1 kg" })).toBeVisible();
    // Interpreted line visible below Heard when command.normalized differs
    await expect(page.getByText(/^Interpreted:/)).toBeVisible();

    await emitVoice("m723-discard-all", "डिस्कार्ड अननोन प्रोडक्ट्स");
    await expect(page.getByText(/Needs confirmation/)).toHaveCount(0);
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹45.00");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByText(/Needs confirmation/)).toBeVisible();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    // 3. Full Section 13 Sweet Shop Voice Checkout Scenario
    await emitVoice("s13-1", "एक किलो काजू कतली दो किलो मोतीचूर लड्डू तीन समोसे और एक डब्बा रसमलाई");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,965.00");

    await emitVoice("s13-2", "काजू कतली का आधा कर दो");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,465.00");

    await emitVoice("s13-3", "दो समोसे और डाल दो");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,495.00");

    await emitVoice("s13-4", "पिछला कम वापस कर दो");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,465.00");

    // Track checkout POST count so generic affirmatives / method switch / interim cannot commit early
    let checkoutPosts = 0;
    page.on("request", (req) => {
      if (req.method() === "POST" && /\/checkout$/.test(req.url())) {
        checkoutPosts += 1;
      }
    });

    // Open checkout by voice
    await emitVoice("s13-5", "चलो बिल बना दो");
    await expect(page.getByRole("heading", { name: "Review bill & confirm sale" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop checkout listening" })).toBeVisible();

    // Unknown customer -> ask explicit creation -> confirm -> selected without synthetic phone
    await emitVoice("s13-6", `Customer name ${uniqueCustomer}`);
    await expect(page.getByRole("button", { name: `Create customer “${uniqueCustomer}”` })).toBeVisible();

    await emitVoice("s13-7", "Yes create");
    await expect(page.getByLabel(/Customer/)).toContainText(uniqueCustomer);

    // Cash payment -> Payment received -> generic "yes"/"हाँ" must NOT finalize -> "Confirm sale" commits once
    await emitVoice("s13-8", "Cash payment");
    await expect(page.getByRole("button", { name: "Cash", pressed: true })).toBeVisible();
    expect(checkoutPosts).toBe(0);

    await emitVoice("s13-9", "Payment received");
    expect(checkoutPosts).toBe(0);

    // Generic affirmative & interim speech must not create invoice
    await emitVoice("s13-neg-interim", "Confirm sale", false);
    await emitVoice("s13-neg-yes", "yes", true);
    await emitVoice("s13-neg-haan", "हाँ", true);
    await expect(page.getByRole("heading", { name: "Review bill & confirm sale" })).toBeVisible();
    expect(checkoutPosts).toBe(0);

    // Switching settlement method after acknowledgement invalidates confirmation target cleanly
    await emitVoice("s13-switch-upi", "Digital payment");
    await expect(page.getByRole("button", { name: "Digital / UPI", pressed: true })).toBeVisible();
    // Attempting Confirm sale right after switching without re-acknowledging UPI payment must stay un-committed
    await emitVoice("s13-switch-confirm-blocked", "Confirm sale");
    expect(checkoutPosts).toBe(0);

    // Switch back to Cash, acknowledge payment, then Confirm sale -> exactly ONE invoice
    await emitVoice("s13-cash-again", "Cash payment");
    await emitVoice("s13-ack-2", "Payment received");
    await emitVoice("s13-confirm-final", "Confirm sale");
    await expect(page.getByRole("button", { name: "Print receipt" })).toBeVisible();
    expect(checkoutPosts).toBe(1);

    // Print + Start new bill via post-checkout voice
    await emitVoice("s13-print", "Print the bill");
    await page.waitForFunction(
      () => ((window as unknown as { __VERBL_PRINT_CALLED__?: number }).__VERBL_PRINT_CALLED__ ?? 0) >= 1,
    );

    await emitVoice("s13-newbill", "Start a new bill");
    await expect(page.getByRole("button", { name: "Print receipt" })).toHaveCount(0);
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    // 4. Negative check: manual checkout keeps mic OFF & Credit requires customer
    await page.getByLabel("Type a command").fill("दो समोसे डाल दो");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹30.00");

    // Ensure voice is stopped before opening checkout manually
    const stopBtn = page.getByRole("button", { name: "Stop listening" });
    if (await stopBtn.isVisible()) {
      await stopBtn.click();
    }
    await page.getByRole("button", { name: "Review bill" }).click();
    await expect(page.getByRole("heading", { name: "Review bill & confirm sale" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Start voice checkout" })).toBeVisible();

    await page.getByLabel("Checkout voice command").fill("Credit payment");
    await page.getByRole("button", { name: "Run checkout command" }).click();
    await expect(page.getByText(/Credit selected\. Please tell me the customer's name\./)).toBeVisible();
    await page.getByRole("button", { name: "Back to cart" }).last().click();

    // Clean cart back to ₹0.00
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
  });

  test("M7.2.4 Scenarios A-H: Devanagari-English math, total query, checkout visibility, prerequisite blocking, UPI/Credit ledger, and duplicate guard", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      type Opts = {
        sessionId: string;
        locale: string;
        onStart: () => void;
        onEvent: (e: { sessionId: string; utteranceId: string; text: string; final: boolean }) => void;
        onError: (code: string, message: string) => void;
        onEnd: () => void;
      };
      let activeOpts: Opts | null = null;
      const ttsLog: { text: string; locale: string }[] = [];

      (window as unknown as Record<string, unknown>).__VERBL_TEST_SPEECH_PROVIDER__ = {
        isSupported: () => true,
        async start(opts: Opts) {
          activeOpts = opts;
          opts.onStart();
        },
        stop() {
          // Simulated stop
        },
        dispose() {
          activeOpts = null;
        },
      };
      (window as unknown as Record<string, unknown>).__VERBL_TEST_FEEDBACK_PROVIDER__ = {
        isSupported: () => true,
        speak(text: string, opts: { locale: string; onStart?: () => void; onEnd?: () => void }) {
          ttsLog.push({ text, locale: opts.locale });
          opts.onStart?.();
          setTimeout(() => opts.onEnd?.(), 15);
        },
        cancel() {
          // Simulated cancel
        },
      };
      (window as unknown as Record<string, unknown>).__VERBL_SIM_EMIT__ = (
        utteranceId: string,
        text: string,
        final = true,
      ) => {
        activeOpts?.onEvent({ sessionId: activeOpts.sessionId, utteranceId, text, final });
      };
      (window as unknown as Record<string, unknown>).__VERBL_SIM_LOCALE__ = function getSimLocale() {
        return activeOpts?.locale ?? null;
      };
      (window as unknown as Record<string, unknown>).__VERBL_TTS_LOG__ = ttsLog;
    });

    await page.goto("/");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    // Verify English locale switch actually configures en-IN and Hinglish configures hi-IN
    const langGroup = page.getByRole("group", { name: "Speech recognition language" });
    await page.getByRole("button", { name: "Start listening" }).click();
    await page.waitForFunction(
      () => (window as unknown as { __VERBL_SIM_LOCALE__: () => string | null }).__VERBL_SIM_LOCALE__() === "hi-IN",
    );
    await langGroup.getByRole("button", { name: "English", exact: true }).click();
    await page.waitForFunction(
      () => (window as unknown as { __VERBL_SIM_LOCALE__: () => string | null }).__VERBL_SIM_LOCALE__() === "en-IN",
    );
    await langGroup.getByRole("button", { name: "Hinglish", exact: true }).click();
    await page.waitForFunction(
      () => (window as unknown as { __VERBL_SIM_LOCALE__: () => string | null }).__VERBL_SIM_LOCALE__() === "hi-IN",
    );

    const emitVoice = async (utteranceId: string, text: string, final = true) => {
      await expect(
        page.getByRole("status").filter({ hasText: /^(Listening|Hearing you…)$/ }),
      ).toBeVisible();
      await page.evaluate(
        ([id, t, f]) => {
          (
            window as unknown as {
              __VERBL_SIM_EMIT__: (id: string, t: string, f: boolean) => void;
            }
          ).__VERBL_SIM_EMIT__(id, t, f);
        },
        [utteranceId, text, final] as const,
      );
    };

    // Scenario A: 1 kg Kaju Katli + 1 Samosa = ₹1,015.00
    await emitVoice("m724-init", "1 kg Kaju Katli and 1 Samosa");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,015.00");

    // Halve Kaju Katli via Devanagari-English "मेक द काजू कतली हाफ" -> ₹515.00 without "0.5"
    await emitVoice("m724-half", "मेक द काजू कतली हाफ");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹515.00");
    await expect(page.getByText(/Interpreted:.*0\.5/)).toHaveCount(0);

    // Read-only total query "व्हाट इस द टोटल" -> shows ₹515.00 with zero mutation
    await emitVoice("m724-total", "व्हाट इस द टोटल");
    await expect(page.getByText("आपका कुल बिल ₹515.00 है।")).toBeVisible();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹515.00");

    let checkoutPosts = 0;
    page.on("request", (req) => {
      if (req.method() === "POST" && /\/checkout$/.test(req.url())) {
        checkoutPosts += 1;
      }
    });

    // Scenario B + D + Section 10: Checkout visibility & guards
    await emitVoice("m724-open-chk", "चलो बिल बना दो");
    const dialog = page.getByRole("dialog", { name: "Review bill & confirm sale" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Method: Cash")).toBeVisible();
    await expect(dialog.getByText("Customer: Walk-in customer")).toBeVisible();
    await expect(dialog.getByText("Payment: Not acknowledged")).toBeVisible();
    await expect(dialog.getByText(/once you have received ₹515\.00/).first()).toBeVisible();

    // Missing payment acknowledgement blocks "कंफर्म सेल" cleanly with actionable feedback
    await emitVoice("m724-confirm-early", "कंफर्म सेल");
    await expect(
      dialog.getByText("Cash payment has not been acknowledged. Please say Cash received after receiving the payment."),
    ).toBeVisible();
    expect(checkoutPosts).toBe(0);

    // Ambiguous "कैश पेमेंट हाँ कर दो" MUST NOT check payment acknowledgement or finalize
    await emitVoice("m724-ambig-ack", "कैश पेमेंट हाँ कर दो");
    await expect(dialog.getByRole("checkbox")).not.toBeChecked();
    await expect(dialog.getByText("Payment: Not acknowledged")).toBeVisible();
    expect(checkoutPosts).toBe(0);

    // Negative instructions while awaiting payment acknowledgement & awaiting new-customer confirmation
    await emitVoice("m724-neg-await-pay", "पेमेंट नहीं मिली है।");
    await emitVoice("m724-neg-await-cust-setup", "Customer name Ghost Negative Customer");
    await expect(dialog.getByRole("button", { name: /Create customer/ })).toBeVisible();
    await emitVoice("m724-neg-in-cust", "Do not confirm the sale.");
    await expect(dialog.getByRole("button", { name: /Create customer/ })).toHaveCount(0);
    await expect(dialog.getByText("Customer: Walk-in customer")).toBeVisible();
    await emitVoice("m724-neg-hindi-conf", "बिल कन्फर्म मत करो।");
    expect(checkoutPosts).toBe(0);

    // Explicit settlement -> Cash payment
    await emitVoice("m724-cash", "कैश पेमेंट");
    await expect(dialog.getByRole("button", { name: "Cash", pressed: true })).toBeVisible();
    expect(checkoutPosts).toBe(0);

    // Unambiguous acknowledgement -> "कैश मिल गया है" checks acknowledgement without finalizing
    await emitVoice("m724-cash-rcvd", "कैश मिल गया है");
    await expect(dialog.getByRole("checkbox")).toBeChecked();
    await expect(dialog.getByText("Payment: Acknowledged")).toBeVisible();
    await expect(dialog.getByText("Interpreted: Payment acknowledgement (Cash)")).toBeVisible();
    expect(checkoutPosts).toBe(0);

    // Negative statement AFTER positive acknowledgement MUST revoke authorization state safely
    await emitVoice("m724-revoke-after-ack", "Payment has not been received.");
    await expect(dialog.getByRole("checkbox")).not.toBeChecked();
    await expect(dialog.getByText("Payment: Not acknowledged")).toBeVisible();
    await emitVoice("m724-confirm-after-revoke", "कंफर्म सेल");
    expect(checkoutPosts).toBe(0);

    // Re-acknowledge cleanly and confirm sale -> commits ONCE (₹515.00)
    await emitVoice("m724-cash-rcvd-2", "कैश मिल गया है");
    await expect(dialog.getByRole("checkbox")).toBeChecked();
    await emitVoice("m724-confirm-sale", "कंफर्म सेल");
    await expect(page.getByRole("button", { name: "Print receipt" })).toBeVisible();
    expect(checkoutPosts).toBe(1);

    await emitVoice("m724-new-1", "Start a new bill");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    // Scenario E: UPI acknowledgement, server failure safety guard, and confirmation
    let failUpiOnce = true;
    await page.route("**/checkout", async (route) => {
      if (failUpiOnce && route.request().method() === "POST") {
        failUpiOnce = false;
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "SERVER_ERROR", message: "Simulated server failure" } }),
        });
        return;
      }
      await route.continue();
    });

    const startAfterNew1 = page.getByRole("button", { name: "Start listening" });
    if (await startAfterNew1.isVisible()) {
      await startAfterNew1.click();
    }
    await emitVoice("m724-upi-item", "1 Samosa");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹15.00");
    await emitVoice("m724-upi-open", "bill banao");
    await expect(dialog).toBeVisible();
    await emitVoice("m724-upi-select", "यूपीआई");
    await expect(dialog.getByRole("button", { name: "Digital / UPI", pressed: true })).toBeVisible();
    await emitVoice("m724-upi-ack", "यूपीआई का भुगतान मिल गया है");
    await expect(dialog.getByRole("checkbox")).toBeChecked();

    await emitVoice("m724-upi-confirm-fail", "कंफर्म सेल");
    await expect(dialog.getByRole("alert").filter({ hasText: /Simulated server failure/ })).toBeVisible();
    const ttsCountAfterFailure = await page.evaluate(
      () =>
        (window as unknown as { __VERBL_TTS_LOG__: { text: string }[] }).__VERBL_TTS_LOG__.filter((e) =>
          e.text.includes("Sale completed"),
        ).length,
    );
    expect(ttsCountAfterFailure).toBe(0);

    // Retry after transient 500 succeeds cleanly and completes silently under M7.2.12
    await emitVoice("m724-upi-confirm-ok", "कंफर्म सेल");
    await expect(page.getByRole("button", { name: "Print receipt" })).toBeVisible();
    expect(checkoutPosts).toBe(3);

    await emitVoice("m724-new-2", "Start a new bill");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    // Scenario F + G: Select Ramesh, acknowledge Cash, then switch to Credit -> invalidates previous acknowledgement cleanly
    const startAfterNew2 = page.getByRole("button", { name: "Start listening" });
    if (await startAfterNew2.isVisible()) {
      await startAfterNew2.click();
    }
    await emitVoice("m724-cred-item", "2 Samosa");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹30.00");
    await emitVoice("m724-cred-open", "bill banao");
    await expect(dialog).toBeVisible();
    await emitVoice("m724-cust", "कस्टमर नेम Ramesh");
    await expect(dialog.getByLabel(/Customer/)).toContainText("Ramesh");
    await emitVoice("m724-cash-pre", "कैश पेमेंट");
    await emitVoice("m724-cash-ack-pre", "कैश मिल गया है");
    await expect(dialog.getByRole("checkbox")).toBeChecked();

    await emitVoice("m724-switch-credit", "क्रेडिट");
    await expect(dialog.getByRole("button", { name: "Credit", pressed: true })).toBeVisible();
    await expect(dialog.getByText("Payment: On credit ledger")).toBeVisible();
    await expect(dialog.getByText("Credit selected for Ramesh. Confirm credit sale of ₹30.00?")).toBeVisible();
    await emitVoice("m724-cred-confirm", "कंफर्म सेल");
    await expect(page.getByRole("button", { name: "Print receipt" })).toBeVisible();
    expect(checkoutPosts).toBe(4);

    await emitVoice("m724-new-3", "Start a new bill");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
  });

  test("M7.2.5 Part A: English recognition pronunciation variants, voice clarification confirmation & multi-product billing", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      type Opts = {
        sessionId: string;
        locale: string;
        phraseHints?: { phrase: string; boost?: number }[];
        onStart: () => void;
        onEvent: (e: {
          sessionId: string;
          utteranceId: string;
          text: string;
          final: boolean;
          alternatives?: { text: string; confidence?: number }[];
        }) => void;
        onError: (code: string, message: string) => void;
        onEnd: () => void;
      };
      let activeOpts: Opts | null = null;
      const ttsLog: string[] = [];
      let startCount = 0;

      (window as unknown as Record<string, unknown>).__VERBL_TEST_SPEECH_PROVIDER__ = {
        isSupported: () => true,
        async start(opts: Opts) {
          startCount += 1;
          activeOpts = opts;
          opts.onStart();
        },
        stop() {},
        dispose() {
          activeOpts = null;
        },
      };
      (window as unknown as Record<string, unknown>).__VERBL_TEST_FEEDBACK_PROVIDER__ = {
        isSupported: () => true,
        speak(text: string, opts: { onStart?: () => void; onEnd?: () => void }) {
          ttsLog.push(text);
          opts.onStart?.();
          setTimeout(() => opts.onEnd?.(), 15);
        },
        cancel() {},
      };
      (window as unknown as Record<string, unknown>).__VERBL_M725_EMIT__ = (
        id: string,
        text: string,
      ) => {
        activeOpts?.onEvent({ sessionId: activeOpts.sessionId, utteranceId: id, text, final: true });
      };
      (window as unknown as Record<string, unknown>).__VERBL_M725_META__ = () => ({
        locale: activeOpts?.locale ?? null,
        hintsCount: activeOpts?.phraseHints?.length ?? 0,
        startCount,
        ttsLog: [...ttsLog],
      });
    });

    await page.goto("/");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    const langGroup = page.getByRole("group", { name: "Speech recognition language" });
    await langGroup.getByRole("button", { name: "English", exact: true }).click();
    await page.getByRole("button", { name: "Start listening" }).click();

    await page.waitForFunction(
      () =>
        (window as unknown as { __VERBL_M725_META__: () => { locale: string | null } }).__VERBL_M725_META__()
          .locale === "en-IN",
    );

    const emitVoice = async (id: string, text: string) => {
      await expect(
        page.getByRole("status").filter({ hasText: /^(Listening|Hearing you…)$/ }),
      ).toBeVisible();
      await page.evaluate(
        ([uid, txt]) => {
          (
            window as unknown as { __VERBL_M725_EMIT__: (u: string, t: string) => void }
          ).__VERBL_M725_EMIT__(uid, txt);
        },
        [id, text] as const,
      );
    };

    // 1. Exact failed human transcript: Kaju Katli resolves directly (₹1,000), "muti" asks clarification
    await emitVoice("m725-e-1", "Add one kilogram of kaju kathli and 1 kilo muti");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,000.00");
    await expect(page.getByText(/Needs confirmation/)).toBeVisible();
    await expect(page.getByText(/muti/i).first()).toBeVisible();

    // Mic automatically resumes listening after clarification TTS without clicking microphone again
    await emitVoice("m725-e-2", "Confirm");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,400.00");
    await expect(page.getByText(/Needs confirmation/)).toHaveCount(0);

    // 2. Scaling + removal + read-only query in English
    await emitVoice("m725-g", "Make the kaju kathli half");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹900.00");

    // Reset cleanly via Undo back to ₹0.00 for Fixture D (₹1,520.00)
    await page.getByRole("button", { name: "Stop listening" }).click();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,400.00");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,000.00");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    await page.getByRole("button", { name: "Start listening" }).click();
    await emitVoice(
      "m725-d",
      "Add one kilogram of kaju katlee, one kilogram of motichoor ladoo and one box of rasmalai",
    );
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,520.00");
    await expect(page.getByText(/Needs confirmation/)).toHaveCount(0);

    // Cleanup cart back to ₹0
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
  });

  test("M7.2.5 Part B: continuous Credit listening, customer dropdown sync, delayed/failed quote recovery & ledger assertion", async ({
    page,
    request,
  }) => {
    let delayNextCreditQuote = true;
    let failNextCreditQuote = false;
    let checkoutCalls = 0;

    await page.route("**/api/v1/stores/*/carts/*/quote", async (route) => {
      const body = route.request().postDataJSON() as { settlementKind?: string; customerId?: string | null };
      if (body?.settlementKind === "CREDIT" && body?.customerId && failNextCreditQuote) {
        failNextCreditQuote = false;
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "QUOTE_TEMP", message: "Temporary quote service error" } }),
        });
        return;
      }
      if (body?.settlementKind === "CREDIT" && body?.customerId && delayNextCreditQuote) {
        delayNextCreditQuote = false;
        await new Promise((r) => setTimeout(r, 350));
      }
      await route.continue();
    });

    await page.route("**/api/v1/stores/*/carts/*/checkout", async (route) => {
      checkoutCalls += 1;
      await route.continue();
    });

    await page.addInitScript(() => {
      type Opts = {
        sessionId: string;
        onStart: () => void;
        onEvent: (e: { sessionId: string; utteranceId: string; text: string; final: boolean }) => void;
        onEnd: () => void;
      };
      let activeOpts: Opts | null = null;
      (window as unknown as Record<string, unknown>).__VERBL_TEST_SPEECH_PROVIDER__ = {
        isSupported: () => true,
        async start(opts: Opts) {
          activeOpts = opts;
          opts.onStart();
        },
        stop() {},
        dispose() {
          activeOpts = null;
        },
      };
      (window as unknown as Record<string, unknown>).__VERBL_TEST_FEEDBACK_PROVIDER__ = {
        isSupported: () => true,
        speak(_text: string, opts: { onStart?: () => void; onEnd?: () => void }) {
          opts.onStart?.();
          setTimeout(() => opts.onEnd?.(), 15);
        },
        cancel() {},
      };
      (window as unknown as Record<string, unknown>).__VERBL_CRED_EMIT__ = (id: string, text: string) => {
        activeOpts?.onEvent({ sessionId: activeOpts.sessionId, utteranceId: id, text, final: true });
      };
    });

    // Record Ramesh's initial credit balance before test
    const ledgerBeforeRes = await request.get("/api/v1/stores/sweets/customers/sweets-ramesh/ledger");
    const ledgerBefore = (await ledgerBeforeRes.json()) as { outstandingMinor: number };

    await page.goto("/");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    const emitVoice = async (id: string, text: string) => {
      await expect(
        page.getByRole("status").filter({ hasText: /^(Listening|Hearing you…)$/ }),
      ).toBeVisible();
      await page.evaluate(
        ([uid, txt]) => {
          (
            window as unknown as { __VERBL_CRED_EMIT__: (u: string, t: string) => void }
          ).__VERBL_CRED_EMIT__(uid, txt);
        },
        [id, text] as const,
      );
    };

    await page.getByRole("button", { name: "Start listening" }).click();
    await emitVoice("m725-c-add", "1 kg Motichoor Laddu");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹400.00");

    await emitVoice("m725-c-open", "bill banao");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // A. Switch to Credit without customer -> dropdown & status BOTH indicate no customer selected (NEVER stale Ramesh!)
    await emitVoice("m725-c-credit", "Credit");
    await expect(dialog.getByRole("button", { name: "Credit", pressed: true })).toBeVisible();
    await expect(dialog.locator("#checkout-customer")).toHaveValue("");
    await expect(dialog.getByText("Customer: No customer selected")).toBeVisible();
    await expect(dialog.getByText("Credit selected. Please tell me the customer's name.")).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Confirm sale/ })).toBeDisabled();
    // Main controller MUST NOT stall in Reconnecting… and Stop listening remains available!
    await expect(page.getByRole("status").filter({ hasText: "Listening" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Stop checkout listening" })).toBeEnabled();

    // B. Confirm sale without customer -> blocked and listening resumes
    await emitVoice("m725-c-blk", "Confirm sale");
    await expect(dialog.getByText(/Credit requires selecting a customer account/)).toBeVisible();
    expect(checkoutCalls).toBe(0);
    await expect(page.getByRole("status").filter({ hasText: "Listening" })).toBeVisible();

    // C+G. Customer name Ramesh with delayed quote -> Stop listening remains enabled while loading, Confirm stays disabled until quote returns
    await emitVoice("m725-c-ramesh", "Customer name Ramesh");
    await expect(dialog.locator("#checkout-customer")).toHaveValue("sweets-ramesh");
    await expect(dialog.getByText("Customer: Ramesh", { exact: true })).toBeVisible();
    await expect(dialog.getByText(/Ramesh selected\. Your bill of ₹400\.00 will be recorded as outstanding credit\./)).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Confirm sale · ₹400\.00/ })).toBeEnabled();

    // Inject transient quote failure via switch to Cash & back to Credit -> recovers via "Refresh quote"
    failNextCreditQuote = true;
    await emitVoice("m725-c-cash", "Cash payment");
    await expect(dialog.getByRole("button", { name: "Cash", pressed: true })).toBeVisible();
    await emitVoice("m725-c-cred-fail", "Credit");
    await expect(dialog.getByText(/Temporary quote service error/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Confirm sale/ })).toBeDisabled();
    await emitVoice("m725-c-refresh", "Refresh quote");
    await expect(dialog.getByText(/Quote refreshed\. Total is ₹400\.00\./)).toBeVisible();

    // D. Finalize valid credit sale -> exactly 1 committed invoice & real ledger balance increase
    await emitVoice("m725-c-final", "Confirm sale");
    await expect(page.getByRole("button", { name: "Print receipt" })).toBeVisible();
    await expect(page.getByText(/Customer credit · Ledger recorded/)).toBeVisible();
    expect(checkoutCalls).toBe(1);

    const ledgerAfterRes = await request.get("/api/v1/stores/sweets/customers/sweets-ramesh/ledger");
    const ledgerAfter = (await ledgerAfterRes.json()) as {
      outstandingMinor: number;
      entries: { kind: string; amount_minor: number }[];
    };
    expect(ledgerAfter.outstandingMinor - ledgerBefore.outstandingMinor).toBe(40000);

    // Start new bill back to ₹0.00
    await emitVoice("m725-c-new", "Start a new bill");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    // J. Manual checkout with microphone OFF must keep microphone OFF
    const stopBtn = page.getByRole("button", { name: "Stop listening" });
    if (await stopBtn.isVisible()) {
      await stopBtn.click();
    }
    await page.getByLabel("Type a command").fill("1 Samosa");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹15.00");
    await page.getByRole("button", { name: "Review bill" }).click();
    await expect(dialog.getByRole("button", { name: "Start voice checkout" })).toBeVisible();
    await dialog.getByRole("button", { name: "Back to cart" }).last().click();
    await page.getByRole("button", { name: "Undo" }).click();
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

  test("M7.2.7: customer creation confirmation, incomplete command recovery & continuous listening across new bill", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      type Opts = {
        sessionId: string;
        locale: string;
        onStart?: () => void;
        onEnd?: () => void;
        onEvent: (ev: { sessionId: string; utteranceId: string; text: string; final: boolean }) => void;
      };
      let activeOpts: Opts | null = null;
      (window as unknown as Record<string, unknown>).__VERBL_TEST_SPEECH_PROVIDER__ = {
        isSupported: () => true,
        async start(opts: Opts) {
          activeOpts = opts;
          opts.onStart?.();
        },
        stop() {
          const prev = activeOpts;
          activeOpts = null;
          prev?.onEnd?.();
        },
        dispose() {
          activeOpts = null;
        },
      };
      (window as unknown as Record<string, unknown>).__VERBL_TEST_FEEDBACK_PROVIDER__ = {
        isSupported: () => true,
        speak(_text: string, opts: { onStart?: () => void; onEnd?: () => void }) {
          opts.onStart?.();
          setTimeout(() => opts.onEnd?.(), 10);
        },
        cancel() {
          // simulated cancel
        },
      };
      (window as unknown as Record<string, unknown>).__VERBL_M727_EMIT__ = (id: string, text: string) => {
        activeOpts?.onEvent({ sessionId: activeOpts.sessionId, utteranceId: id, text, final: true });
      };
    });

    await page.goto("/");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    let createCustomerCalls = 0;
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().includes("/customers")) createCustomerCalls += 1;
    });

    const emitVoice = async (id: string, text: string) => {
      await expect(
        page.getByRole("status").filter({ hasText: /^(Listening|Hearing you…)$/ }),
      ).toBeVisible();
      await page.evaluate(
        ([uid, txt]) => {
          (
            window as unknown as { __VERBL_M727_EMIT__: (u: string, t: string) => void }
          ).__VERBL_M727_EMIT__(uid, txt);
        },
        [id, text] as const,
      );
    };

    const langGroup = page.getByRole("group", { name: "Speech recognition language" });
    await langGroup.getByRole("button", { name: "English", exact: true }).click();
    await page.getByRole("button", { name: "Start listening" }).click();

    // Scenario D: Incomplete "Add one kilogram of" -> prompts in English -> "Motichoor Laddu." -> ₹400.00
    await emitVoice("m727-inc-1", "Add one kilogram of");
    await expect(page.getByText("1 kilogram of which product?")).toBeVisible();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    await emitVoice("m727-inc-2", "Motichoor Laddu.");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹400.00");

    // Scenarios A + B + C: Open checkout -> Credit -> unknown customer Robin -> conflict & negative safeguards -> create & confirm
    await emitVoice("m727-open", "Prepare checkout");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    await emitVoice("m727-credit", "Credit");
    const uniqueCustomer = `Robin${Date.now().toString().slice(-4)}`;
    await emitVoice("m727-find-cust", `Customer name ${uniqueCustomer}`);
    await expect(dialog.getByText(new RegExp(`Would you like to create a new customer`, "i"))).toBeVisible();

    // Conflicting name must NOT create a customer
    await emitVoice("m727-conflict", "Create Amit");
    await expect(dialog.getByText(new RegExp(`${uniqueCustomer} is pending confirmation`, "i"))).toBeVisible();
    expect(createCustomerCalls).toBe(0);

    // Negative safeguard must cancel cleanly without creating a customer
    await emitVoice("m727-neg", `Do not create ${uniqueCustomer}`);
    await expect(dialog.getByText(new RegExp(`Cancelled creating customer`, "i"))).toBeVisible();
    expect(createCustomerCalls).toBe(0);

    // Re-ask & confirm naturally with "Create a new customer."
    await emitVoice("m727-find-again", `Customer name ${uniqueCustomer}`);
    await emitVoice("m727-create-ok", "Create a new customer.");
    await expect(dialog.getByText(`Created and selected ${uniqueCustomer}.`, { exact: false })).toBeVisible();
    expect(createCustomerCalls).toBe(1);

    await emitVoice("m727-confirm-sale", "Confirm sale");
    await expect(page.getByRole("button", { name: "Print receipt" })).toBeVisible();
    // Stale checkout review feedback must NOT linger after invoice commit
    await expect(page.getByText(/Your bill is ready for review/)).toHaveCount(0);
    await expect(page.getByText(/Sale completed\. Invoice/).first()).toBeVisible();

    // Scenario E + H + I: Voice "Start a new bill" keeps listening active with pure English feedback
    await emitVoice("m727-new-bill", "Start a new bill");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
    await expect(page.getByText("New bill started. Ready for your next order.")).toBeVisible();
    await expect(page.getByText(/नया बिल/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Stop listening" })).toBeVisible();

    // Immediately speak next customer order WITHOUT manual microphone click
    await emitVoice("m727-next-order", "Add two samosas");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹30.00");

    // Manual Stop listening stays OFF across manual Start/Discard new bill
    await page.getByRole("button", { name: "Stop listening" }).click();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
    await page.getByLabel("Type a command").fill("Start a new bill");
    await page.getByRole("button", { name: "Send text command" }).click();
    await expect(page.getByRole("button", { name: "Start listening" })).toBeVisible();
  });

  test("M7.2.8: Hindi voice checkout, cash/UPI/credit safeguards, back-to-cart, print receipt & continuous new bill", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      type Opts = {
        sessionId: string;
        locale: string;
        onStart: () => void;
        onEvent: (e: { sessionId: string; utteranceId: string; text: string; final: boolean }) => void;
        onEnd: () => void;
      };
      let activeOpts: Opts | null = null;
      (window as unknown as { __verblPrintCalls: number }).__verblPrintCalls = 0;
      window.print = () => {
        (window as unknown as { __verblPrintCalls: number }).__verblPrintCalls += 1;
      };
      (window as unknown as Record<string, unknown>).__VERBL_TEST_SPEECH_PROVIDER__ = {
        isSupported: () => true,
        async start(opts: Opts) {
          activeOpts = opts;
          opts.onStart();
        },
        stop() {},
        dispose() {
          activeOpts = null;
        },
      };
      (window as unknown as Record<string, unknown>).__VERBL_TEST_FEEDBACK_PROVIDER__ = {
        isSupported: () => true,
        speak(_text: string, opts: { onStart?: () => void; onEnd?: () => void }) {
          opts.onStart?.();
          setTimeout(() => opts.onEnd?.(), 15);
        },
        cancel() {},
      };
      (window as unknown as Record<string, unknown>).__VERBL_M728_EMIT__ = (id: string, text: string) => {
        activeOpts?.onEvent({ sessionId: activeOpts.sessionId, utteranceId: id, text, final: true });
      };
    });

    await page.goto("/");
    const langGroup = page.getByRole("group", { name: "Speech recognition language" });
    await langGroup.getByRole("button", { name: "हिन्दी" }).click();
    await page.getByRole("button", { name: "Start listening" }).click();

    const emitVoice = async (id: string, text: string) => {
      await expect(
        page.getByRole("status").filter({ hasText: /^(Listening|Hearing you…)$/ }),
      ).toBeVisible();
      await page.evaluate(
        ([uid, txt]) => {
          (
            window as unknown as { __VERBL_M728_EMIT__: (u: string, t: string) => void }
          ).__VERBL_M728_EMIT__(uid, txt);
        },
        [id, text] as const,
      );
    };

    // 1. Build Hindi Sweet Shop order: 500 g Milk Cake + 4 Samosa = ₹335.00 (preserves S01 stock for M6)
    await emitVoice("m728-1", "आधा किलो मिल्क केक डाल दो।");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹275.00");
    await emitVoice("m728-2", "चार समोसे डाल दो।");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹335.00");

    // 2. Open checkout -> Hindi next-step guidance
    await emitVoice("m728-3", "बिल बना दो।");
    const dialog = page.getByRole("dialog", { name: "Review bill & confirm sale" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/पैसे मिलने पर 'कैश मिल गया' बोलें/).first()).toBeVisible();

    // 3. Select Cash & acknowledge via "कैश मिल गया" -> visually checks checkbox without committing
    await emitVoice("m728-4", "कैश में कर दो।");
    await emitVoice("m728-5", "कैश मिल गया।");
    await expect(dialog.getByRole("checkbox")).toBeChecked();
    await expect(dialog.getByText("Payment: Acknowledged")).toBeVisible();

    // 4. Negative command revokes checkbox & blocks UPI mismatch
    await emitVoice("m728-6", "कैश नहीं मिला।");
    await expect(dialog.getByRole("checkbox")).not.toBeChecked();
    await emitVoice("m728-7", "यूपीआई हो गया।");
    await expect(dialog.getByText(/अभी कैश चुना हुआ है, यूपीआई नहीं/)).toBeVisible();
    await expect(dialog.getByRole("checkbox")).not.toBeChecked();

    // 5. Read-only total query & Back to cart preserves items and keeps listening active
    await emitVoice("m728-8", "टोटल कितना है?");
    await expect(dialog.getByText("कुल बिल ₹335.00 है।")).toBeVisible();
    await emitVoice("m728-9", "वापस कार्ट पर चलो।");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹335.00");
    await expect(page.getByRole("button", { name: "Stop listening" })).toBeVisible();

    // 6. Reopen checkout, combined Credit + Ramesh lookup, explicit Hindi confirmation
    await emitVoice("m728-10", "बिल बना दो।");
    await expect(dialog).toBeVisible();
    await emitVoice("m728-11", "रमेश के खाते में डाल दो।");
    await expect(dialog.getByRole("button", { name: "Credit", pressed: true })).toBeVisible();
    await expect(dialog.getByLabel(/Customer/)).toContainText("Ramesh");
    await expect(dialog.getByRole("button", { name: "Stop checkout listening" })).toBeVisible();

    await emitVoice("m728-12", "बिल कन्फर्म कर दो।");
    await expect(page.getByRole("button", { name: "Print receipt" })).toBeVisible();

    // 7. Post-checkout voice: print receipt + start new bill preserves active listening
    await emitVoice("m728-13", "रसीद निकाल दो।");
    await expect.poll(() => page.evaluate(() => (window as unknown as { __verblPrintCalls: number }).__verblPrintCalls)).toBe(1);

    await emitVoice("m728-14", "अगला बिल शुरू करो।");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
    await expect(page.getByRole("button", { name: "Stop listening" })).toBeVisible();
    await emitVoice("m728-15", "दो समोसे डाल दो।");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹30.00");

    // Leave shared Playwright sweets cart clean (₹0.00) for downstream mobile project tests
    await page.getByRole("button", { name: "Stop listening" }).click();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
  });

  test("M7.2.10: English General Store ₹188 order, 'good date' variant resolution, 'Give me Bill', checkout & continuous listening", async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name.startsWith("mobile");

    await page.addInitScript(() => {
      type Opts = {
        sessionId: string;
        locale: string;
        onStart: () => void;
        onEvent: (e: { sessionId: string; utteranceId: string; text: string; final: boolean }) => void;
        onEnd: () => void;
      };
      let activeOpts: Opts | null = null;
      (window as unknown as Record<string, unknown>).__VERBL_TEST_SPEECH_PROVIDER__ = {
        isSupported: () => true,
        async start(opts: Opts) {
          activeOpts = opts;
          opts.onStart();
        },
        stop() {},
        dispose() {
          activeOpts = null;
        },
      };
      (window as unknown as Record<string, unknown>).__VERBL_TEST_FEEDBACK_PROVIDER__ = {
        isSupported: () => true,
        speak(_text: string, opts: { onStart?: () => void; onEnd?: () => void }) {
          opts.onStart?.();
          setTimeout(() => opts.onEnd?.(), 15);
        },
        cancel() {},
      };
      (window as unknown as Record<string, unknown>).__VERBL_M7210_EMIT__ = (id: string, text: string) => {
        activeOpts?.onEvent({ sessionId: activeOpts.sessionId, utteranceId: id, text, final: true });
      };
    });

    await page.goto("/");
    if (isMobile) await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByLabel("Business profile").selectOption("grocery");
    await expect(page.getByText("General store · INR")).toBeVisible();

    const langGroup = page.getByRole("group", { name: "Speech recognition language" });
    await langGroup.getByRole("button", { name: "English", exact: true }).click();
    await page.getByRole("button", { name: "Start listening" }).click();

    const emitVoice = async (id: string, text: string) => {
      await expect(
        page.getByRole("status").filter({ hasText: /^(Listening|Hearing you…)$/ }),
      ).toBeVisible();
      await page.evaluate(
        ([uid, txt]) => {
          (
            window as unknown as { __VERBL_M7210_EMIT__: (u: string, t: string) => void }
          ).__VERBL_M7210_EMIT__(uid, txt);
        },
        [id, text] as const,
      );
    };

    // 1. Reproduce General Store ₹188 cart including exact phonetic distortion "Two good date and rupees"
    await emitVoice("m7210-1", "1 litre milk");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹60.00");
    await emitVoice("m7210-2", "2 kg wheat flour");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹140.00");
    await emitVoice("m7210-3", "Two maggie 14 rupee");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹168.00");

    await emitVoice("m7210-4", "Two good date and rupees");
    await expect(page.getByText(/Which Good Day variant\? ₹10, ₹20 or ₹50\?/)).toBeVisible();
    await emitVoice("m7210-5", "The ten-rupee one");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹188.00");

    // 2. Exact screenshot failure "Give me Bill" opens Checkout Review cleanly without committing
    await emitVoice("m7210-6", "Give me Bill");
    const dialog = page.getByRole("dialog", { name: "Review bill & confirm sale" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("₹188.00").first()).toBeVisible();

    // 3. Natural English checkout + negative revocation + finalization + continuous listening
    await emitVoice("m7210-7", "Cash please");
    await emitVoice("m7210-8", "I've received the cash");
    await expect(dialog.getByRole("checkbox")).toBeChecked();

    await emitVoice("m7210-9", "Cash hasn't been received.");
    await expect(dialog.getByRole("checkbox")).not.toBeChecked();

    await emitVoice("m7210-10", "The cash has been received");
    await expect(dialog.getByRole("checkbox")).toBeChecked();
    await emitVoice("m7210-11", "Finalize the invoice");
    await expect(page.getByRole("button", { name: "Print receipt" })).toBeVisible();

    await emitVoice("m7210-12", "Start another bill");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
    await expect(page.getByRole("button", { name: "Stop listening" })).toBeVisible();

    // Switch cleanly back to sweets with mic off for downstream tests
    await page.getByRole("button", { name: "Stop listening" }).click();
    if (isMobile) await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByLabel("Business profile").selectOption("sweets");
  });

  test("M7.2.10 Sweet Shop 14-step asynchronous English continuous voice lifecycle with Voice feedback", async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name.startsWith("mobile");

    await page.addInitScript(() => {
      type Opts = {
        sessionId: string;
        locale: string;
        onStart: () => void;
        onSpeechStart?: () => void;
        onSpeechEnd?: () => void;
        onEvent: (e: { sessionId: string; utteranceId: string; text: string; final: boolean }) => void;
        onEnd: () => void;
      };
      let activeOpts: Opts | null = null;
      (window as unknown as { __verblM7210PrintCount: number }).__verblM7210PrintCount = 0;
      window.print = () => {
        (window as unknown as { __verblM7210PrintCount: number }).__verblM7210PrintCount += 1;
      };
      (window as unknown as Record<string, unknown>).__VERBL_TEST_SPEECH_PROVIDER__ = {
        isSupported: () => true,
        async start(opts: Opts) {
          activeOpts = opts;
          opts.onStart();
        },
        stop() {},
        dispose() {
          activeOpts = null;
        },
      };
      (window as unknown as Record<string, unknown>).__VERBL_TEST_FEEDBACK_PROVIDER__ = {
        isSupported: () => true,
        speak(_text: string, opts: { onStart?: () => void; onEnd?: () => void }) {
          opts.onStart?.();
          setTimeout(() => opts.onEnd?.(), 15);
        },
        cancel() {},
      };
      (window as unknown as Record<string, unknown>).__VERBL_M7210_ASYNC__ = {
        emit(id: string, text: string, isFinal: boolean) {
          if (!activeOpts) return;
          activeOpts.onSpeechStart?.();
          activeOpts.onEvent({
            sessionId: activeOpts.sessionId,
            utteranceId: id,
            text,
            final: isFinal,
          });
          if (isFinal) activeOpts.onSpeechEnd?.();
        },
        endWithUnfinalized() {
          if (!activeOpts) return;
          activeOpts.onEnd();
        },
      };
    });

    await page.goto("/");
    if (isMobile) await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByLabel("Business profile").selectOption("sweets");

    const langGroup = page.getByRole("group", { name: "Speech recognition language" });
    await langGroup.getByRole("button", { name: "English", exact: true }).click();
    const fbGroup = page.getByRole("group", { name: "Spoken feedback mode" });
    await fbGroup.getByRole("button", { name: "Voice", exact: true }).click();

    await page.getByRole("button", { name: "Start listening" }).click();

    const waitListening = async () => {
      await expect(
        page.getByRole("status").filter({ hasText: /^Listening$/ }),
      ).toBeVisible();
    };
    const speakTurn = async (id: string, text: string, interimText?: string) => {
      await waitListening();
      if (interimText) {
        await page.evaluate(
          ([uid, itext]) => {
            (
              window as unknown as {
                __VERBL_M7210_ASYNC__: { emit: (u: string, t: string, f: boolean) => void };
              }
            ).__VERBL_M7210_ASYNC__.emit(`${uid}-int`, itext, false);
          },
          [id, interimText] as const,
        );
      }
      await page.evaluate(
        ([uid, ftext]) => {
          (
            window as unknown as {
              __VERBL_M7210_ASYNC__: { emit: (u: string, t: string, f: boolean) => void };
            }
          ).__VERBL_M7210_ASYNC__.emit(uid, ftext, true);
        },
        [id, text] as const,
      );
    };

    // Step 1: Lassi -> ₹100.00
    await speakTurn("m7210-l-1", "Add 1 L of lassi", "Add 1");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹100.00");

    // Step 2: Fragment pause "Add one kilo" + "Kaju Katli" -> ₹1,100.00
    await speakTurn("m7210-l-2a", "Add one kilo");
    await expect(page.getByText(/Waiting for continuation… Add one kilo/)).toBeVisible();
    await page.evaluate(() => {
      (
        window as unknown as {
          __VERBL_M7210_ASYNC__: { emit: (u: string, t: string, f: boolean) => void };
        }
      ).__VERBL_M7210_ASYNC__.emit("m7210-l-2b", "Kaju Katli", true);
    });
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,100.00");

    // Step 3: Interim followed by browser onend -> staged safely (NOT auto-executed); operator confirms -> ₹1,500.00
    await waitListening();
    await page.evaluate(() => {
      const api = (
        window as unknown as {
          __VERBL_M7210_ASYNC__: {
            emit: (u: string, t: string, f: boolean) => void;
            endWithUnfinalized: () => void;
          };
        }
      ).__VERBL_M7210_ASYNC__;
      api.emit("m7210-l-3-int", "Add one kilogram of Motichoor Laddu", false);
      api.endWithUnfinalized();
    });
    await expect(page.getByRole("region", { name: "Unfinalized speech recovery" })).toBeVisible();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,100.00");
    await page.getByRole("button", { name: "Confirm & run" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,500.00");

    // Step 4-8: Samosas -> Halve Kaju Katli -> Remove 2 Samosas -> Query total -> Give me the bill
    await speakTurn("m7210-l-4", "Add three Samosas");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,545.00");

    await speakTurn("m7210-l-5", "Make Kaju Katli half");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,045.00");

    await speakTurn("m7210-l-6", "Remove two Samosas");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹1,015.00");

    await speakTurn("m7210-l-7", "What is the total?");
    await expect(page.getByText(/Total is ₹1,015\.00/)).toBeVisible();

    await speakTurn("m7210-l-8", "Give me the bill");
    const dialog = page.getByRole("dialog", { name: "Review bill & confirm sale" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("₹1,015.00").first()).toBeVisible();

    // Step 9-14: Cash payment -> Cash received -> Confirm sale -> Print receipt -> Start a new bill -> Add two samosas
    await speakTurn("m7210-l-9", "Cash payment");
    await speakTurn("m7210-l-10", "Cash received");
    await expect(dialog.getByRole("checkbox")).toBeChecked();

    await speakTurn("m7210-l-11", "Confirm sale");
    await expect(page.getByText(/Sale committed · VBL-/)).toBeVisible();

    await speakTurn("m7210-l-12", "Print receipt");
    await expect(page.getByText(/Print dialog opened for VBL-/)).toBeVisible();
    expect(
      await page.evaluate(() => (window as unknown as { __verblM7210PrintCount: number }).__verblM7210PrintCount),
    ).toBe(1);

    await speakTurn("m7210-l-13", "Start a new bill");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    await speakTurn("m7210-l-14", "Add two samosas");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹30.00");

    // Inspect Speech diagnostics (dev)
    await page.getByRole("button", { name: "Speech diagnostics (dev)" }).click();
    await expect(page.getByText(/Locale: en-IN \(en\)/)).toBeVisible();
    await expect(page.getByText(/Last finalized: Add two samosas/)).toBeVisible();

    // Clean up draft cart and replenish S01 test stock so downstream Playwright suites stay isolated
    await speakTurn("m7210-l-cleanup", "Undo");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
    await waitListening();
    await page.getByRole("button", { name: "Stop listening" }).click();

    const restockRes = await page.request.post("/api/v1/stores/sweets/variants/sweets-S01/stock-adjustments", {
      data: {
        requestKey: `m7210-restock-${isMobile ? "mob" : "dsk"}-${Date.now()}`,
        deltaQty: 500,
        reason: "Replenish M7.2.10 E2E Kaju Katli stock",
        confirmed: true,
      },
    });
    expect(restockRes.ok()).toBe(true);
  });

  test("M7.2.11 F8 keyboard microphone toggle across billing contexts, TTS interruption, guards, and unmount cleanup", async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name.startsWith("mobile");
    // Hold the first cart GET until explicitly released so F8 is guaranteed to fire
    // before readiness flips, regardless of machine speed or test ordering; preserves the readiness-guard assertion.
    const firstCartResolvers: Array<() => void> = [];
    let firstCartHeld = true;
    const firstCartGate = new Promise<void>((resolve) => { firstCartResolvers.push(resolve); });

    await page.route("**/api/v1/stores/*/carts", async (route) => {
      if (firstCartHeld && route.request().method() === "GET") {
        firstCartHeld = false;
        await firstCartGate;
      }
      await route.continue();
    });

    await page.addInitScript(() => {
      type Opts = {
        sessionId: string;
        onStart: () => void;
        onEnd: () => void;
        onEvent: (e: { sessionId: string; utteranceId: string; text: string; final: boolean }) => void;
      };
      let activeOpts: Opts | null = null;
      let startCalls = 0;
      (window as unknown as { __verblF8Starts: () => number }).__verblF8Starts = () => startCalls;
      (window as unknown as Record<string, unknown>).__VERBL_TEST_SPEECH_PROVIDER__ = {
        isSupported: () => true,
        async start(opts: Opts) {
          startCalls += 1;
          activeOpts = opts;
          opts.onStart();
        },
        stop() {},
        dispose() {
          activeOpts = null;
        },
      };
      (window as unknown as Record<string, unknown>).__VERBL_TEST_FEEDBACK_PROVIDER__ = {
        isSupported: () => true,
        speak(_text: string, opts: { onStart?: () => void; onEnd?: () => void }) {
          opts.onStart?.();
          setTimeout(() => opts.onEnd?.(), 400);
        },
        cancel() {},
      };
      (window as unknown as { __verblF8Emit: (id: string, text: string) => void }).__verblF8Emit = (
        id: string,
        text: string,
      ) => {
        activeOpts?.onEvent({
          sessionId: activeOpts.sessionId,
          utteranceId: id,
          text,
          final: true,
        });
      };
    });

    await page.goto("/");

    // 1. Does NOT auto-activate on load; F8 cannot bypass initial cart readiness guard
    await expect(page.getByRole("button", { name: "Start listening" })).toBeVisible();
    const notReadyMessage = page.getByText("Cart is still loading — wait for it to finish before starting voice billing.");
    // Retry the keypress until the app has attached its handler; the held cart keeps readiness false.
    await expect(async () => {
      await page.keyboard.press("F8");
      await expect(notReadyMessage).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 8000 });
    await expect(page.getByRole("button", { name: "Start listening" })).toBeVisible();

    // Release the held cart response, then wait for cart to finish loading.
    for (const release of firstCartResolvers) release();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    // Verify shortcut hint visibility: visible on desktop, hidden on mobile viewport
    if (isMobile) {
      await expect(page.getByText(/Press F8 to start listening/)).toBeHidden();
    } else {
      await expect(page.getByText(/Press F8 to start listening/)).toBeVisible();
    }

    // 2. F8 starts listening, held repeat/Ctrl+F8 ignored, second F8 stops listening, mouse & keyboard stay synchronized
    await page.keyboard.press("F8");
    await expect(page.getByRole("status").filter({ hasText: /^Listening$/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop listening" })).toBeVisible();
    if (!isMobile) {
      await expect(page.getByText(/Press F8 to stop listening/)).toBeVisible();
    }

    // Simulate held key repeat & Ctrl+F8 -> must remain Listening
    await page.evaluate(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "F8", repeat: true, cancelable: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "F8", ctrlKey: true, cancelable: true }));
    });
    await expect(page.getByRole("button", { name: "Stop listening" })).toBeVisible();

    // Mouse stop + F8 start synchronization
    await page.getByRole("button", { name: "Stop listening" }).click();
    await expect(page.getByRole("button", { name: "Start listening" })).toBeVisible();
    await page.keyboard.press("F8");
    await expect(page.getByRole("button", { name: "Stop listening" })).toBeVisible();

    // 3. Switch to Voice feedback, speak while TTS is playing -> F8 stops TTS and prevents restart
    const fbGroup = page.getByRole("group", { name: "Spoken feedback mode" });
    await fbGroup.getByRole("button", { name: "Voice", exact: true }).click();
    const langGroup = page.getByRole("group", { name: "Speech recognition language" });
    await langGroup.getByRole("button", { name: "English", exact: true }).click();

    await expect(page.getByRole("status").filter({ hasText: /^Listening$/ })).toBeVisible();
    await page.evaluate(() => {
      (window as unknown as { __verblF8Emit: (u: string, t: string) => void }).__verblF8Emit(
        "f8-samosa",
        "Add two samosas",
      );
    });
    await expect(page.getByRole("status").filter({ hasText: /^Speaking$/ })).toBeVisible();
    const startsBeforeTtsStop = await page.evaluate(() =>
      (window as unknown as { __verblF8Starts: () => number }).__verblF8Starts(),
    );
    await page.keyboard.press("F8");
    await expect(page.getByRole("status").filter({ hasText: /^Microphone off$/ })).toBeVisible();
    await page.waitForTimeout(450);
    await expect(page.getByRole("status").filter({ hasText: /^Microphone off$/ })).toBeVisible();
    expect(
      await page.evaluate(() => (window as unknown as { __verblF8Starts: () => number }).__verblF8Starts()),
    ).toBe(startsBeforeTtsStop);

    // 4. Open Checkout (CHECKOUT_REVIEW / CHECKOUT_CONFIRMATION): F8 toggles voice inside dialog
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹30.00");
    await page.getByRole("button", { name: "Review bill" }).click();
    const dialog = page.getByRole("dialog", { name: "Review bill & confirm sale" });
    await expect(dialog).toBeVisible();
    if (!isMobile) {
      await expect(dialog.getByText(/Press F8 to start listening/)).toBeVisible();
    }
    await page.keyboard.press("F8");
    await expect(dialog.getByRole("button", { name: "Stop checkout listening" })).toBeVisible();
    await dialog.getByLabel(/I confirm cash payment of/).check();
    await dialog.getByRole("button", { name: /Confirm sale/ }).click();

    // 5. SALE_COMPLETED (InvoiceDialog): inherits active listening, F8 stops -> starts post-checkout voice & continues into new bill
    await expect(page.getByText(/Sale committed · VBL-/)).toBeVisible();
    const invDialog = page.getByRole("dialog");
    if (!isMobile) {
      await expect(invDialog.getByText(/Press F8 to stop listening/)).toBeVisible();
    }
    await expect(invDialog.getByRole("button", { name: "Stop listening" })).toBeVisible();
    await page.keyboard.press("F8");
    await expect(invDialog.getByRole("button", { name: "Resume voice" })).toBeVisible();
    if (!isMobile) {
      await expect(invDialog.getByText(/Press F8 to start listening/)).toBeVisible();
    }
    await page.keyboard.press("F8");
    await expect(invDialog.getByRole("button", { name: "Stop listening" })).toBeVisible();

    // Start new bill -> F8 works on freshly created bill
    await invDialog.getByRole("button", { name: "Start new bill" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
    await page.keyboard.press("F8");
    await expect(page.getByRole("status").filter({ hasText: /^Listening$/ })).toBeVisible();
    await page.keyboard.press("F8");
    await expect(page.getByRole("status").filter({ hasText: /^Microphone off$/ })).toBeVisible();

    // 6. Navigate to /overview -> listener detached cleanly on unmount
    const startsBeforeNav = await page.evaluate(() =>
      (window as unknown as { __verblF8Starts: () => number }).__verblF8Starts(),
    );
    if (isMobile) await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Overview", exact: true }).click();
    await expect(page.getByText("Sales performance")).toBeVisible();
    await page.keyboard.press("F8");
    expect(
      await page.evaluate(() => (window as unknown as { __verblF8Starts: () => number }).__verblF8Starts()),
    ).toBe(startsBeforeNav);
  });

  test("M7.2.12 silent voice checkout suppresses TTS across checkout & post-checkout and restores normal feedback afterward", async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name.startsWith("mobile");

    await page.addInitScript(() => {
      type Opts = {
        sessionId: string;
        onStart: () => void;
        onEnd: () => void;
        onEvent: (e: { sessionId: string; utteranceId: string; text: string; final: boolean }) => void;
      };
      let activeOpts: Opts | null = null;
      let startCalls = 0;
      const spoken: string[] = [];
      let cancelCalls = 0;
      (window as unknown as { __verblM7212PrintCount: number }).__verblM7212PrintCount = 0;
      window.print = () => {
        (window as unknown as { __verblM7212PrintCount: number }).__verblM7212PrintCount += 1;
      };
      (window as unknown as Record<string, unknown>).__VERBL_TEST_SPEECH_PROVIDER__ = {
        isSupported: () => true,
        async start(opts: Opts) {
          startCalls += 1;
          activeOpts = opts;
          opts.onStart();
        },
        stop() {},
        dispose() {
          activeOpts = null;
        },
      };
      (window as unknown as Record<string, unknown>).__VERBL_TEST_FEEDBACK_PROVIDER__ = {
        isSupported: () => true,
        speak(text: string, opts: { onStart?: () => void; onEnd?: () => void }) {
          spoken.push(text);
          opts.onStart?.();
          setTimeout(() => opts.onEnd?.(), 250);
        },
        cancel() {
          cancelCalls += 1;
        },
      };
      (window as unknown as { __verblM7212: unknown }).__verblM7212 = {
        emit(id: string, text: string) {
          activeOpts?.onEvent({ sessionId: activeOpts.sessionId, utteranceId: id, text, final: true });
        },
        stats: () => ({ startCalls, spokenCount: spoken.length, spoken: [...spoken], cancelCalls }),
      };
    });

    await page.goto("/");
    if (isMobile) await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByLabel("Business profile").selectOption("sweets");

    const langGroup = page.getByRole("group", { name: "Speech recognition language" });
    await langGroup.getByRole("button", { name: "English", exact: true }).click();
    const fbGroup = page.getByRole("group", { name: "Spoken feedback mode" });
    await fbGroup.getByRole("button", { name: "Voice", exact: true }).click();
    await page.getByRole("button", { name: "Start listening" }).click();

    const waitListening = async () => {
      await expect(page.getByRole("status").filter({ hasText: /^Listening$/ })).toBeVisible();
    };
    const emitVoice = async (id: string, text: string) => {
      await waitListening();
      await page.evaluate(
        ([uid, txt]) => {
          (
            window as unknown as { __verblM7212: { emit: (u: string, t: string) => void } }
          ).__verblM7212.emit(uid, txt);
        },
        [id, text] as const,
      );
    };
    const getStats = () =>
      page.evaluate(() =>
        (
          window as unknown as {
            __verblM7212: {
              stats: () => { startCalls: number; spokenCount: number; spoken: string[]; cancelCalls: number };
            };
          }
        ).__verblM7212.stats(),
      );

    // 1. Voice mode speaks normally during CART_BILLING
    await emitVoice("s12-1", "Add two samosas");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹30.00");
    expect((await getStats()).spokenCount).toBe(1);

    // 2. Ongoing CART_BILLING TTS is cancelled immediately when opening checkout; muted indicator shown
    await emitVoice("s12-q", "What is the total?");
    await expect(page.getByRole("status").filter({ hasText: /^Speaking$/ })).toBeVisible();
    expect((await getStats()).spokenCount).toBe(2);
    const cancelsBeforeCheckout = (await getStats()).cancelCalls;

    await page.getByRole("button", { name: "Review bill" }).click();
    const dialog = page.getByRole("dialog", { name: "Review bill & confirm sale" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Listening only · Voice feedback muted")).toBeVisible();
    expect((await getStats()).cancelCalls).toBeGreaterThan(cancelsBeforeCheckout);
    await waitListening();

    // 3. Consecutive checkout commands + Back to cart -> all silent, zero duplicate restarts
    const startsInCheckout = (await getStats()).startCalls;
    await emitVoice("s12-chk-1", "Cash payment");
    await expect(dialog.getByText("Heard: Cash payment")).toBeVisible();
    await emitVoice("s12-chk-2", "Customer name Ramesh");
    await expect(dialog.getByText(/Customer:\s*Ramesh/)).toBeVisible();
    expect((await getStats()).spokenCount).toBe(2);
    expect((await getStats()).startCalls).toBe(startsInCheckout);

    // Return to cart via voice restores normal feedback automatically without replaying checkout speech
    await emitVoice("s12-back", "Back to cart");
    await expect(dialog).toHaveCount(0);
    await expect(fbGroup.getByRole("button", { name: "Voice", exact: true })).toHaveAttribute("aria-pressed", "true");
    await emitVoice("s12-cart-again", "What is the total?");
    await expect(page.getByText(/Total is ₹30\.00/)).toBeVisible();
    expect((await getStats()).spokenCount).toBe(3);

    // 4. Re-enter checkout via voice, confirm cash sale silently, toggle F8 inside checkout & post-checkout
    await emitVoice("s12-bill", "Give me the bill");
    await expect(dialog).toBeVisible();
    expect((await getStats()).spokenCount).toBe(3);

    await page.keyboard.press("F8");
    await expect(dialog.getByRole("button", { name: "Voice checkout" })).toBeVisible();
    await page.keyboard.press("F8");
    await expect(dialog.getByRole("button", { name: "Stop checkout listening" })).toBeVisible();

    await emitVoice("s12-ack", "Cash received");
    await expect(dialog.getByRole("checkbox")).toBeChecked();
    await emitVoice("s12-confirm", "Confirm sale");
    await expect(page.getByText(/Sale committed · VBL-/)).toBeVisible();
    expect((await getStats()).spokenCount).toBe(3);

    // 5. SALE_COMPLETED (InvoiceDialog): muted indicator visible, Print receipt + Start new bill run silently
    const invDialog = page.getByRole("dialog");
    await expect(invDialog.getByText("Listening only · Voice feedback muted")).toBeVisible();
    await emitVoice("s12-print", "Print receipt");
    await expect(page.getByText(/Print dialog opened for VBL-/)).toBeVisible();
    await emitVoice("s12-new", "Start a new bill");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
    expect((await getStats()).spokenCount).toBe(3);

    // 6. Back in fresh CART_BILLING: saved Voice preference works again automatically, then clean up
    await expect(fbGroup.getByRole("button", { name: "Voice", exact: true })).toHaveAttribute("aria-pressed", "true");
    await emitVoice("s12-restored", "Add two samosas");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹30.00");
    expect((await getStats()).spokenCount).toBe(4);
    await emitVoice("s12-undo", "Undo");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");
    await page.keyboard.press("F8");
    await expect(page.getByRole("status").filter({ hasText: /^Microphone off$/ })).toBeVisible();
  });

  test("M7.2.13 bare COUNT default qty 1, Defect B variant clarification, MASS clarification & inquiry safety", async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name.startsWith("mobile");

    await page.addInitScript(() => {
      type Opts = {
        sessionId: string;
        onStart: () => void;
        onEvent: (e: { sessionId: string; utteranceId: string; text: string; final: boolean }) => void;
        onEnd: () => void;
      };
      let activeOpts: Opts | null = null;
      (window as unknown as Record<string, unknown>).__VERBL_TEST_SPEECH_PROVIDER__ = {
        isSupported: () => true,
        async start(opts: Opts) {
          activeOpts = opts;
          opts.onStart();
        },
        stop() {},
        dispose() {
          activeOpts = null;
        },
      };
      (window as unknown as Record<string, unknown>).__VERBL_TEST_FEEDBACK_PROVIDER__ = {
        isSupported: () => true,
        speak(_text: string, opts: { onStart?: () => void; onEnd?: () => void }) {
          opts.onStart?.();
          setTimeout(() => opts.onEnd?.(), 15);
        },
        cancel() {},
      };
      (window as unknown as Record<string, unknown>).__VERBL_M7213_EMIT__ = (id: string, text: string) => {
        activeOpts?.onEvent({ sessionId: activeOpts.sessionId, utteranceId: id, text, final: true });
      };
    });

    await page.goto("/");
    if (isMobile) await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByLabel("Business profile").selectOption("grocery");
    await expect(page.getByText("General store · INR")).toBeVisible();
    if (isMobile) {
      await page.keyboard.press("Escape");
    }

    const langGroup = page.getByRole("group", { name: "Speech recognition language" });
    await langGroup.getByRole("button", { name: "English", exact: true }).click();
    await page.getByRole("button", { name: "Start listening" }).click();

    const emitVoice = async (id: string, text: string) => {
      await expect(
        page.getByRole("status").filter({ hasText: /^(Listening|Hearing you…)$/ }),
      ).toBeVisible();
      await page.evaluate(
        ([uid, txt]) => {
          (
            window as unknown as { __VERBL_M7213_EMIT__: (u: string, t: string) => void }
          ).__VERBL_M7213_EMIT__(uid, txt);
        },
        [id, text] as const,
      );
    };

    // 1. Defect A: bare "Soap bar" adds qty 1 immediately (₹35), repeat increments to qty 2 (₹70)
    await emitVoice("s13-1", "Soap bar");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹35.00");
    await emitVoice("s13-2", "Soap bar");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹70.00");

    // 2. Defect B: "And one good date and rupees" preserves qty 1 and asks variant prices cleanly
    await emitVoice("s13-3", "And one good date and rupees");
    await expect(page.getByText("Which Good Day variant? ₹10, ₹20 or ₹50?")).toBeVisible();
    await emitVoice("s13-4", "Ten rupees");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹80.00");

    // 3. Continuous MASS product still asks quantity and completes on unit reply
    await emitVoice("s13-5", "Sugar");
    await expect(page.getByText(/How much Sugar/i)).toBeVisible();
    await emitVoice("s13-6", "1 kg");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹125.00");

    // 4. Conversational availability question adds nothing and creates no pending clarification
    await emitVoice("s13-7", "Do you have Soap bar?");
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹125.00");

    // Clean up draft cleanly back to ₹0.00 and switch back to Sweets
    await emitVoice("s13-new", "Start a new bill");
    await page.getByRole("button", { name: "Discard & start new bill" }).click();
    await expect(page.getByTestId("cart-grand-total")).toHaveText("₹0.00");

    const stopBtn = page.getByRole("button", { name: "Stop listening" });
    if (await stopBtn.isVisible()) {
      await stopBtn.click();
    }
    if (isMobile) await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByLabel("Business profile").selectOption("sweets");
  });
});
