# AGENTS.md — Verbl engineering instructions

Version 1.0 | Round 2 prototype | 28 November 2026

## 1. Mission and scope
Verbl (wordmark `verbl.`; tagline **Words into action.**) is a global voice-first commerce operating system. Build a real merchant-operated prototype for barcode-limited or manual billing workflows. Sweet shop and grocery are the two mandatory demonstration profiles, using the same engine. Hindi, English and Hinglish are the initial documented command languages, not the limit of the future market. Optimize for correctness, reproducibility and merchant usability over feature count.

Do not implement self-checkout, kiosks, order handoff, computer vision, smart scales, custom hardware, payment gateways, full accounting, production tax compliance, enterprise multi-branch administration, subscriptions, or mandatory cloud AI in Round 2. Do not claim the prototype is production-ready. P1 features (Ask Verbl, adaptive aliases, multiple carts, playground/benchmark, additional profiles) require P0 gates to pass; P2 only if time permits.

## 2. Required reading and authority
Before editing, inspect the repository, current branch, git status, existing implementation and relevant tests. Read these files in order for the initial task; reread affected specifications for subsequent tasks:

1. `docs/PRD.md` — scope, priorities and acceptance criteria.
2. `docs/ARCHITECTURE.md` — technology, boundaries, API and deployment.
3. `docs/DATABASE.md` — persistence, schema and transaction invariants.
4. `docs/VOICE_ENGINE.md` — grammar, typed actions and session lifecycle.
5. `docs/DESIGN_SYSTEM.md` — tokens, components and responsive behavior.
6. `docs/USER_FLOWS.md` — interaction contracts and recovery.
7. `docs/TESTING.md` — test fixtures, release gates and evidence.
8. `docs/ROADMAP.md` — milestone order and stop conditions.

The PRD governs scope. The specialized documents govern their respective implementation details. ROADMAP governs order, not permission to override requirements. If documents conflict, identify exact sections and propose the smallest resolution. Do not silently rewrite specifications, broaden scope or waive financial safeguards. Explicit user decisions may revise the baseline; record consequential approved changes in the affected documents. If a conflict blocks a task, report it and continue independent safe work where possible.

## 3. Execution protocol
- Work on the assigned milestone only. First summarize current state, dependencies, intended files, tests and acceptance gate.
- Inspect before generating; reuse existing components and services. Do not recreate an existing project, erase files, overwrite unrelated edits or introduce a second architecture.
- Implement a thin end-to-end path before expanding. Make small reviewable changes; tests belong with code.
- Run relevant checks and inspect outputs. Fix regressions within the assigned scope; report anything not executed.
- Stop at the milestone gate. Do not start the next milestone automatically. Never mark a milestone complete solely because code exists.
- Keep a concise record of actual progress, blockers and deviations. No fabricated screenshots, benchmarks, test results or success messages.

## 4. Technology and module boundaries
Use Node.js 22, Next.js App Router, React, strict TypeScript, Tailwind CSS, selected shadcn/ui components, Lucide, SQLite with better-sqlite3, Drizzle ORM and versioned migrations, Zod, Fuse.js, browser SpeechRecognition/speechSynthesis, Vitest, Playwright, npm lockfile and Docker Compose. Use compatible stable versions and verify native modules in the actual container. Zustand only when shared UI state warrants it; additional libraries only when justified. Do not install alternative stacks, external databases, Python services, queues or microservices without approval. No mandatory API keys, CDN fonts or runtime external assets.

Respect `ARCHITECTURE.md` folder layout: `src/app`, `components`, `features`, `domain`, `application`, `intelligence`, `voice`, `infrastructure/db`, `shared`, `server`; `drizzle`, `scripts`, `tests`, `public`. Do not create empty abstraction layers. UI/API call application services; domain is framework-independent; infrastructure implements repository ports. Native database modules are server-only and use Node runtime, never Edge. UI, parser and speech adapters cannot directly write financial records. Route handlers validate inputs and map errors rather than duplicate business rules. Reuse the documented `/api/v1/` contracts and error shapes; do not invent parallel endpoints.

## 5. Code quality
Use explicit typed DTOs, discriminated unions for actions, runtime validation at trust boundaries and clear names. Avoid `any`, unsafe casts, blanket lint suppression, swallowed exceptions and redundant state. Prefer small pure functions for normalization, conversion and pricing. Keep authoritative state on the server; render returned snapshots rather than independently calculating final invoices. Make asynchronous states explicit; disable duplicate submissions without relying on the UI alone. Avoid global mutable state for active store/cart context. Keep changes proportional to prototype needs.

