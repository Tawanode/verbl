# Verbl — Testing & Release Acceptance Specification

**Version:** 1.0 | **Date:** 28 November 2026 | **Release:** Round 2 prototype

**Status:** Planned tests; no application implementation or test execution is represented by this document.

**Companion documents:** PRD.md, ARCHITECTURE.md, DATABASE.md, VOICE_ENGINE.md, DESIGN_SYSTEM.md, USER_FLOWS.md (all v1.0). The PRD governs scope. The test suite must not silently alter business rules to make tests pass.

## 1. Quality strategy and scope

Prove that a merchant can turn natural speech into correct, reviewed transactions in two independent business profiles (sweet shop and grocery). Financial safety outranks speed or feature count. P0 failures block release; P1 features may be removed or disabled if unreliable. Self-checkout, computer vision, smart scales, full accounting and live payment gateways are not Round 2 acceptance targets. No fabricated test results or hardcoded demo success.

Testing layers: pure domain and parser unit tests (Vitest), real temporary SQLite integration tests using production migrations/repositories, HTTP contract tests, Playwright browser workflows, real microphone trials, and a clean Docker smoke test. Mock speech events to test lifecycle, not to claim speech recognition accuracy. Test data is fictional; do not send real customer details to external speech services.

## 2. Test infrastructure

Suggested repository structure (consistent with ARCHITECTURE.md):

```text
tests/
  unit/              # normalization, parsing, pricing, resolver
  integration/       # SQLite, application services, HTTP contracts
  e2e/               # Playwright workflows and injected speech events
  fixtures/          # stable catalogue references, expected actions
  manual/            # microphone, device and merchant trial checklists
  evidence/          # sanitized reports, measurements, release record
```

Provide npm scripts `test`, `test:unit`, `test:integration`, `test:e2e`, `typecheck`, `lint`, and `build`; their exact implementation is a scaffolding task. `npm test` should run deterministic suites once without watch mode. Commit lockfile. Use test-specific DATABASE_PATH in temporary directories; never run destructive tests against the app volume. Use a new seeded database per independent integration case, a fixed clock for date-sensitive tests, and explicit store/cart IDs. Use real separate connections for concurrency tests. Close connections and delete temporary files after tests. Playwright uses an isolated server/port and database, with deterministic injected speech provider; reset between tests. Use stable accessible selectors rather than CSS implementation details. Keep failed screenshots/traces only with synthetic data.

## 3. Fixture baseline and assertions

Use the 40 planned SKUs from DATABASE.md section 11. IDs S01–S20 and G01–G20 are fixture aliases for stable variant IDs, not assumptions about physical primary key format. Rates are fictional. Fresh profiles have empty carts, no sales, zero customer balance; seed a separate fictional Ramesh for each store for credit scenarios. Assert exact canonical quantities, variant IDs, integer minor-unit line totals, cart version, pending states, payment and inventory changes. Assert no unexpected writes. Use distinct command/operation keys unless testing retries. Repeat seed must not overwrite operator edits. Do not rely on a test's execution order; sequential scenarios set their own preconditions.

Reference basket: S01 750g (75000 paise), S02 500g (20000 paise), S03 six pieces (9000 paise) = 104000 paise. Stock after confirmed sale: S01 9250g, S02 14500g, S03 94 pieces. Draft addition does not change stock. Grocery: G03 two ₹50 packets + G07 one litre oil = 26000 paise.

## 4. Voice engine regression matrix (40 cases)

Retain the original IDs and expectations from VOICE_ENGINE.md section 12. V-T38–40 are P1. Test text and injected finalized speech against the same command service; actual microphone trials are separate.

