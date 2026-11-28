# Verbl — System Architecture

**Version:** 1.0 | **Date:** 28 November 2026 | **Release:** Round 2 prototype

**Status:** Proposed implementation blueprint; not an implemented or compatibility-tested system.

**Authority:** `docs/PRD.md` v1.0 governs scope and acceptance criteria. This document specifies how to implement it. If a conflict arises, preserve the PRD and document the decision before changing either file.

## 1. Architectural objectives

Verbl converts natural speech into validated commercial transactions across industries. The prototype is a merchant-operated, local-first web application, not a customer kiosk. Sweet shops and grocery stores are the two release-gate profiles; hardware and textiles are extensions. No self-checkout, vision, smart scales, full accounting, live payment gateway, mandatory cloud AI or enterprise administration in Round 2.

Use a modular monolith: one Next.js application, one SQLite database, one deployable container. Avoid microservices, queues, separate Python services and external databases until justified. Keep speech recognition, interpretation, business rules, persistence and presentation separate. Design interfaces for replacement, not premature infrastructure.

## 2. Technology decisions

| Layer | Choice | Rationale |
|---|---|---|
| Runtime | Node.js 22 LTS, Debian slim container | Stable runtime baseline; verify native SQLite driver compatibility |
| Web | Next.js App Router, React, strict TypeScript | One repo for UI and server APIs |
| UI | Tailwind CSS, selected shadcn/ui components, Lucide | Accessible counter-first components |
| State | React local state; Zustand only if shared UI state warrants it | Server owns authoritative cart and transactions |
| Storage | SQLite + better-sqlite3 | Local persistence, synchronous transaction support |
| ORM | Drizzle ORM and versioned SQL migrations | Typed repositories and reproducible schema |
| Validation | Zod | Runtime API and action validation |
| STT | Browser SpeechRecognition / webkitSpeechRecognition | No application API key; may require internet |
| TTS | Browser speechSynthesis, visual fallback | No mandatory paid service |
| NLP | TypeScript deterministic grammar and normalization | Predictable, testable, zero-key default |
| Search | Fuse.js plus exact alias matching | Candidate retrieval, not authorization to charge |
| Invoices | Print-ready HTML and browser print | No external PDF service |
| Tests | Vitest, Playwright | Unit, integration and browser workflows |
| Packaging | Docker Compose, npm lockfile, GitHub | Reproducible evaluation |

Select compatible stable dependency releases at scaffolding, commit package-lock.json and record resolved versions. Do not use floating versions in reproducible builds. Motion, Recharts and QR libraries are optional; prefer CSS, simple summaries and payment recording first. No CDN fonts or assets required at runtime; use bundled assets or system font fallbacks. Node image tag should be pinned to a tested patch or digest before submission.

## 3. System topology

```mermaid
flowchart TD
    U[Merchant / operator] --> UI[Next.js counter UI]
    UI --> STT[Browser speech adapter]
    STT --> UI
    UI --> API[Route handlers + Zod validation]
    API --> NLP[Normalizer + intent parser]
    NLP --> RES[Catalogue resolver + cart context]
    RES --> SVC[Application services]
    API --> SVC
    SVC --> DOM[Pricing + business rules]
    SVC --> REP[Repository interfaces]
    REP --> DB[(SQLite persistent volume)]
    SVC --> API
    API --> UI
    UI --> TTS[Browser spoken feedback / print]
```

Browser recognition may use a browser-vendor remote speech service; audio is not uploaded to Verbl's server by the default adapter. Local parsing, catalogue, pricing, text fallback and database do not require a cloud service. Initial Docker image/dependency downloads require internet. Do not market the prototype as fully offline speech.

## 4. Module boundaries

| Module | Responsibility | Must not do |
|---|---|---|
| UI | Display cart, transcript, status, review, errors | Authoritative pricing or direct DB access |
| Speech adapter | Capture, interim/final events, stop/error lifecycle | Mutate cart or execute checkout |
| NLP | Normalize text and propose typed intents | Invent prices, write DB or finalize sale |
| Resolver | Store-scoped product candidates, ambiguity and context | Silently choose ambiguous chargeable SKU |
| Domain | Units, quantity rules, money, invariant checks | Import browser/Next.js or SQL |
| Application services | Orchestrate use cases and transactions | Trust client-supplied totals |
| Repositories | Persist and read scoped records | Embed language parsing |
| API | Validate request, dispatch service, map errors | Duplicate domain rules |