## 6. Database and financial invariants (non-negotiable)
Implement the schema, keys, indexes, migrations and transaction algorithms in DATABASE.md. Enable SQLite foreign keys per connection. Scope every catalogue, cart, customer, invoice and ledger operation to the correct store; validate relationships server-side. Use fixed-rate pricing and canonical integer quantity units (piece, gram, millilitre, centimetre); support declared compatible units only. Use checked integer minor currency arithmetic, documented rounding and safe range validation. Never trust a client price or total. Historical invoice line prices and attributes must be immutable snapshots.

Cart changes do not deduct stock or create financial entries. No stock reservations in Round 2. Revalidate price, stock, cart version, pending clarifications and payment/customer information at checkout. Require explicit sale confirmation against the current quote; stale quotes require fresh review. Save invoice, invoice items, stock movements, payment/credit, cart closure and operation receipt in one atomic transaction. On any failure roll back all changes. Prevent negative stock, duplicate invoice per cart, duplicate command or checkout retry, and excessive credit repayment. Identical retry IDs must recover the original outcome; reject reuse with a different payload according to the specified contract. Do not delete completed invoices through undo.

Cash/digital payment records represent operator-confirmed receipt, not gateway verification. A QR or payment screen is never proof of payment. Credit requires an identified customer; repayments are account-level and cannot exceed the outstanding balance. No fictional financial data outside explicitly labelled demo seeds. Use reversible cart action history and append-only business records as specified.

## 7. Voice intelligence and trust
Follow VOICE_ENGINE.md. Separate capture, speech provider, normalizer, parser, catalogue resolver, context, validation and execution. Default parser is deterministic TypeScript; optional future AI can propose typed actions only. Never use an LLM to invent prices, quantities, product identities or financial outcomes.

- Start microphone only on explicit operator action. Show real lifecycle state and allow stop; keep mic off on refresh and after switching context until intentionally restarted.
- Interim transcripts are display-only. Final events have stable command IDs. Serialize per cart; bind session/store/cart context and reject stale events. Deliberate repetitions use new IDs.
- Use the same command pipeline for real speech, text fallback and playground examples; no hardcoded demo mutations.
- Normalize supported Hindi/English/Hinglish expressions and units, preserve original text for display, parse ordered clauses. Independently resolved clauses may apply; unresolved clauses remain visible and block checkout.
- Exact unambiguous product matches may proceed after validation. Fuzzy candidates and ambiguous variants require explicit confirmation. Never silently choose the cheapest, most popular or nearest SKU. Unknown products need authorized catalogue resolution or discard, never invented prices.
- Contextual references must resolve to a single target. Undo reverses only the latest reversible cart action. `PREPARE_CHECKOUT` opens review, not a financial commit. Use documented action names and schemas.
- Pause recognition during TTS, guard stale callbacks, bound restart attempts and clean up on unmount. Retain cart on speech failure and provide text/manual controls. Do not claim perfect noise filtering, arbitrary language comprehension or fully offline speech.

Browser recognition may depend on vendor network services. Do not upload raw audio to Verbl's server or persist it. Minimize transcript telemetry and avoid personal details by default.

## 8. Design and interaction
Follow DESIGN_SYSTEM.md and USER_FLOWS.md. Use light-first workspace, obsidian `#101310`, electric lime `#C7F36B`, off-white `#F7F8F5`, white surfaces, semantic success/warning/error tokens; Geist or approved fallback and appropriate Devanagari coverage. Keep navigation, cart and voice panel consistent. Desktop counter is primary; tablet and mobile must retain essential actions. Use real server data and actual speech status. Decorative waveforms must not pretend to measure audio. No fake metrics, generic dashboard bloat, excessive gradients or unrelated redesigns.

Default route is the live counter with seeded profile, no login or onboarding gate for local demo. Clearly show active store/cart, unresolved items, editable quantity, rate, total and review action. Provide text and manual fallback, accessible labels, visible focus, keyboard operation, adequate contrast, touch targets, reduced motion and clear loading/empty/error states. Preserve cart on navigation and refresh. Stop listening during profile change or checkout as documented. Printing uses committed invoice snapshots and must not rebill. Demo reset requires explicit confirmation and must affect only demo data.