| ID | Input / condition | Expected result |
|---|---|---|
| V-T01 | ek kilo kaju katli | S01 1000g, ₹1000 |
| V-T02 | adha kilo motichoor laddu | S02 500g, ₹200 |
| V-T03 | 750 gram kaju katli aur chhe samose | S01 750g and S03 6, ₹840 |
| V-T04 | one and a half litres lassi | S19 1500mL, ₹150; no conjunction split |
| V-T05 | आधा किलो मोतीचूर लड्डू | S02 500g |
| V-T06 | ७५० ग्राम काजू कतली | S01 750g |
| V-T07 | paav kilo jalebi | S06 250g, ₹75 |
| V-T08 | dhai kilo chawal | G06 2500g, ₹300 |
| V-T09 | do Good Day das wale | G01 2, ₹20 |
| V-T10 | do Good Day | one open ambiguity; no billed SKU |
| V-T11 | following V-T10: pachaas wala | G03 2, ₹100; pending resolved |
| V-T12 | Good Day and Maggi both pending; generic variant reply compatible with multiple targets | clarify target, no arbitrary mutation |
| V-T13 | G04 quantity 3; Maggi teen nahi chaar kar do | G04 quantity 4, ₹56 |
| V-T14 | G04 and G05 both in cart; Maggi chaar kar do | ambiguous target |
| V-T15 | S03 quantity 4; do samose aur daal do | S03 quantity 6 |
| V-T16 | S03 quantity 6; samose chaar kar do | S03 quantity 4 |
| V-T17 | G07 in cart; oil hatao | remove G07 only |
| V-T18 | immediately undo V-T17 | restore G07 prior quantity |
| V-T19 | unknown product with spoken price | pending unknown, no invented product or price |
| V-T20 | 500 gram samosa | incompatible dimension, no addition |
| V-T21 | half packet Good Day das wale | invalid fractional count |
| V-T22 | zero kilo chawal / negative quantity | reject |
| V-T23 | 0.0001 kg rice | unrepresentable base quantity; reject |
| V-T24 | do Good Day pachaas wale aur ek litre tel | G03 2 + G07 1000mL, ₹260 |
| V-T25 | one valid clause plus unknown product | valid addition plus pending; checkout blocked |
| V-T26 | same command ID/body retried | no duplicate; original outcomes + current cart |
| V-T27 | identical text with fresh command ID | legitimate second addition |
| V-T28 | same command ID/different text | 409 conflict |
| V-T29 | stale expectedVersion | 409; no automatic replay |
| V-T30 | bill banao with resolved nonempty cart | review only; no invoice or stock change |
| V-T31 | bill banao with pending item | review blocked with explanation |
| V-T32 | interim transcript repeated | no mutation until final |
| V-T33 | permission denied or unsupported browser | text path remains operational |
| V-T34 | TTS output contains valid product names | no self-captured additions |
| V-T35 | recognition callback after cart switch | no mutation of new cart; reconcile submitted original request |
| V-T36 | browser reload with pending clarification | pending restored, mic inactive |
| V-T37 | stock insufficient / variant disabled after parsing | validate again, no silent substitute |
| V-T38 | P1 confirmed alias survives restart | exact scoped match; collision clarifies |
| V-T39 | P1 today's sales query | actual database summary; no mutation |
| V-T40 | P1 customer name shared by multiple customers | clarification, no unrelated balance disclosure |

## 5. Database regression matrix (26 cases)

Retain DATABASE.md section 13 IDs; use real SQLite for every persistence assertion. DB17 may create two carts directly in test setup even if the P1 multi-cart UI is not exposed. DB25 applies to digital payment review, with QR UI only if implemented.

