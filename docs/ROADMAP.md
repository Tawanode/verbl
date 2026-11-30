# Verbl — Implementation Roadmap & Delivery Plan

**Version:** 1.0 | **Stage:** Round 2 | **Status:** Planned, not executed

**Companion specifications:** PRD.md, ARCHITECTURE.md, DATABASE.md, VOICE_ENGINE.md, DESIGN_SYSTEM.md, USER_FLOWS.md, TESTING.md. Read these before implementing. AGENTS.md will govern coding-agent execution once created.

## 1. Delivery objective and constraints

Deliver a merchant-operated, voice-first commerce prototype with a real speech path, deterministic business engine, persistent records and two verified industry profiles (sweet shop and general store). One shared engine supports quantity, weight, volume and length pricing; no barcode requirement. Demonstrate natural multi-item commands, correction, ambiguity resolution, explicit checkout and automatic business synchronization. Text/manual fallback must share business validation with voice. Keep the product runnable without mandatory secrets or paid services. Browser speech may require internet; do not claim offline speech.

The prior planning PDF reports a deadline of Monday, 30 November 2026, 11:59 PM. Verify official timezone, rubric, repository visibility, video/deck requirements and portal before scheduling submission. Proposed dates below assume the reported deadline and IST; adjust according to actual time remaining and team capacity. Do not treat these estimates as promises or official rules.

## 2. Delivery priorities and critical path

P0 is a release blocker: startup, two profiles, persisted catalogue/cart, live voice and shared fallback, documented English/Hindi/Hinglish grammar, multi-item operations, corrections/undo, clarification, money/units, checkout, invoice, stock, customer credit/payment records, history and essential management views. Two profiles are mandatory even though additional profiles are P1. P1: additional profiles, saved multiple carts, Ask Verbl, explicit aliases, benchmark/playground. P2: split payment, CSV import, Punjabi experiments and extra shortcuts. No self-checkout, kiosks, order handoff, computer vision, scale integration, live gateway, production tax/accounting, enterprise tenancy or custom model training.

Critical path: workspace → Docker skeleton → migrations/seed → domain & transaction services → parser & command endpoint → counter & real speech → management workflows → P0 release gates → optional improvements → clean clone and submission. Tests travel with every milestone. Do not substitute screenshots, canned responses, fake waveforms, simulated microphone input or fabricated test output for functionality.

## 3. Proposed timebox

| Date (IST assumption) | Focus | Exit condition |
|---|---|---|
| 28 Nov | M0–M3: scaffold, database, business logic, parser | Both profiles seeded; deterministic text-to-cart and checkout tested; Docker boot works |
| 29 Nov | M4–M5: counter, live speech, all essential pages | P0 workflows complete, genuine mic test and fallback demonstrated |
| 30 Nov morning | M6: regression and limited P1 if green | G1–G4 pass; feature freeze by noon target |
| 30 Nov afternoon | M7: clean clone, evidence and assets | G5–G6 pass; final commit and honest demo/deck |
| 30 Nov evening | Submit; verify receipt | Aim to submit by 9 PM, conditional on official deadline verification |

These are aggressive targets for a short hackathon, not guaranteed delivery estimates. If behind, drop optional work immediately, use minimal accessible styling, and narrow supported grammar to documented tested cases without hiding unsupported input. Do not cut critical validation or represent an incomplete feature as passing.

## 4. M0 — Workspace and reproducible skeleton

**Depends on:** documentation and verified environment. Open the `verbl/` folder in Antigravity. Keep all eight planning files in `docs/`; put AGENTS.md at repository root. Confirm Git, Node 22, npm and Docker Compose are installed and functioning (`git --version`, `node --version`, `npm --version`, `docker version`, `docker compose version`). On Windows verify Docker Desktop engine is running and port 3000 free. Check official contest rules independently; record findings in README or a submission note. Initialize Git only if not already initialized; preserve existing files and inspect `git status` before scaffolding. If the scaffolder refuses nonempty folders, generate in a disposable sibling directory and copy only project scaffold files without overwriting docs or Git metadata. Use Next.js App Router, TypeScript, Tailwind and npm. Pin compatible versions, commit package-lock.json; install dependencies only when needed. Do not blindly upgrade packages or introduce mandatory external services.