Dependencies point inward: UI/API -> application -> domain and repository ports; infrastructure implements ports. Composition root wires implementations. All database and native driver modules are server-only; Next.js handlers touching SQLite use Node runtime, not Edge.

## 5. Repository structure

```text
verbl/
├── docs/
│   ├── PRD.md
│   ├── ARCHITECTURE.md
│   ├── DATABASE.md
│   ├── VOICE_ENGINE.md
│   ├── DESIGN_SYSTEM.md
│   ├── USER_FLOWS.md
│   ├── TESTING.md
│   └── ROADMAP.md
├── AGENTS.md
├── src/
│   ├── app/
│   │   ├── page.tsx                 # counter by default
│   │   ├── overview/page.tsx
│   │   ├── inventory/page.tsx
│   │   ├── customers/page.tsx
│   │   ├── transactions/page.tsx
│   │   ├── transactions/[id]/print/page.tsx
│   │   ├── settings/page.tsx
│   │   ├── playground/page.tsx       # P1
│   │   └── api/v1/                  # route handlers
│   ├── components/                 # reusable UI primitives
│   ├── features/                   # counter, inventory, books, assist
│   ├── domain/                     # money, units, cart, invariants
│   ├── application/                # services, ports, use cases
│   ├── intelligence/               # normalization, grammar, resolver
│   ├── voice/                      # browser adapters and state machine
│   ├── infrastructure/db/          # schema, repositories, connection
│   ├── shared/                     # DTOs, Zod schemas, error codes
│   └── server/                     # composition root, startup helpers
├── drizzle/                        # committed migrations
├── scripts/                        # migrate, seed, reset (guarded)
├── tests/                          # unit, integration, e2e, fixtures
├── public/                         # local assets
├── Dockerfile
├── compose.yaml
├── .dockerignore
├── .gitignore
├── .env.example                    # optional only
├── package.json
├── package-lock.json
└── README.md
```

Keep the folder structure proportional to actual code; avoid empty abstraction layers. No secrets, actual customer data, generated database files, node_modules or build artifacts in Git.

## 6. Voice-to-action pipeline

1. User explicitly activates listening for a specific store/cart. Browser shows microphone permission and state.
2. Interim speech is displayed only. Each final utterance gets a stable command ID; retries reuse it. Deliberate repeat speech receives a new ID.
3. POST text and captured cart context to the command endpoint. Text input uses exactly the same endpoint and processing pipeline.
4. Normalize Unicode, punctuation, Hindi/English number words, units and aliases. Preserve original input for display; do not persist raw audio.
5. Parse ordered clauses to a discriminated union of typed action proposals. Exact grammar coverage and examples belong in VOICE_ENGINE.md.
6. Resolve product candidates using exact SKU/alias, explicit variant attributes, then fuzzy candidates. Fuzzy scores are heuristics; uncertain matches need clarification.
7. Validate and apply independently resolved cart actions in order; unresolved clauses remain visible and block checkout. Return per-clause outcomes, authoritative cart snapshot and version.
8. Render visual feedback and optionally speak a short confirmation. Pause recognition during TTS and resume only if the listening session remains active.

States: idle, requesting_permission, listening, processing, awaiting_clarification, speaking, stopped, error. A session token and captured cart ID prevent late results from affecting another cart. Serialize commands per cart; reject stale versions or refresh before retrying. Do not automatically reapply a conflicting command. On microphone/network error retain cart and offer text fallback.

### Provider contracts (illustrative TypeScript)

```ts
interface SpeechEvent {
  sessionId: string;
  utteranceId: string;
  text: string;
  final: boolean;
}
interface SpeechProvider {
  isSupported(): boolean;
  start(options: { locale: string; onEvent: (e: SpeechEvent) => void }): Promise<void>;
  stop(): void;
  dispose(): void;
}
interface ParserProvider {
  parse(text: string, context: Readonly<ParseContext>): Promise<ProposedAction[]>;
}
```

These are design contracts, not complete compilable code. Actual adapters also expose error/status callbacks and cleanup. ParseContext contains store, active cart, pending targets and catalogue references; optional future LLM providers return only schema-validated proposals through the same validator. No mandatory optional-AI integration in Round 2.

Actions include ADD_ITEM, SET_QUANTITY, INCREMENT_QUANTITY, REMOVE_ITEM, UNDO, RESOLVE_VARIANT, DISCARD_PENDING, PREPARE_CHECKOUT; P1 includes QUERY_BUSINESS and SWITCH_CART. Checkout speech prepares review, never directly commits a sale. A separate explicit confirmation action finalizes it. Undo reverses only the latest reversible cart action, never an invoice.