| ID | Test | Expected |
|---|---|---|
| DB01 | Fresh migration/seed twice | Two profiles, 40 variants, no duplicate rows or movements |
| DB02 | Reference variant from another store | Composite FK or service rejects; no mutation |
| DB03 | 750g Kaju + 500g Laddu + 6 Samosas | 104000 paise |
| DB04 | 333g at 100 paise/1000g; 500g at same rate | 33 and 50 paise; additionally 5g at same rate rounds 0.5 to 1 |
| DB05 | Fractional piece, incompatible unit, negative qty, overflow | Rejected |
| DB06 | Add cart item then restart | Draft persists; stock unchanged |
| DB07 | Generic Good Day | Pending clarification persists and blocks checkout |
| DB08 | Retry same command ID; repeat with new ID | First not duplicated; second legitimate addition |
| DB09 | Stale cart version / wrong active cart | Conflict, no unintended mutation |
| DB10 | Undo last mixed action group | Prior cart/pending state restored |
| DB11 | Change catalogue rate after quote | Checkout conflicts; fresh review required |
| DB12 | Cash/digital checkout | Invoice, items, movements, confirmed payment and closed cart committed |
| DB13 | Credit checkout without customer | Rejected; with customer creates credit, no cash receipt |
| DB14 | Retry checkout same key / changed payload | Original invoice / conflict respectively |
| DB15 | Second key on checked-out cart | No second invoice or stock deduction |
| DB16 | Inject failure after invoice/stock/payment writes | Entire transaction rolled back; draft preserved |
| DB17 | Two carts competing for remaining stock | Only feasible checkout succeeds; no negative balance |
| DB18 | Catalogue edit after invoice | Historical snapshot unchanged |
| DB19 | Partial, exact and excessive repayment | Correct account balance; excess rejected |
| DB20 | Duplicate repayment / adjustment | No duplicate movement or ledger entry |
| DB21 | Stock reconciliation | Cached stock equals movement sum |
| DB22 | Daily summary near midnight | Correct store-local business date; no duplicate joins |
| DB23 | Store-scoped demo reset | Other stores unchanged, seed restored only for target |
| DB24 | Restart Docker without deleting volume | Committed invoices, carts, stock and credit survive |
| DB25 | QR display without payment confirmation | No confirmed payment or paid invoice |
| DB26 | Voice telemetry | No raw audio or full transcript persisted |

## 6. Additional parser, domain and API cases

The following cases extend the companion matrices. All are P0 unless indicated. For a rejection, assert no chargeable item or financial write is created; a documented unresolved clarification may remain. On mixed commands, independently valid clauses may apply and pending clauses block checkout.