Create Dockerfile, compose.yaml, .dockerignore, .gitignore, optional .env.example, README and `/api/v1/health`. Use Node 22 compatible runtime/build stages, standalone output, native SQLite driver compatibility, local assets and persistent named volume. Bind local evaluation port to loopback; no secrets. Build must not open a production database. Startup must initialize/migrate/seed runtime database safely once available. Establish typecheck, lint, build, unit/integration/e2e scripts aligned with TESTING.md. Verify `docker compose up --build`, open http://localhost:3000, check health endpoint, stop/restart. Never delete volumes to fix startup. Record commands and actual output. Commit: `chore: scaffold reproducible Verbl workspace`.

**Stop gate:** app and health endpoint boot cleanly without .env. If native packaging fails, fix before progressing.

## 5. M1 — Database, repositories and seed profiles

**Depends on:** M0. Implement Drizzle schema/migrations and repository interfaces from DATABASE.md, including store-scoped references, 19 specified tables, integer money/base quantities, constraints and indexes. Enable foreign keys on connections, configure SQLite safely, create disposable integration test databases. Implement explicit idempotent migration/seed/reset scripts; seed only missing demo records, do not overwrite edited catalogues or live stock. Use the documented 40 sample SKUs across sweet shop and grocery, including aliases and variant attributes. Keep database files, secrets and customer data out of Git. Ensure reset is guarded, explicit, scoped to demo data and unavailable for real records. Implement read endpoints for stores/catalogue and persisted draft retrieval, respecting architecture's API contracts.

**Exit checks:** schema migrates on empty DB; second seed does not duplicate; both catalogues available; store isolation and constraints verified; records survive container restart. Run relevant DB tests in TESTING.md. Commit: `feat: add persistent catalogue and database foundation`.

## 6. M2 — Deterministic commerce engine

**Depends on:** M1. Implement pure domain functions for unit normalization, checked integer arithmetic, currency precision and line rounding according to DATABASE.md. Implement server-authoritative cart versioning, stock checks, manual additions, quantity edits, removal, undo, historical prices and pending clarification support. Persist draft changes without deducting inventory. Build checkout quote and explicit confirmation services, invoice sequences and immutable line snapshots. Record only acknowledged cash/digital funds or customer credit; digital QR never proves settlement. Credit requires selected customer. Implement account-level repayment validation. Invoice, stock movement, payment/ledger and cart closure commit atomically; conditional stock updates and idempotency receipts prevent duplicate checkout. Handle stale cart/quote, invalid quantity, insufficient stock, competing orders and transaction rollback. No stock reservations in Round 2.

Expose typed API DTOs and Zod validation according to ARCHITECTURE.md, with actionable error codes. Build tests against real temporary SQLite; do not mock away transaction guarantees. Demonstrate a sweet-shop invoice: 750 g Kaju Katli + 500 g Motichoor Laddu + six samosas = 104,000 paise, with stock changing only after confirmation. Verify grocery variants and credit ledger. Commit: `feat: implement validated billing and atomic transactions`.

**Stop gate:** all relevant money/stock/checkout/rollback/idempotency tests pass. Incorrect committed totals or partial writes block progress.

## 7. M3 — Voice intelligence via text first

**Depends on:** M1–M2. Implement deterministic normalization for supported English, Hindi and Hinglish forms, ordered clause parsing, typed proposals, exact SKU/alias resolution, explicit variant attributes and fuzzy suggestions requiring confirmation. Implement context resolution, persistent pending clarification, corrections, increment versus set, remove, undo, discard pending, prepare checkout. Unknown or ambiguous products cannot become charged lines without confirmation. Multi-clause input applies independently resolved actions in order; unresolved clauses block checkout. Use stable command IDs for retries and cart version checks; intentional repeats use new IDs. Never directly mutate records from parser; use shared application services. Implement command endpoint and per-clause outcome DTO, authoritative cart snapshot and new version. Keep P1 query/cart switching out until P0 passes.