## 9. Security, privacy and local-demo limits
Treat the prototype as trusted local evaluation, not a secure public multi-tenant application. Store scoping is mandatory but not a substitute for authentication. Do not expose real customer records, raw audio, secrets or private logs. Validate IDs, enums, numeric ranges, text lengths and API payloads with Zod; use parameterized queries through repositories. Return safe errors, not stack traces or database paths. Do not add analytics trackers or external uploads. Document browser vendor speech processing caveats. Do not deploy an unauthenticated writable instance to the public internet without a deliberate safe demo strategy and approval. Use fictional data only in evaluation. Keep reset guarded; never run destructive migrations, volume deletion or reset against unknown data.

## 10. Tests and evidence
Follow TESTING.md, including voice and database fixture IDs. Automated parser tests are not real speech tests. Use isolated temporary SQLite databases and real migrations for integration tests. Test pricing, quantity conversions, variant ambiguity, corrections, stale versions, retry identity, rollback, competing stock, credit balance, store isolation and persistence. Exercise both demo profiles with browser tests. Mock the speech provider only for deterministic lifecycle tests; separately verify actual microphone input on supported browsers, permission denial, feedback isolation and fallback. Test keyboard, touch and responsive layouts.

Use scripts established in M0 for lint, typecheck, unit/integration, E2E and build. Typical commands (use actual package scripts): `npm ci`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:e2e`, `npm run build`. Do not claim a script passed if it does not exist. Do not remove tests, weaken assertions or skip critical cases to make a build green. Report command, exit status, relevant counts and failures. Manual checks remain pending until actually performed. Benchmarks must include methodology, sample size, environment and measured values; targets are not results.

## 11. Docker and repository hygiene
Use the documented `Dockerfile` and `compose.yaml`, persistent named SQLite volume, reproducible npm lockfile and pinned tested runtime. Default startup must work with no `.env` and no paid API keys. Initialize migrations and seed data safely and idempotently without overwriting existing records. Verify `docker compose up --build`, documented local URL and health endpoint, restart persistence and clean-clone startup. Initial image/dependency download may require internet; speech may require internet even after installation. Test reset only against disposable demo storage. Never run `docker compose down -v` against valuable data.

Do not commit node_modules, build artifacts, databases/WAL files, secrets, local environment files, personal data or raw audio. Keep `.env.example` optional. Respect existing uncommitted changes. Do not force-push, reset history, delete branches, publish repository or push remotely without user authorization. Suggest conventional milestone commit messages; commit only when authorized. Keep README accurate and reproduce setup on a clean checkout before release.

## 12. Milestone gates
| Milestone | Required outcome before progression |
|---|---|
| M0 | Reproducible skeleton, health endpoint, lint/typecheck/build and zero-key Docker startup |
| M1 | Versioned migrations, scoped repositories, 40 seeded SKUs across two profiles, persistence |
| M2 | Validated pricing/cart/checkout/credit with atomic transactions and financial tests |
| M3 | Shared text command pipeline, grammar, context, ambiguity and regression tests |
| M4 | Genuine microphone integration, counter, fallback and complete checkout |
| M5 | Essential inventory, books, transactions, overview and settings; P0 gates pass |
| M6 | Selected P1 only, isolated regression verification; skip if time is insufficient |
| M7 | Release gates, actual evidence, fresh Docker check, README, video/deck and submission checks |

ROADMAP.md contains detailed acceptance criteria. P0 failure stops optional development. Proposed feature freeze is November 30 noon, submission target 9 PM IST, subject to actual capacity and verified competition rules. Do not sacrifice core safety for a deadline. Do not submit or publish externally without authorization.

## 13. Completion report template
For every task, return:
- Milestone and scope completed; explicit exclusions.
- Files created/modified, with a concise rationale.
- Actual commands run, exit codes and test pass/fail counts.
- Acceptance gate: PASS, FAIL or NOT VERIFIED, with evidence.
- Remaining manual checks, blockers, limitations and specification conflicts.
- Suggested conventional commit message and next milestone (do not begin it).

## 14. Initial task
When asked to start development, implement M0 only from ROADMAP.md. Inspect the existing workspace and preserve all documents. Verify Node/npm, Git and Docker availability; initialize the existing root rather than nesting another `verbl` folder. Scaffold the documented Next.js stack, minimum branded shell, health endpoint, package scripts, Docker configuration, ignore files and README. Run checks and report missing tools honestly. Do not implement the schema, parser or full UI in M0.

## 15. Known limitations and change control
The official hackathon rubric and deadline have not been independently verified. The selected dependencies, speech accuracy, Docker compatibility and performance are proposed until tested. This file is a governance specification, not a claim that implementation has started. Future customer self-checkout requires verified order/product handoff, security and payment verification; it remains out of scope. Update this file only for approved changes to engineering policy. Do not turn temporary workarounds into permanent instructions without documenting the reason.