| ID | Input / setup | Expected |
|---|---|---|
| X01 | English: two pieces samosa | S03 2; 3000 paise |
| X02 | Hindi: दो समोसे | S03 2; seed Hindi plural alias for fixture |
| X03 | Whitespace and case:  TWO  GOOD DAY 50 wale | G03 2; 10000 paise |
| X04 | 0.75 kg Kaju Katli | S01 750g; 75000 paise |
| X05 | dedh litre lassi | S19 1500mL; 15000 paise |
| X06 | sava kilo jalebi | S06 1250g; 37500 paise |
| X07 | pauna kilo jalebi | S06 750g; 22500 paise |
| X08 | sawa teen kilo rice | Unsupported compound number clarified; no guessed quantity |
| X09 | ek kilo cheeni | G08 1000g; 4500 paise |
| X10 | two detergent packets | G20 2; do inside detergent not replaced |
| X11 | two Parle-G 5 wale | G09 2; hyphen retained |
| X12 | one litre milk | G19 1000mL; 6000 paise |
| X13 | 500 ml milk | G19 500mL; 3000 paise |
| X14 | one and a quarter kilo rice | G06 1250g; 15000 paise |
| X15 | Kaju Katli with no quantity | Clarify quantity; no default one |
| X16 | two Kaju Katli without unit | Clarify unit |
| X17 | two Maggi without variant | Pending ambiguity G04/G05 |
| X18 | two Parle-G without variant | Pending ambiguity G09/G10/G11 |
| X19 | two Good Day 99 wale | No matching price variant; no substitute |
| X20 | one kg Good Day 10 wale | Incompatible dimension rejected |
| X21 | two boxes of a packet SKU without conversion | Incompatible count descriptor; no guessed conversion |
| X22 | one gram rice | G06 1g; 12 paise |
| X23 | 999 grams laddu (explicit Motichoor) | S02 999g; 39960 paise |
| X24 | Zero price override spoken for known item | No unauthorized rate change |
| X25 | Unknown product at ₹50 | Pending; no invented SKU or price |
| X26 | Greeting without billing intent | No cart mutation |
| X27 | Empty or whitespace command | Validation error; no mutation |
| X28 | Input over 500 characters | Reject at documented provisional limit |
| X29 | More than 12 clauses | Reject at documented provisional limit; no hidden truncation |
| X30 | Huge quantity exceeding safe bounds | Reject overflow before arithmetic or DB write |
| X31 | Negative quantity correction | Reject; original quantity preserved |
| X32 | Explicit 1.5 pieces | Reject fractional count |
| X33 | Undo on empty history | Explain no action to undo; cart unchanged |
| X34 | Undo after confirmed checkout | No reversal of finalized invoice |
| X35 | Remove product not in cart | No unrelated line removed |
| X36 | Change quantity of product not in cart | No implicit addition |
| X37 | Explicit discard of unresolved item | Pending removed; no charge added |
| X38 | Multiple pending items, explicit target | Only named pending target resolved |
| X39 | Fuzzy misspelling of known product | Candidate confirmation required; no auto-charge |
| X40 | Disabled variant with exact alias | Reject or clarify; no disabled variant added |
| X41 | Stock zero for matched SKU | Reject unavailable quantity; no sale |
| X42 | Manual add and voice add of same SKU | Same domain validation and authoritative totals |
| X43 | Attempt to inject client total | Server rejects or ignores client amount; computes correct total |
| X44 | Invalid JSON request | 400 with standard sanitized envelope |
| X45 | Missing store/cart ID resource | 404; no mutation |
| X46 | Wrong store/cart combination | Reject scoped lookup; no cross-store mutation |
| X47 | Malformed command source or action type | 400/422 per contract; no execution |
| X48 | Stale quote after cart edit | 409; review fresh quote |
| X49 | Double click confirm with same operation key | Single invoice; replay original outcome |
| X50 | Cash receipt not acknowledged | Checkout blocked |
| X51 | Digital payment not acknowledged | Checkout blocked; QR is not proof |
| X52 | Credit customer belongs to another store | Rejected, no sale |
| X53 | Empty cart checkout | Rejected; no invoice |
| X54 | Unknown pending item at checkout | Blocked until resolved/discarded |
| X55 | Stock adjustment below zero | Rejected; movement not created |
| X56 | Catalogue price edit after completed sale | Old invoice totals unchanged |
| X57 | Repayment amount zero or negative | Rejected; balance unchanged |
| X58 | SQL-like spoken or typed content | Treated as untrusted text; no SQL execution |
| X59 | HTML-like product label | Rendered as escaped text; no script execution |
| X60 | Unexpected server exception | Sanitized 500; no secrets or raw transcript in logs |
| X61 | SQLite busy/unavailable | Recoverable 503 where appropriate; preserve draft and reconcile |
| X62 | Readiness before migration complete | Not ready; never report false healthy |
| X63 | Store currency display with synthetic non-INR configuration | Correct configured locale/currency; integer minor units unchanged |
| X64 | Length-domain unit test: 2.5m at 25000 minor units/100cm | 250cm; 62500 minor units; no extra store profile required |

## 7. Browser and user-flow acceptance