## 7. Universal catalogue and pricing

Business profiles are data, not separate applications. Every store has currency, locale, timezone and industry label; every variant has canonical ID, pricing unit, stock unit, rate, attributes and aliases. Barcode is nullable. Use the same resolver and price engine for all profiles.

| Dimension | Base stock unit | Example price unit | Demo |
|---|---|---|---|
| Count | piece | packet/piece (explicit variant conversion) | Maggi, samosa |
| Mass | gram | kilogram | Kaju Katli |
| Volume | millilitre | litre | Oil |
| Length | centimetre | metre | Fabric |

A packet variant can use count as its canonical unit and display packet; do not infer weight conversions for packaged products. Support only explicit, compatible conversions. Quantities are positive safe integers in canonical base units; reject fractional pieces, incompatible dimensions and unsupported precision. Monetary values use integer minor units and checked arithmetic (BigInt intermediates where needed). Rate is minor units per explicit pricing base quantity. Round each line half-up to currency minor units, then sum rounded lines. Return integer amounts via JSON, within safe bounds. Currency code and minor-unit scale are store configuration; INR is seeded, global payment/tax compliance is not implemented.

Example: Kaju Katli ₹1,000/kg = 100000 paise per 1000 g. 750 g costs 75000 paise = ₹750. A 500 g laddu line at ₹400/kg costs ₹200. Six samosas at ₹15 cost ₹90. Total ₹1,040.

Cart totals are server-calculated; checkout revalidates current stock and catalogue rates. If price changed after review, return conflict and require fresh review. Historical invoice line snapshots never change when catalogue changes. No dynamic jewellery rates, discount engine or production taxes in P0.

## 8. Persistence and transaction design

Logical entities: stores, products, product_variants, product_aliases, customers, carts, cart_items, invoices, invoice_items, payments, ledger_entries, inventory_movements and minimal voice_events. Add pending clarification and command receipt records (or equivalent structured persisted cart state) for restart/retry safety. DATABASE.md will define columns, foreign keys, indexes and migrations.

Enable foreign keys on each SQLite connection; use WAL and a bounded busy timeout. Use one persistent file under /app/data/store.db. Keep write transactions short and never await network or TTS inside a transaction. Store-scoped references must be validated, ideally enforced by composite foreign keys where practical. Use a single app instance for the prototype; SQLite is not a distributed multi-writer service.

### Checkout algorithm

- Accept store ID, cart ID, expected cart version, reviewed quote/version, payment selection, optional customer ID and idempotency key.
- In one write transaction, check existing idempotency receipt first; same key + same request returns original result, conflicting payload returns 409.
- Load active cart and verify scope, status, version, no pending items, valid quantity, price and stock. Reject empty cart.
- Calculate canonical total, validate payment choice and customer requirement for credit. Reject stale reviewed price; require re-confirmation.
- Insert invoice and immutable item snapshots; deduct stock conditionally and insert inventory movements; record payment or credit ledger entries; close cart; save idempotency result.
- Commit. On any failure roll back all writes; preserve cart and show actionable error. Unique invoice/cart constraint prevents duplicate checkout even with a different key.

Cash and externally confirmed digital payments require operator confirmation. QR display alone is not payment evidence. A credit sale records amount due, not cash received. Pending digital payment, if implemented, remains pending until explicit confirmation and is excluded from collected-payment totals. P0 can simply keep unconfirmed digital orders in review. Repayments are separate atomic payment and ledger operations; reject excess repayment. No real transfer of money is performed.

## 9. API contract

Versioned JSON endpoints under `/api/v1`. Server resolves and validates store/cart ownership within trusted local demo scope. No production authentication claim. Every mutation validates body, resource scope and current version where relevant. Standard error envelope: `{ error: { code, message, details? } }`. Use 400 malformed request, 404 missing resource, 409 state/idempotency conflict, 422 semantic validation, 503 recoverable busy/unavailable, 500 unexpected error with sanitized message.