Run the 40 voice acceptance fixtures and relevant additional tests from TESTING.md. Test text inputs in both profiles, including `Do Good Day`, `Pachaas wala`, Hindi script, mixed units and contextual correction. Record unsupported grammar honestly. Commit: `feat: add contextual voice command intelligence`.

**Exit gate:** text-to-cart works through the real API and database; ambiguity blocks checkout; duplicate command retry cannot double-add; parser tests pass.

## 8. M4 — Counter UI and real speech adapter

**Depends on:** M3. Implement DESIGN_SYSTEM.md and UF-01–04/06–07/13. Counter-first launch, profile selector, persistent cart, live total, explicit mic controls, transcript, clarification cards, manual catalogue input, undo and text fallback. Use Obsidian/Electric Lime/light surfaces and local font fallbacks; prioritize readable amounts and touch controls. Build speech provider using Web Speech API and session state machine from VOICE_ENGINE.md. Interim transcripts display only; final events use stable IDs. Prevent late events after stop or profile switch, serialize commands and isolate speech synthesis feedback. Bounded restart attempts, visible mic failure, supported language settings and stop controls. Never auto-start mic on refresh. Show actual state; no fake audio activity. Ensure text commands use the identical API. Build checkout review, payment acknowledgement/customer credit selection, explicit confirmation and receipt link; stop listening during final review. Retain draft on failure.

Test genuine microphone on supported Chrome/Edge environment early, not only at final demo. Verify unsupported browser/permission denial and network failure fallback. Run browser tests for both profiles and basic keyboard/touch access. Commit: `feat: deliver live voice counter and checkout`.

## 9. M5 — Essential business pages and complete P0

**Depends on:** M2–M4. Build inventory with searchable products/variants, aliases, stock and validated edits; customer credit view, repayments and balance validation; transaction history and print-ready invoice route; overview based on real stored metrics; settings for profile/language/voice and guarded demo reset. Follow USER_FLOWS.md and route map. No fake dashboard numbers; seed fixtures clearly labeled. Read from authoritative server data; refresh after mutations. Browser printing must never create another invoice. Responsive at 360/390, 768/1024, 1280/1440 widths; prioritize all essential actions reachable without clipping. Verify accessibility, focus, contrast, status labels and reduced motion. Keep optional navigation absent or clearly future-only. Run G1–G4 from TESTING.md. Commit: `feat: complete inventory books and merchant workflows`.

## 10. M6 — Differentiators only after P0 gates pass

Order recommended by value/effort (proposed, adjust to remaining time): Ask Verbl read-only database queries; merchant-confirmed alias learning; saved multiple customer carts; judge playground and benchmark; additional industry seed profiles. Each must use existing services and validation; no hardcoded data or demo-specific mutation paths. Saved carts require explicit active-cart context and stop/cleanup of microphone on switch. Benchmark records actual timings and method; playback/demo input must be identified as text, not real microphone. P2 only if all gates and submission buffer are safe. Stop new features at noon on Nov 30 target; earlier if P0 or packaging slips. Re-run affected tests after each addition. Commit separately per capability. Disable unfinished optional routes before release.

## 11. Antigravity execution protocol

Give one milestone per task, not a prompt to build the whole app. Each task prompt references exact companion sections, allowed file/module scope, required acceptance tests and prohibited changes. Ask agent to inspect current code/docs, identify contradictions before editing, implement smallest coherent change, run tests and report actual commands/results. Human reviewer checks diff, runs key workflows and commits only after verification. Do not trust agent claims without logs; do not automatically accept destructive commands, broad dependency upgrades, secret requests or mass rewrites. If a spec conflicts, document discrepancy and resolve explicitly before coding dependent work.

