# Verbl — Product Requirements Document

**Version:** 1.0 · Proposed implementation baseline  
**Date:** 28 November 2026  
**Release:** Round 2 functional prototype  
**Tagline:** Words into action.

## 1. Executive summary
Verbl is a voice-first commerce operating system that converts natural speech into validated business transactions. It removes repetitive manual billing and bookkeeping across businesses where product barcodes are absent, limited, or operationally inefficient. The initial prototype serves staff-operated counters; customer self-checkout is explicitly deferred.

**Vision:** Make human speech a universal interface for commerce.  
**Mission:** Reduce repetitive entry, transaction friction and operational errors without forcing businesses to abandon their existing customer-service habits.  
**Market:** Global, independent shops through enterprise chains; initial language demonstration in English, Hindi and Hinglish, not an India-only product.

## 2. Problem and users
Merchants and employees must often identify, weigh, pack or demonstrate goods while separately recording quantities, variants, prices and customer balances. The duplicate work creates delays and opportunities for errors. Conventional barcode workflows can be efficient where barcodes are available; Verbl targets workflows where manual entry remains a bottleneck, rather than claiming voice is superior in every context.

| Persona | Need |
|---|---|
| Owner/operator | Prepare and bill orders without repeated typing; review daily records |
| Counter employee | Quickly add and correct items while serving customers |
| Store manager | Reliable stock, invoice and payment records |
| Evaluator | Test genuine speech and business logic without accounts or secret keys |

Initial demonstration verticals: sweets/bakery (weight and pieces), grocery (variants and volume), hardware (dimensions and count), textiles (length). Prioritize sweets and grocery as fully tested profiles; hardware and textile profiles are P1 extensions. Jewellery and dynamic rate calculations are future modules.

## 3. Goals and non-goals
### P0 — release blockers
- Live speech input; controlled listening sessions; visible transcript; spoken or visual feedback.
- Shared text input fallback using exactly the same parser and business services as voice.
- Multi-item commands in a documented English/Hindi/Hinglish grammar, number and unit normalization, product matching, contextual corrections, removal, undo and ambiguity handling.
- Generic product catalogue, variants, aliases, stock and fixed per-unit pricing for count, weight, volume and length.
- Live cart, explicit checkout confirmation, printable invoice, cash/externally confirmed digital payment recording and customer credit.
- Atomic invoice, inventory movement, payment and credit updates; persistent database; transaction history.
- Inventory and credit views with usable counter-first interface, seeded demo data and zero-key Docker startup.

### P1 — differentiation, only after P0 passes
- Four demo profiles using one engine; at minimum two distinct industries in the release.
- Multiple saved carts with unambiguous active-cart selection.
- Ask Verbl: daily sales, payment totals, stock, customer credit and last invoice, computed from stored records.
- Explicitly confirmed merchant aliases; optional spoken feedback improvements.
- Benchmark and judge playground; actual measured latency and accuracy reporting.

### P2 — only if time remains
Split payments, CSV catalogue import, Punjabi speech experiments and convenience shortcuts beyond core accessibility.

### Out of scope
Customer self-checkout, kiosks, order-handoff systems, smart scales, computer vision, custom hardware, live payment gateways, production tax compliance, full double-entry accounting, enterprise multi-branch administration, subscription billing, custom model training and mandatory cloud services. Future architecture must accommodate these without implementing them now.

## 4. Product experience and navigation
Default route opens the live counter with seeded store data. No login or onboarding gate in the local demo. The prototype is a trusted local environment, not a production-secure multi-tenant service. Use store scoping in data and services nevertheless.

| Screen | Required behaviour |
|---|---|
| Live Counter | Active store/cart, microphone, transcript, clarification cards, editable cart, running total, checkout |
| Inventory | Search catalogue, inspect variants, pricing units and available stock; add/edit validated catalogue entries |
| Customers & Books | Customer balances, credit entries and recorded repayments |
| Transactions | Persistent invoices, items, payment status and print view |
| Overview | Derived sales, payment and credit summaries; no invented metrics |
| Settings | Store/profile and language choice, voice capability status, demo reset with confirmation |
| Judge playground (P1) | Example inputs, actual parser outcomes, labelled simulation, clean demo reset |