| Method | Path | Purpose |
|---|---|---|
| GET | /health | Readiness: migrations + DB accessible |
| GET | /stores | Demo profiles |
| GET/POST | /stores/:storeId/carts | List/create carts |
| GET | /stores/:storeId/carts/:cartId | Authoritative cart snapshot |
| POST | /stores/:storeId/carts/:cartId/commands | Shared voice/text parser and execution |
| POST | /stores/:storeId/carts/:cartId/actions | Validated manual edit/clarification/undo |
| POST | /stores/:storeId/carts/:cartId/quote | Prepare review and quote |
| POST | /stores/:storeId/carts/:cartId/checkout | Explicit confirmation and atomic commit |
| GET/POST | /stores/:storeId/products | Catalogue list/create |
| PATCH | /stores/:storeId/variants/:variantId | Validated variant edit |
| POST | /stores/:storeId/variants/:variantId/stock-adjustments | Audited stock correction |
| GET/POST | /stores/:storeId/customers | Customer list/create |
| GET | /stores/:storeId/customers/:customerId/ledger | Credit and repayments |
| POST | /stores/:storeId/customers/:customerId/repayments | Record repayment |
| GET | /stores/:storeId/invoices | Transaction history |
| GET | /stores/:storeId/invoices/:invoiceId | Invoice detail |
| GET | /stores/:storeId/summary | Derived overview |
| POST | /stores/:storeId/query | P1 read-only business query |
| POST | /demo/reset | Local demo-only confirmed reset |

Example command body:

```json
{"commandId":"demo-command-001","source":"voice","expectedVersion":3,"text":"750 gram kaju katli aur chhe samose","locale":"hi-IN"}
```

Response includes `commandId`, `cartVersion`, `outcomes` (applied / ambiguous / rejected), `pendingClarifications`, `cart` with authoritative totals, and `feedback`. Persist successful command receipt and cart changes together. On duplicate same command return current cart snapshot with original outcomes rather than replaying actions. Manual edits invoke the same domain action service, not the NLP parser. Text demo buttons send actual text through commands, never hardcoded success results.

## 10. UI architecture

Default `/` is Live Counter. Keep client components around microphone, cart controls and interactive state; fetch authoritative snapshots through APIs. Other screens can use server-rendered reads through application services. Disable caching for mutable store data; refresh affected summaries after checkout. Navigation: Counter, Overview, Inventory, Customers & Books, Transactions, Settings; playground optional.

Counter layout prioritizes readable cart, running total, microphone, transcript and compact clarification cards. Explicit listening and payment status; keyboard/touch fallback; preserve draft after refresh. Active cart identity always visible. Use Verbl obsidian #101310, lime #C7F36B, off-white #F7F8F5; dark text on lime. Accessibility: semantic controls, focus indicators, live regions for status, reduced motion and responsive layout. Detailed components belong in DESIGN_SYSTEM.md.

## 11. Docker and zero-key startup

Target evaluator path: `git clone`, `cd verbl`, `docker compose up --build`, open `http://localhost:3000` in a tested Chrome/Edge browser. Plain `docker compose up` also builds on first run when no image exists. No .env or keys required. Compose maps host loopback port 3000 to container port 3000, mounts named volume at /app/data, sets DATABASE_PATH and DEMO_MODE=true, and healthchecks /api/v1/health. Bind Next.js standalone server to 0.0.0.0 within container, not host public interfaces.

Use multi-stage Dockerfile with identical Node/Debian family for dependencies/build/runtime. `npm ci` from lockfile; ensure native better-sqlite3 build tooling in build/deps stage if prebuilt binary unavailable. Next.js standalone output copies traced runtime files, public and .next/static. Include migration SQL, migration journal and executable migration/seed scripts explicitly; do not assume Next tracing includes them. Run migrations and idempotent seed before server starts using a tested entrypoint. Ensure runtime user owns writable volume directory; test fresh volume permissions. Run non-root where feasible. No DB connection or seeding during Next build; routes requiring DB are dynamic and initialized at runtime. Build and runtime SQLite driver ABI must match.

Illustrative Compose contract (Dockerfile and scripts to be implemented):

```yaml
services:
  app:
    build: .
    ports:
      - "127.0.0.1:3000:3000"
    environment:
      NODE_ENV: production
      HOSTNAME: 0.0.0.0
      PORT: 3000
      DATABASE_PATH: /app/data/store.db
      DEMO_MODE: "true"
    volumes:
      - verbl_data:/app/data
    healthcheck:
      test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:3000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
      interval: 15s
      timeout: 5s
      retries: 5
      start_period: 30s
volumes:
  verbl_data:
```

Restart must preserve records. `docker compose down` preserves named volume; `down -v` deletes it and must be documented as destructive. Seed only empty/uninitialized profiles with stable IDs; never reset on startup. Demo reset is explicit, local-only, confirmed, and scoped; clear active voice state and stale cart references. Optional hosted deployment requires HTTPS microphone access, persistent storage and access controls; do not expose an unauthenticated writable demo with real data.