Reusable task prompt:

```text
Implement milestone M[number] in docs/ROADMAP.md only.
Read docs/PRD.md, docs/ARCHITECTURE.md, relevant domain/UI specs, docs/TESTING.md and root AGENTS.md if present.
Inspect existing repository and identify any conflicting requirements first.
Preserve previous working behavior. Do not implement P1/P2 or self-checkout unless this milestone explicitly permits it and P0 gates passed.
Use the documented stack, routes, schema, and shared business services. No mandatory API keys, fabricated UI data or test claims.
Implement tests alongside code; run relevant test commands, typecheck, lint and build when applicable.
Return files changed, test IDs/commands and actual outcomes, manual checks remaining, defects and proposed commit message. Stop at the milestone gate.
```

## 12. Git and issue management

Use small feature commits; keep main runnable. Work on short-lived branches if multiple contributors; merge only reviewed passing changes. Never commit .env, SQLite files, personal recordings, customer info, generated build artifacts or node_modules. Commit package lock and migrations. Suggested sequence: scaffold → DB → domain → parser → counter → management → optional features → release fixes → docs/evidence. Use `git status`, `git diff`, and test output before commit. Review public repository for secrets before publishing; no actual client data. Track tasks with milestone ID, priority, dependency, owner, acceptance test IDs, status (not started/in progress/blocked/verified), commit SHA, evidence and open defect. Mark verified only on actual success. No fabricated pass count. Keep final release tag/commit stable; if changed, rerun relevant gates.

## 13. M7 — Release verification and evidence

Follow TESTING.md sections 8–13. G1: install/typecheck/lint/build. G2: deterministic domain/parser/DB/API correctness. G3: complete P0 UI in both profiles. G4: real speech and fallback. G5: fresh clone, plain `docker compose up`, restart persistence, no required keys, health, README verified. G6: evidence and submission. Record pass/fail/skipped separately and do not treat skipped P0 as a pass. Use independent evaluator if possible. Test fresh Compose project and distinct port where needed. Do not use `down -v` except explicitly disposable environments. Test internet loss after startup: local text path works; speech may fail. Hosting optional only if stable HTTPS, persistence and access controls verified; avoid public writable real data.

Collect actual timed comparison for matched orders under comparable conditions, including corrections/review, sample size, errors and limitations. Proposed manual speech trials: three speakers, two environments, two profiles, 60 trials if feasible. Report actual completed sample, not target. Aim for 50% improvement but do not assert without evidence. Record test command output and commit hash, device/browser, speech trials, Docker outcome, open defects and release decision. If a critical/high P0 defect remains, prioritize remediation and disclose unresolved limitations honestly.

## 14. Submission packaging and demo

README: one-sentence value proposition; features verified and limitations; architecture diagram; prerequisites; exact clone/start instructions and local URL; no mandatory keys; speech browser and permission caveats; text fallback; both demo profiles and commands; safe reset/persistence warning; test commands and actual results; demo/deck links if available. No production or fully offline claims.

Proposed video (<3 min, confirm official rule): 0:00–0:20 problem; 0:20–0:55 genuine sweet-shop speech; 0:55–1:15 correction; 1:15–1:40 explicit checkout and actual inventory/invoice change; 1:40–2:10 grocery ambiguity and variant resolution; 2:10–2:30 credit/fallback or verified optional assistant; 2:30–2:55 actual evidence and vision. Use fictional seed catalogue; label operator-confirmed payment, not gateway. No simulated speech presented as live. Record final release build, not mockup. Future self-checkout only in vision.

Pitch PDF: problem and user pain, voice-first solution, cross-industry applicability, real demo/evidence, technical resilience and zero-key setup, market/launch strategy, future verified-order self-checkout. Market size claims require credible sourcing. Verify official deck format and video visibility. Check public repo access from signed-out browser if required, link permissions, fresh clone, deadline/timezone, portal fields and submission receipt. Aim for 9 PM IST submission only if compatible with official deadline. Preserve final hours for failures, upload and portal issues.

