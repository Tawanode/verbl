# Verbl — User Flows & Interaction Contracts

**Version:** 1.0 | Round 2 prototype | 28 November 2026

**Companion documents:** PRD.md, ARCHITECTURE.md, DATABASE.md, VOICE_ENGINE.md, DESIGN_SYSTEM.md. This document defines observable user journeys, not additional API or schema requirements. The PRD governs scope; the architecture, database and voice specifications govern execution. Resolve conflicts explicitly before implementation.

## 1. Journey principles and scope

Verbl is a staff-operated voice-first commerce workspace. The operator remains responsible for product verification and payment acknowledgement. Natural speech is the primary input; text and touch are equivalent recovery paths. Every flow must show authoritative results, keep the active store and cart visible, and preserve recoverable work. No customer self-checkout, kiosk, order handoff, actual gateway settlement, tax compliance, smart scales or computer vision in Round 2. Demo profiles use fictional prices and data. P0 includes two tested profiles (sweet shop and grocery); P1 features are gated on P0 reliability. The prototype is trusted local software, not a production access-control system.

### Shared interaction contract

- Every mutation uses the current store scope and resource identifier. Cart mutations carry expectedVersion and stable command/action ID; financial mutations use a stable idempotency key and canonical request comparison.
- Never use an interim transcript to mutate a cart. Voice and typed language commands use the same `/commands` route; touch edits use `/actions` and the same domain action service.
- Display pending requests as pending, not successful. Show confirmed cart totals only from server state. Do not double-submit. An unknown network outcome is not a failed sale: recover the original operation before starting another.
- Unresolved clauses remain visible and persist across reloads. Exclude them from confirmed totals and block checkout until resolved or explicitly discarded.
- No inventory deduction until confirmed checkout. No stock reservation for drafts. No irreversible action solely from speech.
- Stop capture before switching store/cart, leaving counter, opening checkout review or starting Ask Verbl. Ignore late results for old session tokens. Reconstruct persisted context on reload; never auto-start microphone.

## 2. Route and navigation map

| Destination | Entry | Exit / return | Priority |
|---|---|---|---|
| Live Counter | Default route, sidebar, New bill | Other pages preserve draft | P0 |
| Overview | Sidebar | Counter link | P0 |
| Inventory | Sidebar, unknown-product recovery | Back to cart with pending context | P0 |
| Customers & Books | Sidebar, checkout customer picker | Return to review or counter | P0 |
| Transactions | Sidebar, sale completion | Detail, print, counter | P0 |
| Settings | Sidebar, profile and language controls | Reload authoritative workspace | P0 |
| Ask Verbl | Separate assistant action | Close, return to counter | P1 |
| Judge Playground | Labelled demo entry | Counter, reset confirmation | P1 |

Use route names from ARCHITECTURE.md; the table is a navigation contract, not a new URL scheme. No links to unimplemented features.

## 3. First launch and profile switching (UF-01, P0)

**Preconditions:** Docker startup completes, migrations and seed data available, readiness succeeds. No account, API key or setup wizard required.

1. Open application. Show loading state while retrieving stores and authoritative cart.
2. Default to a seeded business profile and its open cart, or create a new cart using the existing cart service if none exists.
3. Render active business, currency, language, cart, voice capability and text input. Empty cart displays a brief example and manual add control. Mic is off.
4. Operator selects sweet shop or grocery profile. Stop listening, invalidate session, settle or recover any pending mutation, preserve current draft, fetch target store/cart and catalogue context.
5. Show target profile only after its state loads; never display previous store totals as target data. If fetch fails, show retry or return to original workspace with capture off.

**Acceptance:** Both profiles open without credentials. Switching preserves draft isolation; reload restores current draft and pending items. Readiness failure shows useful retry rather than fabricated records. Profile selection is not authentication.

## 4. Voice billing and text fallback (UF-02, P0)

**Actor:** Counter operator. **Precondition:** open cart in active store.

