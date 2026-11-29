"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, Copy, Play, RefreshCw, Terminal } from "lucide-react";
import type { CartSnapshot } from "@/application/cart";
import type { CatalogueEntry } from "@/application/repositories";
import { counterApi, type CommandApiResponse } from "@/features/counter/api-client";
import { formatBasisQuantity, formatMinorCurrency } from "@/features/counter/format";
import { ManagementPageFrame, useStoreShellContext } from "@/features/management/page-frame";
import { ErrorBanner } from "@/features/management/ui-bits";

interface GuidedStep {
  id: string;
  label: string;
  command: string;
}

interface GuidedScenario {
  id: string;
  title: string;
  initialState: string;
  expectedDefault: string;
  steps: GuidedStep[];
}

const SWEETS_SCENARIOS: GuidedScenario[] = [
  {
    id: "scenario-a",
    title: "Scenario A — Basic billing",
    initialState: "Starts from an empty Sweet shop cart",
    expectedDefault: "At seeded prices (Samosa ₹15, Kaju Katli ₹1,000/kg): Total ₹1,060.00",
    steps: [
      { id: "a1", label: "Add 4 Samosas", command: "चार समोसे डाल दो" },
      { id: "a2", label: "Add 1 kg Kaju Katli", command: "एक किलो काजू कतली डाल दो" },
    ],
  },
  {
    id: "scenario-b",
    title: "Scenario B — Contextual transformation",
    initialState: "Follows Scenario A (Cart has 4 Samosas + 1 kg Kaju Katli)",
    expectedDefault: "Halves Kaju Katli to 500 g -> Total ₹560.00",
    steps: [{ id: "b1", label: "Halve Kaju Katli", command: "काजू कतली का आधा कर दो" }],
  },
  {
    id: "scenario-c",
    title: "Scenario C — Fractional addition",
    initialState: "Follows Scenario B (Cart has 4 Samosas + 500 g Kaju Katli)",
    expectedDefault: "Adds 725 g Kaju Katli (1,225 g total Kaju Katli) -> Total ₹1,285.00",
    steps: [{ id: "c1", label: "Add 725 g Kaju Katli", command: "सवा सात सौ ग्राम काजू कतली डाल दो" }],
  },
  {
    id: "scenario-d",
    title: "Scenario D — Fractional deduction",
    initialState: "From a prepared 2,075 g Kaju Katli quantity (+ 4 Samosas)",
    expectedDefault: "Removes 775 g -> Remaining Kaju Katli: 1,300 g (₹1,360.00)",
    steps: [
      { id: "d0", label: "Prepare +850 g (to reach 2,075 g)", command: "साढ़े आठ सौ ग्राम काजू कतली डाल दो" },
      { id: "d1", label: "Remove 775 g Kaju Katli", command: "पौने आठ सौ ग्राम काजू कतली निकाल दो" },
    ],
  },
  {
    id: "scenario-e",
    title: "Scenario E — Compound operations",
    initialState: "Starts from 4 Samosas in cart",
    expectedDefault: "Adds 4 and removes 2 -> Final quantity: 6 Samosas",
    steps: [{ id: "e1", label: "Compound +4 / -2", command: "चार समोसे और डाल दो और दो हटा देना" }],
  },
  {
    id: "scenario-f",
    title: "Scenario F — Total query, Undo & Checkout prep",
    initialState: "Run against an active populated cart",
    expectedDefault: "Reads authoritative total without mutation, supports Undo, and prepares checkout",
    steps: [
      { id: "f1", label: "Ask current total", command: "कितने पैसे हुए?" },
      { id: "f2", label: "Ask item count", command: "बिल में कितने आइटम हैं?" },
      { id: "f3", label: "Undo last change", command: "पिछला काम वापस कर दो" },
      { id: "f4", label: "Prepare checkout review", command: "चलो अब बिल बना दो" },
    ],
  },
];

const GROCERY_SCENARIO: GuidedScenario = {
  id: "scenario-g",
  title: "General store — Variant ambiguity & bilingual billing",
  initialState: "Switch Business profile to General store",
  expectedDefault: "Clarifies ₹50 pack cleanly without guessing, then prepares bill",
  steps: [
    { id: "g1", label: "Ambiguous request", command: "do Good Day" },
    { id: "g2", label: "Select ₹50 variant", command: "pachaas wala" },
    { id: "g3", label: "Add Basmati rice", command: "ek kilo basmati chawal daal do" },
    { id: "g4", label: "Check total", command: "what is the current total?" },
  ],
};