| ID | Flow | Test and required outcome |
|---|---|---|
| E01 | UF-01 | Fresh launch at counter, both stores available, no login or key prompt; overview shows true zero sales. |
| E02 | UF-01 | Switch store explicitly, reload, verify separate catalogue/cart/customer data. |
| E03 | UF-02 | Inject interim then final utterance; only final changes cart; text equivalent produces same result. |
| E04 | UF-02 | Manual touch add/edit/remove works without microphone. |
| E05 | UF-03 | Good Day ambiguous card visible; review disabled; tap ₹50 and verify exact total. |
| E06 | UF-03 | Resolve via spoken/text reply; same action service as touch; discard pending available. |
| E07 | UF-04 | Add mixed basket, correct samosas, undo, assert authoritative quantities and total. |
| E08 | UF-05 P1 | Hold and resume separate carts; delayed old recognition cannot mutate new cart. |
| E09 | UF-06 | Voice bill command opens review only, no stock/invoice changes before explicit confirmation. |
| E10 | UF-06 | Cash and digital checkout require operator acknowledgement; credit requires valid customer. |
| E11 | UF-06 | Price or stock changes during review force refreshed quote and confirmation. |
| E12 | UF-06 | Double-click, lost response and retry recover same invoice, no repeated sale. |
| E13 | UF-07 | Invoice detail and printable route show immutable items and total; reprint without rebilling. |
| E14 | UF-07 | New bill creates empty draft; prior invoice accessible after reload. |
| E15 | UF-08 | Create/edit product, search variants, adjust stock with reason and audit movement. |
| E16 | UF-09 | Credit sale, partial repayment, exact repayment; displayed balance correct; excess blocked. |
| E17 | UF-10 | Overview derives sales, receipts and credit from actual records, not fixtures injected into UI. |
| E18 | UF-11 P1 | Ask Verbl returns actual stock/sales/customer balance; duplicate names clarify; no cart mutation. |
| E19 | UF-12 | Language and mute settings change feedback appropriately; visual feedback always visible. |
| E20 | UF-12 | Cancel reset leaves data intact; confirmed reset restores only selected demo profile. |
| E21 | UF-13 | Denied microphone, unsupported browser, network failure: text/manual controls available and draft preserved. |
| E22 | UF-13 | Reload with pending clarification: restore state with microphone off. |
| E23 | UF-14 P1 | Playground submits text through actual command endpoint; benchmark displays actual measured data only. |
| E24 | Voice lifecycle | Stop or switch session while recognition callback delayed; ignore stale unsubmitted event; reconcile submitted request. |
| E25 | Voice lifecycle | Speech synthesis paused from recognition; feedback cannot cause self-triggered additions. |
| E26 | Voice lifecycle | Repeated final event with same utterance ID applies once; deliberate repeat fresh ID applies twice. |
| E27 | Voice lifecycle | Recoverable recognition failure respects bounded restart; fallback after exhaustion; no endless loop. |
| E28 | Voice lifecycle | Navigate away or unmount; release microphone and invalidate session. |

## 8. Accessibility and responsive checks

Run at 360, 390, 768, 1024, 1280 and 1440 CSS pixels; also landscape and 200% zoom. Use desktop Chrome/Edge, tablet and mobile emulation, plus actual touch device if available. Verify cart rows, long product names and large currency values; no unintended horizontal overflow; pending clarifications, text fallback and checkout reachable even with virtual keyboard. Keyboard-only path covers add, edit, clarify, review and confirm. Focus returns after dialogs; Escape dismisses safely; confirmation pending cannot imply cancellation. Screen reader announces final outcomes rather than every interim token. Mic accessible name matches actual state; status conveyed by text/icon not solely color/audio. Test reduced motion, mute, visible focus, contrast (aim WCAG AA), and 44–48px touch targets. Record limitations rather than claim certified accessibility.

## 9. Live speech evaluation (manual, separate from automated tests)

Use supported Chrome or Edge on localhost; record browser version, OS, language setting, microphone, network and room condition. Ask permission from participants; no raw audio retention by default. Recommended minimum pilot matrix: three consenting speakers × two environments (quiet and realistic background noise) × two profiles × five commands = 60 utterances; this is a proposed sampling plan, not a requirement from the competition. Include additions, quantities, variant ambiguity, corrections and checkout preparation; use balanced commands and mixed English/Hindi/Hinglish. Record each trial as success, clarification, rejection, wrong automatic addition or speech failure. Record exact expected and observed SKU/quantity, time, and whether correction was required; use synthetic names. Distinguish STT errors from parser errors. If no mic/network, mark blocked, not passed; a real microphone demonstration remains a release gate. Do not imply browser recognition is offline or has speaker identification.

## 10. Performance and merchant evidence

Measure monotonic timing from finalized transcript to authoritative server response, parser/service duration, and full checkout including human review. For comparable manual versus Verbl trials, use matched baskets of at least five line items, same price catalogue, same starting conditions and payment recording method. Alternate order of methods to reduce learning effects. If feasible, recruit 3–5 merchants and record observations with consent. Report median and p95 with sample sizes; if too few observations, identify p95 as unstable. Record exact-cart match rate (correct SKU and quantity / all attempted orders), wrong automatic addition rate, clarification rate, correction frequency, successful checkout rate, and voice-only completion rate. Include speech failures in denominators. Report time reduction as (median manual − median Verbl) / median manual × 100; target ≥50%, not proven. Future adoption and error-reduction targets in PRD are hypotheses, not Round 2 pass claims. No simulated benchmark presented as measured evidence.