```mermaid
flowchart TD
 A[Open counter] --> B[Start listening explicitly]
 B --> C[Display interim transcript only]
 C --> D[Final transcript and command ID]
 D --> E[Shared parser and domain validation]
 E --> F[Apply valid clauses and persist unresolved clauses]
 F --> G[Return authoritative cart and feedback]
 G --> H{Pending clarification?}
 H -->|Yes| I[Resolve or discard pending clause]
 H -->|No| J[Continue billing or review]
 I --> J
 J -->|More items| B
 J -->|Review| K[Stop microphone and request quote]
```

1. Tap microphone; browser requests permission if needed. Show requesting/listening state only as reported by provider. Optional shortcut must not activate while editing a field or dialog.
2. Speak: “750 gram Kaju Katli aur chhe samose.” Interim words appear visually, without financial effects.
3. On final result, bind command ID to originating store/cart/session, send text with expectedVersion and locale. Show processing; serialize commands per cart.
4. Normalize quantities and resolve product/variant against active catalogue. Valid clauses update cart; uncertain clauses persist as clarification cards. Display outcome for each clause and backend totals.
5. With seeded rates ₹1000/kg and ₹15/piece, expected confirmed cart is 750 g Kaju Katli ₹750 and six Samosas ₹90, total ₹840. Speak feedback only after acknowledgement, if enabled; isolate feedback from recognition.
6. Continue controlled listening when permitted by lifecycle, or stop explicitly. On permission denial, unsupported browser or service failure, explain issue and keep text command and manual add visible.
7. Typed version of same command runs identical parser and services. Manual add searches actual store catalogue, chooses exact SKU, compatible quantity/unit and submits validated action.

**Acceptance:** Genuine live microphone input demonstrated separately from text. No duplicated final event, no automatic payment, no stock deduction. Deliberately repeated utterance with a new ID remains valid. Permission denial does not lose cart. Text demo labelled as text, not speech.

## 5. Product clarification (UF-03, P0)

**Example:** Grocery cart, “Do Good Day.” Catalogue has ₹10, ₹20, ₹50 variants.

1. Display pending card with original phrase, quantity and available exact candidates. Do not add guessed price to confirmed total.
2. Ask short question: “Ten, twenty or fifty?” Operator responds “Pachaas wala” or taps ₹50.
3. Resolve only if exactly one compatible open pending target exists; validate candidate, stock and quantity again. If several targets exist, ask which product; no last-item guess.
4. Add two ₹50 packets, mark pending resolved and show ₹100 line total. Other pending items remain visible.
5. If merchant cannot identify item, explicitly discard pending clause. Unrelated additions may continue while pending card remains open.

**Unknown/fuzzy product:** Offer ranked candidates for explicit confirmation. If none is correct, provide catalogue search or validated product creation in Inventory, then re-resolve original pending clause. Never invent a rate or substitute similar product without consent. If item was created in another store or changed during resolution, reject and refresh. An unsupported quantity/unit is likewise corrected or discarded.

**Acceptance:** No quote with OPEN clarification; no automatic fuzzy selection; pending survives reload; resolution changes only intended line. For P1 alias learning, explicitly preview phrase-to-variant mapping, check collisions and save only after operator confirms; do not infer alias from frequency.

## 6. Corrections, removal and undo (UF-04, P0)

| Starting condition | Input | Expected result |
|---|---|---|
| Six Samosas | “Samose chaar kar do” | Set to four, not add four |
| Four Samosas | “Do samose aur daal do” | Increment to six |
| One rice line | “Chawal hatao” | Remove exact line |
| Two Maggi variants in cart | “Maggi chaar kar do” | Ask which line |
| Last reversible action group applied | “Pichla hatao” | Restore previous lines and pending states |
| No open cart action | Undo | Explain nothing to undo |
| Completed invoice | Undo | Do not modify invoice or stock |

Operator may also edit quantity with touch controls or remove an exact row. All actions return authoritative cart snapshot. Reject incompatible units, nonpositive quantity and invalid fractional pieces. Undo reverses latest reversible action group, including pending states; never deletes a committed sale. An ambiguous later correction cannot target unrelated line when earlier clause remains unresolved.

## 7. Multiple customer carts (UF-05, P1)