Verbl Counter, Stock, Books and Assist are capability names, not separate applications.

## 5. End-to-end workflow
1. Select store/profile and active cart. Start listening explicitly; display current session and microphone state.
2. Recognize speech and show interim transcript for display only. Process final utterances once.
3. Normalize spoken numbers, units and aliases; identify action clauses and entities; resolve catalogue candidates within the active store.
4. Execute only valid cart actions. Display confirmed rows; keep unresolved items in a clarification queue with candidate options. Never silently choose a chargeable ambiguous variant.
5. Accept corrections, removals and undo. Contextual commands must resolve to exactly one active target or request clarification.
6. Prepare checkout; verify stock, resolved items, valid prices, amounts and customer for credit. Show final total and payment choice; require explicit confirmation.
7. Commit invoice, stock movements, payment records and credit entries atomically. A retry must not duplicate a transaction. On failure preserve cart and show a recoverable error.
8. Show printable invoice, recorded payment status and updated records. A digital payment QR, if included, does not prove receipt of funds.

## 6. Voice intelligence requirements
Separate capture, speech-to-text, normalization, parsing, context, SKU resolution, validation and execution. Provider adapters must permit future replacement without UI or transaction rewrites. Local deterministic parsing is the required default; optional AI must return validated structured proposals, never write records or invent prices.

| ID | Requirement | Acceptance criterion |
|---|---|---|
| V01 | Multi-item addition | One final utterance adds all independently resolved clauses exactly once |
| V02 | Units/numbers | Recognize documented examples: ek, do, teen, adha, paav, dhai; kg/g, L/mL, metre/cm, piece/packet |
| V03 | Variants | “Do Good Day das wale” resolves the correct seeded ₹10 SKU; “Do Good Day” remains unresolved if multiple variants exist |
| V04 | Context | “Pachaas wala” resolves a single pending variant; otherwise ask which item |
| V05 | Corrections | “Maggi teen nahi chaar” sets quantity to four rather than adding four |
| V06 | Removal/undo | Remove a specified line; undo the last reversible cart action without altering completed invoices |
| V07 | Unknown item | Show explicit unresolved item; allow authorized manual resolution or discard; no fabricated price |
| V08 | Speech lifecycle | Ready → listening → processing → clarification/feedback → ready/listening; stop/error states and visible microphone control |
| V09 | Duplicate protection | Repeated final event ID does not add duplicate items; deliberately repeated new utterances remain valid |
| V10 | Feedback isolation | Pause recognition during spoken feedback or suppress self-capture; do not pretend perfect noise filtering |
| V11 | Fallback | Denied microphone, unsupported browser or network failure leaves cart intact and text input usable |
| V12 | Language | Test actual speech separately for English, Hindi and Hinglish; document limitations and supported browser |
| V13 | Alias learning (P1) | Explicitly confirmed alias persists within its store; collisions require clarification |
| V14 | Multiple carts (P1) | Switching sessions never applies a late voice result to the wrong cart |
| V15 | Queries (P1) | Return actual database values without modifying cart or financial records |

Confidence categories: exact/unique validated match; ambiguous candidate set; unresolved. Fuzzy matching scores are heuristic, not calibrated probabilities. Background speech rejection is best-effort; use explicit activation and confirmation to reduce risk. Do not store raw audio by default.

## 7. Catalogue and pricing
Products and variants carry stable IDs, store scope, display names, optional attributes (size, brand, material, etc.), aliases, pricing unit, price and stock unit. Support configurable currencies and locale formatting; demo uses INR. Barcode is optional, never required. Use normalized base quantities (grams, millilitres, centimetres, pieces) and deterministic integer minor-unit money calculations with documented rounding; reject incompatible units, nonpositive quantities and invalid fractional pieces. Fixed-rate pricing is P0; taxes and dynamic/custom pricing are future scope unless explicitly specified and tested.