## 15. Round 3 and commercial roadmap

Only after Round 2: evaluate actual speech error patterns and latency; improve speech providers and language packs; pilot with merchants and consent; strengthen authentication, authorization, audit and secure deployment; migrate database if real concurrency demands it; improve pricing/tax rules and POS/ERP adapters. Later self-checkout requires trusted order verification, payment reconciliation, separate customer roles and physical product validation; voice alone cannot prove goods carried. Hardware/vision/scales are future projects, not Round 2 commitments.

## 16. Initial milestone tracker and limitations

| Milestone | Status | Evidence |
|---|---|---|
| M0 Workspace | NOT STARTED | Pending |
| M1 Database | NOT STARTED | Pending |
| M2 Business engine | NOT STARTED | Pending |
| M3 Intelligence | NOT STARTED | Pending |
| M4 Counter and speech | NOT STARTED | Pending |
| M5 P0 pages | NOT STARTED | Pending |
| M6 Optional differentiators | BLOCKED ON P0 | Pending |
| M7 Release | NOT STARTED | Pending |

The roadmap assumes a fresh repo because no working implementation is confirmed. Timeboxes, feature cutoff and optional ordering are proposed engineering decisions; no team size or available hours confirmed. Seven prior specifications define requirements but no implementation tests have been run. Dependency compatibility, live speech, official competition rules, brand clearance and actual performance remain unverified. If time or rules differ, update roadmap explicitly without silently weakening acceptance requirements.

**Next document:** root `AGENTS.md` — mandatory coding-agent workflow, scope constraints, architecture guardrails, commands, testing evidence and change-control policy.

---

## 17. Release candidate completion status (M7.3 — Round 2)

| Milestone | Scope summary | Status |
|---|---|---|
| M0 Workspace & Docker | Next.js 16 App Router, TypeScript, SQLite driver, `/api/v1/health`, zero-key `docker-compose.yml` | Verified |
| M1 Database & Seed Profiles | Drizzle SQLite migrations (`drizzle/`), store isolation, 40 active SKUs across `sweets` and `grocery` | Verified |
| M2 Commerce Engine | Integer minor currency arithmetic, canonical units, atomic transactional checkout, credit ledger & repayments | Verified |
| M3–M4 Language Engine & Live Counter | Deterministic EN/HI/HG billing parser, phonetic/fractional recovery, Browser Speech + optional Faster Whisper, text & manual fallbacks | Verified |
| M5 Management Workspaces | `/overview`, `/inventory`, `/customers`, `/transactions`, `/settings` backed by SQLite | Verified |
| M6 Conversational Billing & Judge Guide | Read-only cart queries, draft Undo, print/new-bill guards, `/guide` scenarios & isolated `playground-` cart | Verified |
| M7.1–M7.2.13 Voice Checkout & UX Polish | Multilingual voice checkout (Cash/Digital/Credit + customer creation), universal implicit orders, `F8` toggle, silent checkout, default `COUNT` qty `1`, minimal variant clarification | Verified |
| M7.3 Safety Audit & Release Engineering | Provenance-gated interim recovery (`Confirm & run` / `Dismiss`, zero auto-execution, provenance preserved, stale-proposal invalidation on store/cart/checkout change + mic stop, no duplicate on late finalized), negative-instruction safety, checkout financial-guard intact, repository hygiene cleanup, fresh isolated Docker verification | Verified on M7.3 release candidate (not committed/pushed); physical microphone after M7.3 unverified |

**Notes & honest uncertainty:** Official hackathon portal rules and external AI-coding policy URLs have not been independently verified against external web sources. Browser Web Speech recognition depends on physical microphone hardware, background shop noise, single selected recognition locale per session (`en-IN` or `hi-IN`), and browser-vendor speech services. Digital/UPI settlement records operator-confirmed receipt only (no bank/gateway verification).