1. Show current cart/customer identifier and list of saved open carts. Operator explicitly starts new bill or chooses uniquely identified cart. Preserve current draft without stock changes.
2. Stop capture and invalidate old session; resolve uncertain in-flight requests before switching. Fetch/create target cart and reconstruct its context.
3. If a spoken customer name identifies multiple carts, present options with safe identifiers; never auto-select. Voice switching requires explicit unique target.
4. Continue in new cart only after selection acknowledgement. Returning to previous cart restores rows and pending clarifications, not stale transient transcript.

**Acceptance:** Late speech from cart A never changes cart B. Independent drafts can compete for stock; checkout must revalidate current stock. P0 can operate with one active draft per profile; do not expose multi-cart controls until supported.

## 8. Checkout and payment (UF-06, P0)

```mermaid
flowchart TD
 A[Review bill] --> B[Stop voice and request fresh quote]
 B --> C{Cart valid and resolved?}
 C -->|No| D[Explain issue and return to cart]
 C -->|Yes| E[Review quantities rates total and payment choice]
 E --> F{Payment method}
 F -->|Cash or digital| G[Operator acknowledges funds received]
 F -->|Credit| H[Choose valid customer]
 G --> I[Explicit confirm sale]
 H --> I
 I --> J[Atomic checkout with idempotency key]
 J -->|Committed| K[Invoice and recorded status]
 J -->|Conflict| L[Refresh and require fresh review]
 J -->|Unknown outcome| M[Recover original request]
```

**Preconditions:** Open nonempty cart, resolved clauses, valid catalogue lines. Voice “Bill bana do” opens review only. Stop mic, then fetch fresh server quote. Quote is read-only and includes cart version, current rates, quantities, currency, customer/payment selection and fingerprint. If payment/customer selection changes, request updated quote before confirmation. Display loading and disable confirm until quote is valid.

### Cash
Choose cash; operator acknowledges received funds. Show exact total and confirm sale button. No tender/change calculation required unless implemented and tested. Do not pre-check received acknowledgement.

### Digital / UPI
Choose digital payment recording; operator independently checks payment receipt and acknowledges funds received. Optional QR is payment request/demo only, not proof. Do not generate or display gateway success. No live gateway integration. If funds are not received, remain in review or return to draft; do not record paid sale.

### Credit
Select existing customer by ID or create validated customer. Duplicate names require explicit choice. Show this sale amount separately from current outstanding balance; credit sale adds ledger entry, not payment receipt. No split payments in P0. Credit is the only supported unpaid sale path in this scope.

### Commit and recovery
Explicit confirm button states amount. Submit checkout with expectedVersion, quote fingerprint, confirmation and idempotency key. Server atomically creates invoice/snapshots, conditional stock deductions and movements, payment OR credit entry, closed cart and operation receipt. UI does not calculate authoritative amounts or clear draft before acknowledgement.

- Success: show unique invoice number, amount, recorded method/status and actions Print, View transaction, New bill.
- 409: price/cart/stock changed; show reason, refresh current state, obtain new quote and require fresh confirmation. New key for changed review only.
- 422: correct semantic error, keep cart. 503: retry same request when unchanged. Unexpected or transport failure with uncertain outcome: recover/retry exact original request with same key and payload; do not assume rollback or generate new sale. If already closed, recover invoice through authoritative history/receipt.
- Back to cart before submission preserves draft; closing UI while request is in flight does not cancel server execution.

**Acceptance:** No commit on voice review alone; no duplicate invoice on repeated clicks/retry; stock and records change together or not at all; credit has no fictitious cash receipt; stock conflict leaves draft intact. No tax, refund, discount or split-payment UI in P0.

## 9. Invoice, history and new bill (UF-07, P0)

1. On successful checkout, present real committed invoice reference, local date/time, items, quantities, rate/basis, line totals, grand total and payment/credit status.
2. Print opens browser print view; label demo/non-tax invoice. Support ordinary page and narrow receipt as tested. Printing failure/cancel does not reverse sale. Print again from Transactions without duplicate billing.
3. Transactions list retrieves real persisted records; select invoice to view immutable snapshots. Current catalogue edits must not alter historic price/quantity display.
4. New bill creates/opens a new draft, clears old transient transcript and context, keeps microphone off. If creation fails, retain invoice view and retry.

**Acceptance:** Refresh/restart retains invoice; cancelled print leaves records unchanged; no edit/delete/refund action for completed invoice. No fake sharing/export controls.