Example seed catalogue (illustrative, not market prices): Kaju Katli ₹1000/kg, Motichoor Laddu ₹400/kg, Samosa ₹15/piece; Good Day ₹10/₹20/₹50 variants, Maggi ₹14/packet, rice ₹120/kg, oil ₹160/L. Seed at least 40 variants across priority profiles if feasible; correctness takes priority over catalogue size. Inventory records must be separated by profile.

## 8. Business and data integrity
| ID | Requirement | Acceptance criterion |
|---|---|---|
| B01 | Cart totals | Server-calculated totals match canonical catalogue rates and quantities; UI cannot override totals |
| B02 | Stock | Checkout rejects insufficient stock; cart changes alone do not deduct stock |
| B03 | Atomicity | Injected write failure rolls back invoice, payments, credit and stock together |
| B04 | Idempotency | Double-click/retry of same checkout produces one invoice and one set of movements |
| B05 | Historical prices | Editing catalogue price does not change completed invoice values |
| B06 | Payment status | Cash/digital payment recorded only after explicit operator confirmation; pending is not paid |
| B07 | Credit | Require customer identity; balance derives from recorded credit and repayment entries; reject invalid repayment amounts |
| B08 | Persistence | Restart application/container without deleting volume; committed records survive |
| B09 | Store scope | Changing demo store does not mix catalogue, cart, customer or transaction records |
| B10 | Audit | Completed invoices cannot be silently edited; record relevant action outcomes, timestamps and IDs |
| B11 | Print | Invoice shows unique reference, store, date, quantities, rates, total and payment status; clearly demo/non-tax invoice |

Proposed logical entities: stores, products, product_variants, product_aliases, customers, carts, cart_items, invoices, invoice_items, payments, ledger_entries, inventory_movements, voice_events (minimal metadata). Detailed constraints and schema belong in DATABASE.md. No full accounting compliance claim.

## 9. UX and accessibility
Brand: Verbl, wordmark `verbl.`, tagline “Words into action.” Proposed palette: obsidian #101310, electric lime #C7F36B, off-white #F7F8F5, white #FFFFFF. Geist or Inter, suitable Devanagari fallback. Use dark text on lime, strong contrast and readable status labels; never convey status by color alone.

Counter-first design: cart and grand total dominate, microphone and transcript clearly visible, minimal navigation, large touch targets, visible focus, keyboard/touch alternatives, responsive desktop/tablet/mobile. Waveform must reflect actual capture or be labelled illustrative. Motion is restrained and respects reduced-motion preference. Use clear empty, loading, processing, error and success states. Avoid dense dashboard clutter on counter.

## 10. Proposed technology baseline
Next.js + TypeScript, Tailwind CSS, shadcn/ui where useful, Lucide, SQLite with persistent volume, Drizzle ORM, Zod, Fuse.js, browser Web Speech recognition and synthesis, deterministic NLP, Vitest, Playwright, Docker Compose and GitHub. Zustand/Motion only if needed. Pin compatible versions and verify fresh builds. Browser recognition may require internet and is browser-dependent; zero mandatory API keys does not mean offline speech. Optional external AI is not required for release. Exact dependency choices and repository structure are finalized in ARCHITECTURE.md.

Default `docker compose up` must launch a seeded application without a user-created .env file or API key. Initial dependency/image download requires internet. Document supported browser, microphone permissions, localhost/HTTPS requirement, startup, reset and known limitations. Keep secrets and local DB files out of public Git. No real personal data in seeds. Do not advertise local-only audio processing unless verified.

## 11. Success criteria and validation
Targets, not achieved results: ≥50% reduction in median checkout time for matched 5+ item orders against the relevant manual workflow; ≥75% bills without keyboard corrections in future pilot; ≥65% merchant adoption within 60 days and ≥80% error reduction are longer-term hypotheses from the original discussion, not Round 2 results.