export function JudgeGuideView() {
  const shell = useStoreShellContext();
  const [catalogue, setCatalogue] = useState<CatalogueEntry[]>([]);
  const [playgroundCart, setPlaygroundCart] = useState<CartSnapshot | null>(null);
  const [playgroundResult, setPlaygroundResult] = useState<CommandApiResponse | null>(null);
  const [customCmd, setCustomCmd] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const initPlayground = useCallback(async (storeId: string) => {
    setBusy(true);
    setErr(null);
    setPlaygroundResult(null);
    try {
      const [cat, cart] = await Promise.all([
        counterApi.catalogue(storeId),
        counterApi.createCart(storeId, { playground: true }),
      ]);
      setCatalogue(cat);
      setPlaygroundCart(cart);
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Could not initialize text playground cart.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!shell.activeStoreId) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void initPlayground(shell.activeStoreId);
    });
    return () => {
      active = false;
    };
  }, [shell.activeStoreId, initPlayground]);

  const locale = shell.activeStore?.locale ?? "en-IN";
  const currency = shell.activeStore?.currency_code ?? "INR";
  const scale = shell.activeStore?.currency_scale ?? 2;

  const isDefaultSeededSweets = useMemo(() => {
    if (shell.activeStoreId !== "sweets") return true;
    const kk = catalogue.find((c) => c.sku === "S01");
    const sm = catalogue.find((c) => c.sku === "S03");
    if (!kk || !sm) return false;
    return kk.rateMinor === 100000 && sm.rateMinor === 1500;
  }, [catalogue, shell.activeStoreId]);

  async function runPlaygroundText(text: string) {
    if (!playgroundCart || !shell.activeStoreId) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await counterApi.command(shell.activeStoreId, playgroundCart.id, {
        commandId: crypto.randomUUID(),
        source: "text",
        expectedVersion: playgroundCart.version,
        text,
        locale: "hi-IN",
      });
      setPlaygroundCart(res.cart);
      setPlaygroundResult(res);
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Playground command failed.");
    } finally {
      setBusy(false);
    }
  }

  async function resetPlaygroundCart() {
    if (!shell.activeStoreId) return;
    setBusy(true);
    setErr(null);
    try {
      if (playgroundCart && playgroundCart.status === "OPEN") {
        await counterApi
          .actions(shell.activeStoreId, playgroundCart.id, {
            commandId: crypto.randomUUID(),
            expectedVersion: playgroundCart.version,
            source: "touch",
            actions: [{ kind: "CANCEL_CART" }],
          })
          .catch(() => undefined);
      }
      await initPlayground(shell.activeStoreId);
    } finally {
      setBusy(false);
    }
  }

  function copyText(id: string, text: string) {
    void navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
  }

  const scenarios = shell.activeStoreId === "grocery" ? [GROCERY_SCENARIO] : SWEETS_SCENARIOS;

  return (
    <ManagementPageFrame
      title="Judge Guide & Text Playground"
      subtitle="Independent evaluation walkthrough for Verbl's voice-native POS"
      headerActions={
        <Link
          href="/"
          className="inline-flex min-h-9 items-center gap-1.5 rounded-control bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
        >
          <span>Open Live Counter</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      }
      shell={shell}
    >
      {/* Product & evaluation walkthrough */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-2 rounded-card border border-border bg-surface p-5 lg:col-span-2">
          <h3 className="text-sm font-semibold text-foreground">
            What Verbl is &amp; how to evaluate the Round 2 prototype
          </h3>
          <p className="text-xs leading-relaxed text-muted-foreground">
            <strong className="text-foreground">Verbl (Words into action.)</strong> converts
            conversational Hindi, English, and Hinglish counter speech into validated cart and billing
            operations for unbarcoded stores without mandatory API keys. Speech prepares actions; all
            financial commits (cash, digital receipt acknowledgement, credit assignment) require
            explicit operator confirmation.
          </p>
          <ol className="list-inside list-decimal space-y-1 pt-1 text-xs text-foreground">
            <li>
              Select <strong className="font-semibold">Sweet shop</strong> or{" "}
              <strong className="font-semibold">General store</strong> in the left sidebar.
            </li>
            <li>
              Use <Link href="/" className="font-semibold underline">Live Counter</Link> with a
              Chrome/Edge microphone (<strong className="font-semibold">Browser Speech</strong> or
              optional <strong className="font-semibold">Local Whisper</strong> when running) or use{" "}
              <strong className="font-semibold">Type a command</strong> if mic access is blocked.
            </li>
            <li>
              Complete checkout on Live Counter, test post-checkout{" "}
              <strong className="font-semibold">Print receipt</strong> /{" "}
              <strong className="font-semibold">Start new bill</strong>, then inspect{" "}
              <Link href="/overview" className="underline">Overview</Link>,{" "}
              <Link href="/inventory" className="underline">Inventory</Link>,{" "}
              <Link href="/customers" className="underline">Customers &amp; Books</Link>, and{" "}
              <Link href="/transactions" className="underline">Transactions</Link>.
            </li>
          </ol>
        </div>

        <div className="space-y-2 rounded-card border border-border bg-surface-muted p-5 text-xs">
          <h3 className="text-sm font-semibold text-foreground">Live seeded catalogue rates</h3>
          <p className="text-muted-foreground">
            {isDefaultSeededSweets
              ? "Active seeded prices match the baseline expected scenario totals below."
              : "Catalogue rates differ from initial demo defaults — expected totals below adjust dynamically in your live cart."}
          </p>
          <ul className="space-y-1 pt-1 text-foreground">
            {catalogue.slice(0, 4).map((c) => (
              <li key={c.variantId} className="flex justify-between gap-2">
                <span>
                  {c.label} (<span className="font-mono">{c.sku}</span>)
                </span>
                <span className="tabular-nums font-semibold">
                  {formatMinorCurrency(c.rateMinor, currency, scale, locale)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Isolated Text-Mode Testing Playground + Guided Scenarios */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
        <div className="space-y-4 lg:col-span-3">
          {scenarios.map((sc) => (
            <section key={sc.id} className="rounded-card border border-border bg-surface p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">{sc.title}</h3>
                  <p className="text-xs text-muted-foreground">{sc.initialState}</p>
                </div>
                <span className="rounded bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                  {isDefaultSeededSweets
                    ? sc.expectedDefault
                    : "Computed from current catalogue prices"}
                </span>
              </div>

              <div className="mt-3 space-y-2">
                {sc.steps.map((step) => (
                  <div
                    key={step.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-border bg-background px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-muted-foreground">{step.label}</p>
                      <p className="font-mono text-sm text-foreground">{step.command}</p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => copyText(step.id, step.command)}
                        className="inline-flex min-h-8 items-center gap-1 rounded-control border border-border bg-surface px-2.5 text-xs font-medium text-foreground hover:bg-surface-muted"
                      >
                        {copiedId === step.id ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-success" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={busy || !playgroundCart}
                        onClick={() => void runPlaygroundText(step.command)}
                        className="inline-flex min-h-8 items-center gap-1 rounded-control bg-primary px-2.5 text-xs font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-45"
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>Run text</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        {/* Isolated Text-mode Testing Playground */}
        <aside className="space-y-4 lg:col-span-2">
          <section className="rounded-card border border-border bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Terminal className="h-4 w-4 text-foreground" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-foreground">Text-mode testing</h3>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void resetPlaygroundCart()}
                className="inline-flex min-h-8 items-center gap-1 rounded-control border border-border bg-surface px-2.5 text-xs font-medium hover:bg-surface-muted"
              >
                <RefreshCw className={`h-3 w-3 ${busy ? "animate-spin" : ""}`} />
                <span>Fresh draft</span>
              </button>
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Executes typed commands through the real{" "}
              <code className="font-mono">/commands</code> API on an isolated playground cart (does
              not simulate microphone recognition or touch your primary counter cart).
            </p>

            {err && (
              <div className="mt-3">
                <ErrorBanner title="Playground error" message={err} />
              </div>
            )}

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const q = customCmd.trim();
                if (!q) return;
                setCustomCmd("");
                await runPlaygroundText(q);
              }}
              className="mt-3 flex gap-2"
            >
              <input
                type="text"
                aria-label="Playground command"
                value={customCmd}
                onChange={(e) => setCustomCmd(e.target.value)}
                placeholder="Type any billing command…"
                className="min-h-9 flex-1 rounded-control border border-control-border bg-surface px-3 text-xs"
              />
              <button
                type="submit"
                disabled={busy || !customCmd.trim() || !playgroundCart}
                className="min-h-9 rounded-control bg-foreground px-3 text-xs font-semibold text-surface disabled:opacity-45"
              >
                Execute
              </button>
            </form>

            {playgroundResult && (
              <div className="mt-3 space-y-1.5 rounded-control border border-border bg-surface-muted p-3 text-xs">
                <p className="font-semibold text-foreground">
                  Feedback: <span className="font-normal">{playgroundResult.feedback}</span>
                </p>
                <div className="flex flex-wrap gap-1">
                  {playgroundResult.outcomes.map((o, idx) => (
                    <span
                      key={idx}
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                        o.status === "applied"
                          ? "bg-success-bg text-success"
                          : o.status === "ambiguous"
                            ? "bg-warning-bg text-warning"
                            : "bg-danger-bg text-danger"
                      }`}
                    >
                      {o.intent}: {o.status}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-4 border-t border-border pt-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-foreground">
                  Playground cart {playgroundCart ? `(v${playgroundCart.version})` : ""}
                </span>
                <span className="tabular-nums text-base font-bold text-foreground">
                  {playgroundCart
                    ? formatMinorCurrency(playgroundCart.totalMinor, currency, scale, locale)
                    : "—"}
                </span>
              </div>
              {playgroundCart && playgroundCart.items.length === 0 ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  Empty playground draft — click &ldquo;Run text&rdquo; on any scenario command.
                </p>
              ) : (
                playgroundCart && (
                  <ul className="mt-2 divide-y divide-border text-xs">
                    {playgroundCart.items.map((item) => (
                      <li key={item.id} className="flex items-center justify-between py-1.5">
                        <div>
                          <span className="font-medium text-foreground">{item.label}</span>{" "}
                          <span className="tabular-nums text-muted-foreground">
                            ({formatBasisQuantity(item.qty_base, item.dimension, item.displayUnit)})
                          </span>
                        </div>
                        <span className="tabular-nums font-semibold text-foreground">
                          {formatMinorCurrency(item.lineTotalMinor, currency, scale, locale)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )
              )}
            </div>
          </section>
        </aside>
      </div>
    </ManagementPageFrame>
  );
}