## 10. Inventory and catalogue (UF-08, P0)

1. Open Inventory scoped to active store; search product/variant names, inspect measurement dimension, pricing basis, price and stock. Empty catalogue and no search results have distinct messages.
2. Create product/variant with validated name, unit/dimension, rate, basis, optional attributes/barcode and opening stock. Barcode optional. Opening stock must create audited movement. Show field errors without discarding entered values.
3. Edit catalogue rate/name/attributes with server validation. Do not directly edit current stock through catalogue PATCH. Preserve referenced historical snapshots; archive only if supported safely.
4. Adjust stock via signed compatible quantity, reason, current/proposed balance and explicit confirmation. Reject negative resulting stock, invalid unit or missing reason. Deduplicate retry with same key; refresh actual balance on success.
5. If returning from unknown-product clarification, return to original cart and select/re-resolve newly created exact SKU; never silently add product or lose unresolved clause.

**Acceptance:** No barcode required; correct normalization for grams, millilitres, centimetres and pieces; stock movements match balances; price edits invalidate stale quotes; cross-store IDs rejected. P1 alias editing requires explicit collision checks; CSV import P2 only.

## 11. Customer credit and repayment (UF-09, P0)

1. Open Customers & Books; search or create customer. Show outstanding account-level credit and chronological entries.
2. Select customer uniquely, inspect credit sales and repayments. Duplicate display names never select automatically. Customer identity and current balance from server.
3. Choose Record repayment; enter positive amount not exceeding outstanding balance, payment method and explicit receipt acknowledgement. Confirm separately from voice. No invoice-level allocation in P0.
4. Server validates current ledger balance within write transaction, inserts matching repayment/payment and ledger entry and operation receipt. On success show updated balance, reference and recorded payment.
5. For stale balance or overpayment, refresh and request valid amount; for uncertain result retry same key/payload. Do not double-record repayment or make balance negative.

**Example:** ₹500 credit sale followed by ₹200 confirmed repayment leaves ₹300 outstanding. Sales remain ₹500; repayment is cash/digital collected, not additional sales revenue.

**Acceptance:** Credit sale, repayment, balance and payment summaries reconcile. No full double-entry accounting, profit estimate or invoice deletion. Avoid speaking private balances aloud unnecessarily; mute remains available.

## 12. Overview and Ask Verbl (UF-10/11)

P0 Overview loads actual store-scoped daily summary and recent transactions. Use store timezone for local day boundaries. Distinguish gross recorded sales, confirmed receipts (including repayments where defined), credit sales and outstanding account balances using DATABASE.md definitions; do not combine into misleading revenue. Empty data displays zero/empty state; failed fetch displays unavailable, not zero. Refresh after successful mutations and on return to page.

P1 Ask Verbl opens separate query panel; stop counter mic. Operator explicitly starts query capture or types. Allowlisted requests include today's sales, cash/digital receipts, product stock, low stock, customer credit and latest invoice. Query route reads actual database; identify period, store and unit. Clarify duplicate customers/variants. Unsupported question lists available queries, no invented answer or generated SQL. Close panel returns to unchanged cart; capture remains off until activated. No cart version change for read-only query.

## 13. Settings and recovery (UF-12/13)

Settings displays store/profile, currency, locale, timezone, speech capability, language selection, feedback mute and demo reset. Currency/precision changes not allowed to reinterpret historical values. Language change stops capture and starts new session only on user action. Mute changes spoken feedback, not visual acknowledgement. Explain browser/network dependency and supported grammar honestly.

Demo reset is destructive: identify affected store/demo data, require confirmation, stop microphone, block concurrent mutations, invoke demo reset endpoint, clear stale client caches only after success and reload authoritative state. Do not expose reset on real merchant data; local fictional demo only. If reset result uncertain, reload authoritative state before further action. No automatic reset on ordinary refresh or restart.