## 12. Security, privacy and reliability

Prototype threat model: trusted local operator, accidental errors, malformed inputs, duplicate events and unreliable speech. It is not production-ready multi-tenant security. Validate lengths, enums, integer bounds and IDs; parameterize SQL; escape user content; enforce store boundaries; do not trust client totals. Restrict mutations to same-origin requests and reject unexpected Origin/Host where applicable. Avoid arbitrary SQL or arbitrary tool execution from spoken text. Future authentication/RBAC must precede public production use.

Do not retain raw audio by default. Log command ID, intent, outcome, latency and error category; redact customer names and financial details from operational logs; avoid full transcript persistence unless explicitly needed and consented. Inform users that browser speech may be processed by its provider. Use fictional demo seeds only. No secret keys committed. No stack traces exposed in UI. Confirm destructive reset and checkout separately.

## 13. Testing and observability

- Unit: normalized numbers, units, rounding, exact/fuzzy matching, context, correction and undo.
- Integration: real temporary SQLite with migrations, seed, store isolation, duplicate command/checkout, stock conflict, price changes, transaction rollback and repayment.
- E2E: text commands through actual API, clarification, checkout, print view, restart/persistence, responsive counter and mic-denied fallback. Mock speech events only for deterministic UI tests and label them as such.
- Live speech: separate real microphone trials, English/Hindi/Hinglish and noisy conditions; report browser/version, sample count, exact cart accuracy and failures.
- Measure processing latency from final transcript to cart response; separately measure speech-to-feedback and full order time including review. Log p50/p95 with sample count, not invented benchmarks.
- Release gate: PRD P0 passes, two industry profiles, genuine speech demo, text fallback, clean Docker startup and persistence. Target 100 automated cases if feasible; correctness before count.

## 14. Implementation sequence and stop gates

1. Scaffold pinned Next.js project, Docker and health endpoint; verify clean startup.
2. Add migrations, repositories and two seed profiles; verify persistence and isolation.
3. Build money/units, cart, stock, invoice and ledger services; pass deterministic integrity tests.
4. Add NLP, candidate resolver, pending clarifications and command receipts; test via text first.
5. Build counter and browser voice lifecycle; verify real microphone and fallback.
6. Add inventory, transactions, credit, print, overview and settings. Complete P0 release checks.
7. If gate passes, add P1 saved carts, alias learning, Ask Verbl and additional profiles; P2 only with spare time.
8. Fresh clone Docker verification, measured demo results, README and submission packaging.

Do not postpone Docker to final day. Do not generate the full app in a single uncontrolled agent task. Run targeted tests after each step and record actual results. Preserve time for submission before the reported November 30 deadline.

## 15. Round 3 and commercial extensibility

| Future capability | Extension point | Additional work required |
|---|---|---|
| Better STT / offline speech | SpeechProvider | Device/browser tests, model packaging, privacy and latency |
| Advanced language understanding | ParserProvider | Structured outputs, validation, cost and failure controls |
| PostgreSQL / Supabase | Repository ports | New migrations, transaction/isolation semantics, concurrency tests |
| Enterprise chains | Store-scoped domain | Authentication, RBAC, tenancy, multi-branch sync, auditing |
| POS/ERP integration | Application APIs | Authenticated adapters, external IDs, reconciliation |
| Self-checkout | Separate future client and roles | Trusted order verification, payment confirmation and fraud controls |
| Dynamic rates / taxes | Pricing policies | Jurisdiction-specific rules and compliance testing |

These are extension paths, not promises of drop-in migration. Voice alone cannot verify physical goods. Keep future interfaces minimal until real requirements justify them.

## 16. Decisions and unresolved verification

Chosen architecture: modular monolith, Node 22 baseline, SQLite/Drizzle, deterministic parser, server-authoritative cart, local loopback Docker and explicit confirmed checkout. These are engineering choices derived from the PRD, not official contest mandates. Dependency versions, browser speech quality, native driver build, standalone packaging, migrations and hosting have not been tested yet. No actual app code is delivered by this document. Official contest rubric, deadline/timezone and submission format remain to be verified against primary competition material. Brand trademark/domain availability remains outside this architecture work.

Next document: `DATABASE.md` — exact schema, constraints, indexes, seed strategy, transaction invariants and migration design.
