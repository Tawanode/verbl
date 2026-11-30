import { afterEach, describe, expect, it, vi } from "vitest";
import type { CatalogueEntry } from "@/application/repositories";
import { aliases, variants } from "@/infrastructure/db/catalogue-fixtures.mts";
import { selectBestTranscriptAlternative } from "@/intelligence/alternatives";
import { matchCatalogue } from "@/intelligence/catalogue-matcher";
import { parseCheckoutVoiceCommand } from "@/intelligence/checkout-commands";
import { parseTranscript } from "@/intelligence/parser";
import { VoiceSessionController } from "@/voice/session-controller";
import type { FeedbackProvider, FeedbackSpeakOptions, SpeechProvider, SpeechStartOptions } from "@/voice/types";
import { BrowserSpeechProvider, buildCatalogueRecognitionHints } from "@/voice/web-speech-provider";

class TestMockSpeechProvider implements SpeechProvider {
  startCount = 0;
  private opts: SpeechStartOptions | null = null;
  isSupported() {
    return true;
  }
  async start(opts: SpeechStartOptions) {
    this.startCount += 1;
    this.opts = opts;
    opts.onStart();
  }
  stop() {}
  dispose() {
    this.opts = null;
  }
  emitTranscript(utteranceId: string, text: string, final: boolean) {
    this.opts?.onEvent({ sessionId: this.opts.sessionId, utteranceId, text, final });
  }
}

class TestMockFeedbackProvider implements FeedbackProvider {
  lastSpoken = "";
  private activeOpts: FeedbackSpeakOptions | null = null;
  isSupported() {
    return true;
  }
  speak(text: string, opts: FeedbackSpeakOptions) {
    this.lastSpoken = text;
    this.activeOpts = opts;
    opts.onStart?.();
  }
  completeSpeech() {
    const o = this.activeOpts;
    this.activeOpts = null;
    o?.onEnd?.();
  }
  cancel() {
    this.activeOpts = null;
  }
}

function buildStoreCatalogue(prefix: "S" | "G"): CatalogueEntry[] {
  const store = prefix === "S" ? "sweets" : "grocery";
  return variants
    .filter(([sku]) => sku.startsWith(prefix))
    .map(([sku, label, dimension, priceBasisQty, rateMinor, stockQty]) => ({
      productId: `${store}-${sku}`,
      variantId: `${store}-${sku}`,
      sku,
      name: label.split(" ₹")[0],
      label,
      barcode: null,
      dimension,
      displayUnit:
        dimension === "MASS"
          ? "g"
          : dimension === "VOLUME"
            ? "mL"
            : sku === "S04"
              ? "box"
              : sku.startsWith("G") && /packet|Packet/i.test(label)
                ? "packet"
                : "piece",
      priceBasisQty,
      rateMinor,
      stockQty,
      revision: 1,
      lowStockQty: 0,
      attributes: label.includes("₹") ? { price_point_minor: Number(label.split("₹")[1]) * 100 } : {},
      aliases: (aliases[sku] ?? []).map((alias) => ({
        alias,
        locale: /[\u0900-\u097F]/u.test(alias) ? "hi-IN" : "en-IN",
      })),
    }));
}