| Failure | User-visible recovery |
|---|---|
| Mic denied/unsupported | Permission guidance, retry if appropriate, text/manual input |
| Speech network failure | Preserve draft, stop or bounded retry per voice spec, text fallback |
| Duplicate finalized event | Original outcome/current cart, no replay |
| Stale cart version | Refresh, explain conflict, request fresh action |
| Background speech | Best-effort no-action rejection; visible correction/undo if misinterpreted |
| Feedback audio self-capture | Pause/isolate capture per provider lifecycle |
| Unknown SKU/invalid unit | Persistent pending card, resolve or discard |
| Insufficient stock | Explain available stock, edit quantity or remove |
| DB busy/unavailable | Recoverable error, no fake records; retry unchanged request |
| Checkout result unknown | Preserve key/payload, recover original sale before new attempt |
| Browser refresh | Restore persisted draft/context; microphone off |
| Print cancelled | Invoice remains available; retry print |

## 14. Judge journey and benchmark (UF-14, P1)

The core demo must work even without playground. If implemented, sample buttons send actual text via shared parser and label source Text demo. No hardcoded cart or success response. Use isolated fictional store data, confirmed reset, real outcome and measured timing. Genuine speech must be shown separately. Benchmark compares equivalent orders with review and corrections included; record sample size, environment, errors, latency and actual elapsed time; do not present illustrative targets as results.

| Video segment (proposed) | Action and evidence |
|---|---|
| 0:00–0:20 | Explain duplicate manual billing in barcode-limited businesses |
| 0:20–0:55 | Sweet shop live speech: 750 g Kaju Katli and six Samosas, ₹840 |
| 0:55–1:15 | Correct Samosas to four, ₹810; show actual cart and review |
| 1:15–1:40 | Confirm cash received, commit sale; invoice, stock and summary update |
| 1:40–2:10 | Switch grocery profile; “Do Good Day”, clarify ₹50, two packets ₹100 |
| 2:10–2:30 | Show credit or text fallback, whichever is stable; optional Ask Verbl only if working |
| 2:30–2:55 | Actual test/benchmark evidence, startup instructions, global vision and future self-checkout explicitly deferred |

Use actual supported phrases and seeded rates; test beforehand, without staging fake recognition. If P1 fails, omit it. Official duration and submission requirements remain to be verified against original rules.

## 15. Flow-level release checklist

| ID | Pass condition |
|---|---|
| UF-01 | Clean zero-key launch, both profiles, reload and store isolation |
| UF-02 | Live voice and equivalent text route produce correct confirmed cart |
| UF-03 | Ambiguous/unknown product stays pending until explicit resolution/discard |
| UF-04 | Corrections and undo affect only intended draft group |
| UF-05 P1 | Saved carts survive switching; stale speech cannot cross carts |
| UF-06 | Explicit review/confirmation, cash/digital/credit validation, atomic checkout and retries |
| UF-07 | Invoice persists and prints; new cart does not duplicate sale |
| UF-08 | Valid catalogue edits and audited stock adjustment |
| UF-09 | Credit and repayment reconcile; overpayment rejected |
| UF-10 | Actual overview totals, local dates, no invented metrics |
| UF-11 P1 | Read-only assistant returns actual records and leaves cart unchanged |
| UF-12 | Language/feedback settings and explicit demo reset |
| UF-13 | Recoverable errors, text fallback and persistent draft |
| UF-14 P1 | Real parser playground and honestly measured benchmark |

Test keyboard-only, touch and mobile equivalent paths; keep mic controls, pending cards and checkout reachable. At minimum test widths in DESIGN_SYSTEM.md, actual browser microphone, denied permission, network interruption, duplicate requests and fresh Docker startup. These are acceptance requirements, not executed results. TESTING.md will specify detailed fixtures and release gates.

## 16. Decisions and limitations

This document chooses a default counter-first launch, explicit profile switching, fresh quote after payment/customer change, browser print only and a sweet-shop-first demonstration. These refine existing specs rather than extend scope. Unknown items must enter through validated catalogue creation or explicit discard; no ad hoc unverified pricing. Multi-cart, Ask Verbl, alias learning and benchmark remain P1; split payments remain P2; self-checkout remains future only. Exact UI route names, payload field details beyond existing contracts, supported speech accuracy, timings and payment/stock recovery must be verified during implementation. No source code, browser, Docker or merchant tests have been executed by creating this document. Official competition rubric and brand clearance remain unverified.