Round 2 release gate: all P0 acceptance tests pass; no known incorrect finalized totals, duplicate invoices or partial database commits; two verified industry profiles; genuine microphone demo; fallback demo; clean Docker startup and persistent records. Target 100 automated parser/business tests if feasible, plus separate recorded/live speech trials. Report counts and denominators rather than invented accuracy. Measure end-to-end bill time, exact cart correctness, correction frequency, speech success and processing latency. Compare equal baskets and include confirmation time; test quiet and realistic noisy conditions with consent. If possible ask 3–5 merchants to test and report genuine observations; do not claim a completed pilot without evidence.

## 12. Judge demonstration (proposed <3 minutes)
- 0:00–0:20: manual billing bottleneck in barcode-limited businesses.
- 0:20–0:55: real speech adds weight-based and piece-based sweet-shop items.
- 0:55–1:20: correction and ambiguity resolution in same or second profile.
- 1:20–1:50: confirmed checkout, printable invoice, stock and ledger synchronization.
- 1:50–2:15: second industry; saved carts or Ask Verbl only if reliable.
- 2:15–2:40: actual test metrics, fallback and zero-key startup evidence.
- 2:40–2:55: future enterprise integration and verified autonomous checkout vision (not built).

All simulated data, payments and text demo inputs must be clearly labelled. No hardcoded success responses in production/demo business paths.

## 13. Delivery plan (28–30 November 2026)
1. Foundation: finalize PRD, architecture, schema; scaffold repo and Docker; seed catalogues.
2. Core: deterministic pricing/cart/transaction services; parser; tests; verify two industry profiles.
3. Experience: counter UI, speech adapter, inventory, transactions, credit, printing; integrate and test.
4. Differentiators: saved carts, voice queries, alias learning, additional profiles only if release gate is green.
5. Submission: fresh clone/build, genuine voice and fallback tests, README, measured results, demo video and pitch deck.

Deadline reported in source conversation: 30 November 2026 at 11:59 PM. Verify official timezone, rubric, video length, repository visibility, Docker and deck requirements with competition materials before submission. Preserve final hours for packaging and testing.

## 14. Future roadmap
Round 3 candidates: better speech providers, regional languages, validated offline speech, stronger security, merchant pilots, stock/accounting extensions and integration adapters. Commercial direction: multi-store enterprise, POS/ERP APIs, customer self-checkout with trusted order verification, scale and vision integrations. Voice alone cannot verify the physical contents of customer baskets. No claim that self-checkout is implemented in Round 2.

## 15. Open decisions and assumptions
- Official judging rubric and submission requirements have not been independently verified; source PDF is a conversation, not official rules.
- Brand name selected by user; domains/trademarks not verified. Proposed visual palette not a finalized logo.
- P0/P1 ordering, two-profile release gate, explicit confirmation and payment-recording design are recommended implementation decisions.
- Browser speech quality, dependency compatibility and hosting persistence must be tested. No prototype code or completed tests confirmed yet.
- Keep deployment local-first; optional hosted demo only if verified stable. No real payment integration or production security in Round 2.

## 16. Implementation governance
This PRD governs scope. Subsequent files: ARCHITECTURE.md, DATABASE.md, VOICE_ENGINE.md, DESIGN_SYSTEM.md, USER_FLOWS.md, TESTING.md, ROADMAP.md, AGENTS.md. AI coding agents must not silently expand scope, substitute simulated functionality for live features, add mandatory secret keys, change stack without documenting why, or claim tests pass without running them. Implement in small testable increments and keep the application runnable. Treat P0 failures as blockers before adding P1/P2.

**Basis:** Voice-First.pdf (9-page prior planning conversation) and subsequent user decisions: global cross-industry positioning, brand Verbl, Round 2 merchant-operated prototype only; self-checkout deferred. Additional requirements above are proposed engineering and product decisions, not official contest rules.