describe("M7.2.5 English product recognition, alternatives, biasing & voice clarification", () => {
  const sweetsCatalogue = buildStoreCatalogue("S");
  const groceryCatalogue = buildStoreCatalogue("G");

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("resolves controlled Indian-English pronunciation variations without weakening ambiguity guards", () => {
    const exactExpectations: [string, string][] = [
      ["kaju katli", "S01"],
      ["kaju kathli", "S01"],
      ["kaju katlee", "S01"],
      ["kaaju katli", "S01"],
      ["kaju katali", "S01"],
      ["cashew katli", "S01"],
      ["motichoor laddu", "S02"],
      ["motichur laddu", "S02"],
      ["moti choor ladoo", "S02"],
      ["motichoor ladoo", "S02"],
      ["moti chur laddoo", "S02"],
      ["motichoor laddoo", "S02"],
      ["samosa", "S03"],
      ["samosas", "S03"],
      ["samose", "S03"],
      ["rasmalai", "S04"],
      ["ras malai", "S04"],
      ["rass malai", "S04"],
      ["rasmalai box", "S04"],
      ["gulab jamun", "S05"],
      ["gulaab jamun", "S05"],
      ["gulab jamoon", "S05"],
    ];

    for (const [phrase, expectedSku] of exactExpectations) {
      const m = matchCatalogue(phrase, sweetsCatalogue);
      expect(m, phrase).toMatchObject({ kind: "EXACT", entry: { sku: expectedSku } });
    }

    // Weak / truncated / genuine typos must still clarify instead of auto-resolving
    expect(matchCatalogue("muti", sweetsCatalogue)).toMatchObject({
      kind: "FUZZY",
      candidates: [{ sku: "S02" }],
    });
    expect(matchCatalogue("kaju katly", sweetsCatalogue)).toMatchObject({
      kind: "FUZZY",
      candidates: [{ sku: "S01" }],
    });
    expect(matchCatalogue("barfi", sweetsCatalogue).kind).toBe("FUZZY");
    expect(matchCatalogue("good day", groceryCatalogue).kind).toBe("AMBIGUOUS");
  });

  it("works generically for arbitrary store catalogues without hardcoded Sweet Shop names", () => {
    const pharmacyCatalogue: CatalogueEntry[] = [
      {
        productId: "rx-1",
        variantId: "rx-P01",
        sku: "P01",
        name: "Ashwagandha Churna",
        label: "Ashwagandha Churna",
        barcode: null,
        dimension: "MASS",
        displayUnit: "g",
        priceBasisQty: 100,
        rateMinor: 25000,
        stockQty: 1000,
        revision: 1,
        lowStockQty: 0,
        attributes: {},
        aliases: [],
      },
      {
        productId: "rx-2",
        variantId: "rx-P02",
        sku: "P02",
        name: "Triphala Powder",
        label: "Triphala Powder",
        barcode: null,
        dimension: "MASS",
        displayUnit: "g",
        priceBasisQty: 100,
        rateMinor: 18000,
        stockQty: 1000,
        revision: 1,
        lowStockQty: 0,
        attributes: {},
        aliases: [],
      },
    ];
    expect(matchCatalogue("aswaganda churna", pharmacyCatalogue)).toMatchObject({
      kind: "EXACT",
      entry: { sku: "P01" },
    });
    expect(matchCatalogue("triphali powder", pharmacyCatalogue)).toMatchObject({
      kind: "FUZZY",
      candidates: [{ sku: "P02" }],
    });
  });

  it("evaluates speech recognition alternatives by unit compatibility & partial recovery while surfacing conflicts", () => {
    // 1. Unit-compatible alternative beats unit-incompatible primary
    const unitPick = selectBestTranscriptAlternative(
      [{ text: "1 kg rasmalai" }, { text: "1 box rasmalai" }],
      sweetsCatalogue,
      null,
    );
    expect(unitPick).toEqual({
      status: "selected",
      text: "1 box rasmalai",
      reason: "alternative_matched",
    });

    // 2. Partial multi-product recovery: clean alternative improves Kaju Katli even while "muti" stays FUZZY
    const partial = selectBestTranscriptAlternative(
      [
        { text: "add 1 kg kaju katly and 1 kilo muti" },
        { text: "add 1 kg kaju katli and 1 kilo muti" },
      ],
      sweetsCatalogue,
      null,
    );
    expect(partial).toEqual({
      status: "selected",
      text: "add 1 kg kaju katli and 1 kilo muti",
      reason: "alternative_matched",
    });

    // 3. Alternatives disagreeing on products must surface explicit conflict
    const conflict = selectBestTranscriptAlternative(
      [{ text: "1 kg kaju katli" }, { text: "1 kg besan laddu" }],
      sweetsCatalogue,
      null,
    );
    expect(conflict.status).toBe("conflict");
  });

  it("parses conversational clarification controls separately from checkout confirmation", () => {
    for (const phrase of [
      "Confirm",
      "Yes, that's correct",
      "Correct",
      "Yes, add it",
      "हाँ, डाल दो",
    ]) {
      expect(parseTranscript(phrase).clauses[0], phrase).toMatchObject({
        kind: "RESOLVE_VARIANT",
        contextualRef: "confirm_pending",
      });
    }

    expect(parseTranscript("Confirm Kaju Katli").clauses[0]).toMatchObject({
      kind: "RESOLVE_VARIANT",
      phrase: "kaju katli",
      contextualRef: "confirm_pending",
    });
    expect(parseTranscript("Select the first suggestion").clauses[0]).toMatchObject({
      kind: "RESOLVE_VARIANT",
      optionIndex: 1,
      contextualRef: "confirm_pending",
    });
    expect(parseTranscript("Discard the Motichoor suggestion").clauses[0]).toMatchObject({
      kind: "DISCARD_PENDING",
      phrase: "motichoor",
    });
    expect(parseTranscript("Cancel this item").clauses[0]).toMatchObject({
      kind: "DISCARD_PENDING",
      targetActive: true,
    });

    // Safety: generic "Yes" or "Confirm" inside checkout MUST NOT become CONFIRM_SALE
    expect(parseCheckoutVoiceCommand("Yes").kind).toBe("GENERIC_AFFIRMATIVE");
    expect(parseCheckoutVoiceCommand("Confirm").kind).toBe("NO_ACTION");
  });

  it("feature-detects browser phrase biasing cleanly and degrades gracefully when unsupported or rejected", async () => {
    const hints = buildCatalogueRecognitionHints(sweetsCatalogue, "en-IN", 24);
    expect(hints.length).toBeGreaterThan(0);
    expect(hints.length).toBeLessThanOrEqual(24);
    expect(hints.some((h) => h.phrase === "Kaju Katli")).toBe(true);
    expect(hints.every((h) => !/[\u0900-\u097F]/u.test(h.phrase))).toBe(true);

    let capturedPhrases: unknown[] | undefined;
    let capturedLang = "";
    class MockPhrase {
      constructor(public phrase: string, public boost?: number) {}
    }
    class FakeRecognition {
      continuous = false;
      interimResults = false;
      lang = "";
      maxAlternatives = 1;
      phrases?: unknown[];
      onstart: (() => void) | null = null;
      onresult: null = null;
      onerror: null = null;
      onend: (() => void) | null = null;
      start() {
        capturedLang = this.lang;
        capturedPhrases = this.phrases;
        this.onstart?.();
      }
      stop() {}
      abort() {}
    }

    vi.stubGlobal("window", {
      SpeechRecognition: FakeRecognition,
      SpeechRecognitionPhrase: MockPhrase,
    });

    const provider = new BrowserSpeechProvider();
    expect(provider.getCapabilities().phraseBiasingSupported).toBe(true);
    await provider.start({
      sessionId: "s-bias",
      locale: "en-IN",
      languageMode: "en",
      phraseHints: hints,
      onStart: () => undefined,
      onEvent: () => undefined,
      onError: () => undefined,
      onEnd: () => undefined,
    });
    expect(capturedLang).toBe("en-IN");
    expect(capturedPhrases?.length).toBe(hints.length);

    // Unsupported SpeechRecognitionPhrase (like current Chromium runtime) or throwing setter must not break start()
    class ThrowingPhrasesRecognition {
      continuous = false;
      interimResults = false;
      lang = "";
      maxAlternatives = 1;
      onstart: (() => void) | null = null;
      onresult: null = null;
      onerror: null = null;
      onend: (() => void) | null = null;
      set phrases(_val: unknown[] | undefined) {
        throw new TypeError("Failed to convert value to SpeechRecognitionPhrase");
      }
      start() {
        this.onstart?.();
      }
      stop() {}
      abort() {}
    }
    vi.stubGlobal("window", {
      SpeechRecognition: ThrowingPhrasesRecognition,
      SpeechRecognitionPhrase: undefined,
    });
    const unsupportedProvider = new BrowserSpeechProvider();
    expect(unsupportedProvider.getCapabilities().phraseBiasingSupported).toBe(false);
    let errored = false;
    await unsupportedProvider.start({
      sessionId: "s-nobias",
      locale: "en-IN",
      languageMode: "en",
      phraseHints: hints,
      onStart: () => undefined,
      onEvent: () => undefined,
      onError: () => {
        errored = true;
      },
      onEnd: () => undefined,
    });
    expect(errored).toBe(false);
  });

  it("keeps checkout listening continuous when Credit lacks customer (interaction readiness separate from financial quote)", async () => {
    const speech = new TestMockSpeechProvider();
    const feedback = new TestMockFeedbackProvider();
    const contexts: string[] = [];
    const ctrl = new VoiceSessionController({
      speechProvider: speech,
      feedbackProvider: feedback,
      onDispatch: async (input) => {
        contexts.push(input.interactionContext);
        return {
          accepted: true,
          hasPendingClarifications: true,
          requiresAttention: true,
          feedbackText: "Credit selected. Please tell me the customer's name.",
        };
      },
      onChange: () => undefined,
    });

    ctrl.setContext("sweets", "cart-credit-test", false, sweetsCatalogue, null);
    await ctrl.start();
    ctrl.setInteractionContext("CHECKOUT_REVIEW", { ready: true });

    // Speaking "Credit" inside CHECKOUT_REVIEW suppresses TTS cleanly and keeps listening continuous even while quote=null
    speech.emitTranscript("u-cred-1", "Credit", true);
    await vi.waitFor(() => expect(contexts).toEqual(["CHECKOUT_REVIEW"]));
    expect(feedback.lastSpoken).toBe("");
    expect(ctrl.getSnapshot().state).toBe("listening");
    expect(ctrl.getSnapshot().intendedListening).toBe(true);
    expect(speech.startCount).toBe(2);

    // Following utterance "Customer name Ramesh" dispatches smoothly without clicking mic or restarting recognition
    speech.emitTranscript("u-cred-2", "Customer name Ramesh", true);
    await vi.waitFor(() => expect(contexts).toEqual(["CHECKOUT_REVIEW", "CHECKOUT_REVIEW"]));
    expect(feedback.lastSpoken).toBe("");
    expect(speech.startCount).toBe(2);
  });
});