Suggested CSV columns: trial_id, profile, speaker_code, environment, browser, locale, input_source, expected_skus, observed_skus, exact_match, clarification_count, wrong_auto_additions, completed, elapsed_ms, parser_ms, error_category. Avoid raw transcripts and personal details in persistent application logs. Keep synthetic fixture commands in test repository only.

## 11. Docker and evaluator verification

From a fresh clone with no .env and no API keys, run `docker compose up --build` and open http://localhost:3000. Confirm health at `/api/v1/health`, seed counts, both profiles, live voice and text. Verify native SQLite module and migration scripts included in runtime, writable volume, no DB access during build, and no external font requirement. Create a draft and complete a sale, record invoice ID and stock; run `docker compose down` then `docker compose up`; confirm records survive and no duplicate seed. Test a second clean clone with a distinct Compose project name and port if necessary. Test plain `docker compose up` from fresh checkout as evaluator path. Inspect `docker compose logs` for startup failures or secrets. `down -v` is destructive: use only on explicitly designated disposable test project, never on a working merchant database. Initial image/dependency downloads require network. After startup, disconnect network and verify text/manual path with local server still accessible; speech may fail. If optional hosted demo exists, separately verify HTTPS microphone permissions, persistence and access controls; no public writable demo containing real data.

## 12. Release gates and defect handling

G1: dependency install, strict typecheck, lint and production build pass. G2: critical deterministic parser, pricing, DB and API cases pass; no wrong committed totals, duplicate invoices, partial commits or cross-store mutations. G3: P0 end-to-end flows and both profiles pass; explicit confirmation and fallback verified. G4: actual microphone demo and failure handling verified; no false claims about recognition. G5: fresh Docker startup, restart persistence and README commands verified by independent tester if possible. G6: capture evidence, record known limitations, finish submission assets. A critical failure blocks release; cut P1/P2 scope rather than bypass validation. Optional features must be disabled or clearly labelled if not tested. Document any skipped case with reason; skipped P0 is not a pass. No fixed test count substitutes for these gates.

Defect record: ID, severity (critical/high/medium/low), test ID, environment, preconditions, reproduction steps, expected/actual, evidence, owner, fix commit, regression result. Critical includes data loss, incorrect money, duplicate checkout, unauthorized cross-store mutation, unresolved items charged or startup failure. High includes broken core speech path, checkout or fallback. Retest affected suite after every fix.

## 13. Submission evidence and checklist

- [ ] Public repository contains README, lockfile, Docker configuration, migrations, seed and test scripts; no secrets or private data.
- [ ] Clean clone and both profiles pass all P0 gates; attach actual test output and commit hash.
- [ ] Real mic and text fallback demonstrated; payment recording accurately described as operator-confirmed, not gateway verification.
- [ ] Demo under three minutes and pitch PDF prepared according to requirements described in original discussion; verify official rules and submission portal independently.
- [ ] Show measurable results only if collected; disclose sample size and failures.
- [ ] Optional features marked implemented/tested or future; self-checkout future only.
- [ ] Check submission deadline (30 November 2026 11:59 PM per PDF discussion) against official notice; submit with buffer.

Release record template: commit SHA | date/time | environment | unit passed/failed/skipped | integration passed/failed/skipped | browser passed/failed/skipped | live voice trials | Docker result | open defects | decision | reviewer. Initial state: NOT RUN.

## 14. Decisions and limitations

This specification adds suggested script names, sampling sizes, independent test environments and release gate labels. They are proposed implementation choices, not externally verified competition criteria. The original 40 voice and 26 database cases are preserved; additional cases extend coverage. Some cases intentionally overlap across layers. Exact error codes and fixture aliases must be aligned with implemented schemas before asserting; resolve any discrepancy explicitly. All tests remain unexecuted because no application code was supplied. Browser compatibility, dependency compatibility, actual performance and official judging requirements are unverified.
