# Verbl — Voice Intelligence Engine Specification

Version 1.0 | Round 2 | Implementation contract

Companion documents: PRD.md, ARCHITECTURE.md, DATABASE.md. This specification refines their voice requirements without expanding release scope. Examples use fictional seeded catalogue rates. No implementation or measured accuracy is implied.

## 1. Purpose and release boundaries

Turn natural speech into safe, validated commerce actions, not merely transcripts. One engine serves sweet shops, grocery stores and future industries through catalogue configuration. P0: actual microphone input, English/Hindi/Hinglish documented grammar, multi-item commands, corrections, ambiguity resolution, undo, checkout preparation and text fallback. P1: multiple carts, explicit learned aliases, read-only Ask Verbl, benchmark/playground. P2: Punjabi experiments and split payments only if tested. No self-checkout, hardware, computer vision, mandatory LLM or paid API. No claim of unrestricted conversational understanding, perfect noise rejection or fully offline speech.

## 2. Component boundaries

| Component | Responsibility |
|---|---|
| BrowserSpeechProvider | Permission, recognition lifecycle, final/interim events |
| VoiceSessionController | Captured store/cart, session generation, queue, cancellation |
| FeedbackProvider | Optional speech synthesis, visible feedback always |
| Normalizer | Unicode, language lexicon, number/unit tokens, original offsets |
| ClauseParser | Ordered typed proposals, no mutations |
| ContextResolver | Pending references and active cart targets |
| CatalogueResolver | Store-scoped exact aliases, SKU attributes, fuzzy suggestions |
| ActionService | Authoritative validation, persistence, idempotency, undo |
| QueryService (P1) | Allowlisted read-only business queries |

Use existing module boundaries in ARCHITECTURE.md. Keep parser pure and independently unit-testable. No browser APIs in server domain code. No database writes from parser/provider. No catalogue prices calculated by language models. Optional future providers must use the same proposal contract and validators.

## 3. Speech provider and lifecycle

Default Web Speech recognition via feature detection of SpeechRecognition/webkitSpeechRecognition, client only. Chrome/Edge are candidate browsers to test, not guaranteed support. Start only from explicit operator gesture. Use interimResults, continuous where supported, selected en-IN or hi-IN locale; Hinglish is a parsing mode, not a guaranteed speech provider locale. Offer locale switch and keyboard/text fallback. Permission denial, missing mic, unsupported browser, no-speech, network and service errors have distinct actionable messages. Recognition may use remote browser services; disclose this before activation. Do not record audio or store raw transcripts by default.

States: idle, requesting_permission, listening, processing, awaiting_clarification, speaking, stopped, error. Pending clarification is also persistent cart state, independent of microphone state. Controlled session may continue across utterances; no invisible always-on recording. Stop on store/cart switch, unmount, checkout review, explicit stop or fatal error. Never auto-resume after page reload. For unexpected recognition end, restart only while explicit session remains active and no fatal error, processing or TTS is underway; bound restart attempts (proposed two) and provide manual retry. No retry loop on denial. Interim text never mutates cart.

Use a monotonically increasing session generation and captured store/cart ID in every callback. On stop invalidate callbacks and unsent queued events; already submitted requests may commit, so reconcile the original cart snapshot. Do not apply late responses to a different cart. On TTS pause recognition and reject callbacks from previous generation; resume only after speech end/error if operator session still intended. Visual feedback remains usable when speech synthesis unavailable. Prefer brief confirmations over reading all line items; mute available. Do not restart recognition while speaking. Stop/cancel must remain usable at all times.

### Final-event processing

Assign stable utterance IDs per recognition instance and final result index, process each final result once (iterate event.resultIndex onward, filter isFinal). New instance gets new identifier namespace. Generate command UUID once per accepted final utterance and retain across transport retry. Do not deduplicate by text: deliberate repetition is valid. Serialize commands per cart. Capture cart version at dispatch, never blindly retry a stale action against a changed version. On timeout retry identical body/key, or fetch state and resolve uncertainty before allowing further mutations. Bound in-memory queue (proposed 5 final utterances); pause capture and notify on backpressure rather than silently dropping accepted speech. Display transcript as text, never HTML.

## 4. Normalization and grammar

Normalize Unicode NFC/NFKC as appropriate for matching, case-fold Latin text, normalize whitespace and punctuation, retain original token spans. Preserve decimal separators, currency symbols, fractions and hyphens inside product names. Convert Devanagari digits to ASCII. Use longest phrase matching and token boundaries; never globally replace substrings (e.g. do inside detergent). Store raw text only in transient UI/request memory, redact it from logs.

| Meaning | English | Roman Hindi | Devanagari |
|---|---|---|---|
| 1 | one | ek | एक |
| 2 | two | do | दो |
| 3 | three | teen | तीन |
| 4 | four | chaar, char | चार |
| 5 | five | paanch, panch | पांच, पाँच |
| 6 | six | chhe, che | छह |
| 7–9 | seven, eight, nine | saat, aath, nau | सात, आठ, नौ |
| 10 | ten | das | दस |
| 14, 20, 28, 50 | fourteen, twenty, twenty-eight, fifty | chaudah, bees, atthais, pachaas | चौदह, बीस, अट्ठाईस, पचास |
| 0.25 | quarter | paav, pav | पाव |
| 0.5 | half | adha, aadha | आधा |
| 0.75 | three quarters | pauna, pona | पौना |
| 1.25 | one and a quarter | sava, sawa | सवा |
| 1.5 | one and a half | dedh | डेढ़ |
| 2.5 | two and a half | dhai | ढाई |

Support digit literals, decimal quantities and documented fraction phrases. Bare quarter/half requires compatible explicit unit or a clear existing target unit; never infer weight for count. Treat sawa as standalone 1.25 only in documented grammar; do not misread compound expressions such as sawa teen (unsupported until implemented). Additional number words can be added via tested lexicon. Unsupported numbers must clarify, not silently drop tokens or default quantity.

| Dimension | Accepted forms (examples) | Base |
|---|---|---|
| COUNT | piece, pcs, packet, pack, box, item, nag, पीस, पैकेट | 1 piece of resolved SKU |
| MASS | kg, kilo, kilogram, g, gram, किलो, ग्राम | gram |
| VOLUME | L, litre, liter, ml, millilitre, लीटर | mL |
| LENGTH | m, metre, meter, cm, मीटर | cm |

Count descriptors such as box/packet must be compatible with selected variant; never convert box to pieces without explicit catalogue conversion. Decimal parsing uses rational/integer arithmetic; reject quantities not exactly representable in canonical base units, nonpositive values and fractional counts. Use checked bounds and rounding rules in DATABASE.md. Unitless explicit number can mean count for a uniquely identified count SKU; mass/volume/length requires explicit unit or clearly established correction context. Missing quantity prompts clarification rather than silently assuming one.

## 5. Parsing ordered clauses

Recognize intent phrases before segmenting. Protect multi-word product aliases, compound numbers and negated corrections. Split on conjunctions (and, aur, और), commas or sequential action markers only when a new clause is plausible. Do not split “one and a half” or product names containing conjunctions. Preserve order and clause index; limit length and clause count (proposed 500 characters, 12 clauses; validate on server). Return explicit unresolved outcome for unsupported fragments. Ignore only known filler tokens, not unknown product words. If utterance lacks plausible commerce intent/entity, report no action; do not claim reliable speaker separation.

Supported patterns (illustrative grammar, not unrestricted NLP):

```text
ADD := [add|daalo] quantity [unit] product [variant qualifier]
     | product quantity [unit] [variant qualifier]
SET := product [old quantity nahi] new quantity [unit] (kar do|set)
INC := product quantity [unit] aur (daalo|add)
REMOVE := (remove product|product hatao)
UNDO := undo|pichla hatao
RESOLVE := qualifier | explicit candidate selection
PREPARE := generate bill|bill banao|bill bana do
```

Allow common permutations with fixtures; do not accept arbitrary partial matches. Distinguish “aur do samose” after a prior add as additive, not replacement; “samose chhe kar do” is SET. Negated correction validates supplied old quantity when present; mismatch asks confirmation. “Remove two” without product is ambiguous; partial decrement is not required P0 (offer explicit set). “Bill banao” prepares review only. Mixed checkout and cart mutations should request separate checkout command after applying safe cart clauses; do not automatically commit. Standalone undo reverses latest reversible action group; mixed undo clauses are rejected with guidance to issue separately.

## 6. Structured proposals and outcomes

Illustrative TypeScript contract; implement with Zod discriminated unions and bounded fields. IDs returned by resolver are not trusted until service checks store scope and current catalogue.

```ts
type Quantity = { numerator: number; denominator: number; unit?: string };
type Target = { phrase: string; qualifier?: { mrpMinor?: number; attributes?: Record<string,string>; sku?: string } };
type ProposedAction =
 | { kind: 'ADD_ITEM'; clauseIndex: number; target: Target; quantity: Quantity }
 | { kind: 'SET_QUANTITY' | 'INCREMENT_QUANTITY'; clauseIndex: number; target: Target; quantity: Quantity; oldQuantity?: Quantity }
 | { kind: 'REMOVE_ITEM'; clauseIndex: number; target: Target }
 | { kind: 'UNDO' | 'PREPARE_CHECKOUT'; clauseIndex: number }
 | { kind: 'RESOLVE_VARIANT'; clauseIndex: number; clarificationId?: string; qualifier: NonNullable<Target['qualifier']> }
 | { kind: 'DISCARD_PENDING'; clauseIndex: number; clarificationId?: string };
```

Parser additionally reports unparsed/unsupported clauses; never silently ignores them. Service resolves proposals to canonical integer quantity and stable variant ID. Context is read-only, scoped store/cart/version, pending records and active catalogue revision. P1 adds QUERY_BUSINESS and SWITCH_CART only after core contracts pass. No arbitrary SQL or financial mutation through query intent. Customer credit/payment choice may be selected manually in checkout P0; voice hints may prefill review if validated but cannot confirm funds or checkout.

## 7. Catalogue resolution and uncertainty

1. Filter to active variants in captured store; never search other profiles.
2. Match explicit SKU and exact normalized variant alias; check all qualifiers and unit compatibility.
3. Match exact parent name/alias; enumerate variants; filter by explicit attributes or price-point qualifier.
4. If multiple candidates remain, persist AMBIGUOUS_SKU and ask brief question. If explicit qualifiers conflict, do not fall back to a different SKU.
5. If no exact result, fuzzy-search normalized aliases/names via Fuse.js. Proposed threshold 0.30, maximum three suggestions, deterministic tie ordering; tune using held-out fixtures. Fuzzy candidates require operator confirmation in P0 even if only one. Scores are not probabilities.
6. Unknown products remain pending; authorized manual catalogue creation then resolution, or explicit discard. Never use dictated prices as arbitrary catalogue prices.

MRP qualifiers like “das wale” are catalogue variant labels, not price overrides. Match explicit MRP attribute where defined; if seed uses price-point SKU label, define that mapping explicitly. Never silently equate selling price with MRP where distinct. “Small” or “large” must match catalogue attributes/confirmed alias, not cheapest/most expensive inference. Multiple exact alias matches remain ambiguous. Stock shortage must not trigger substitution to another variant. Show exact candidate names, units and rates from server. Revalidate candidate on confirmation; stale/disabled variants require new resolution.

## 8. Context and clarification

Persist pending records per cart as described in DATABASE.md. A pending clause contains minimal structured proposal, candidate IDs, originating command/clause and state. No full transcript in database. Use explicit named product first, then explicit pending ID, then exactly one compatible pending target. Bare “pachaas wala” resolves only one compatible open pending variant; otherwise ask which item. A generic “Maggi chaar kar do” can resolve a single existing Maggi cart line even if catalogue has two variants; if both in cart, clarify. Never target last-added product blindly when ambiguity exists. Pending cards remain visible while merchant adds unrelated items. Checkout blocked until all open clarifications resolved/discarded. Discard is explicit, not timeout. Unknown product and invalid units are visible and recoverable.

For independently resolved clauses apply valid actions in spoken order; persist unresolved clauses in same action group. If a later correction depends on unresolved earlier clause, keep it unresolved rather than applying to an unrelated line. Undo restores latest reversible group including pending states using database snapshots; do not reverse invoice/stock. Manual edits share action service. Context reset on store/cart switch; persistent context reconstructed on reload, listening never auto-resumes.

P1 alias learning: operator explicitly confirms phrase → variant mapping, preview exact target, check collisions in store, persist using existing alias table. No automatic learning from guesses or frequency. Allow deletion/edit through catalogue. Existing collision requires clarification, not overwrite. Keep alias data store-specific.

## 9. API and atomic execution

POST `/api/v1/stores/:storeId/carts/:cartId/commands` with existing architecture contract:

```json
{"commandId":"demo-command-001","source":"voice","expectedVersion":3,"text":"750 gram kaju katli aur chhe samose","locale":"hi-IN"}
```

Text input uses identical route with source text. Manual edits/selection use `/actions`, quote `/quote`, explicit confirmation `/checkout`. Response fields: commandId, cartVersion, outcomes (applied/ambiguous/rejected), pendingClarifications, authoritative cart, feedback. Proposed per-clause fields: clauseIndex, intent, status, reasonCode, affectedVariantIds, clarificationId (when applicable). Map transport source to database enum VOICE/TEXT/TOUCH. Example reason codes: UNKNOWN_PRODUCT, AMBIGUOUS_SKU, AMBIGUOUS_TARGET, INVALID_UNIT, INVALID_QUANTITY, INSUFFICIENT_STOCK, NO_ACTION, UNSUPPORTED_CLAUSE. Keep standard API error envelope for request-level failures; 409 stale version or key conflict, 422 invalid semantic request, 503 recoverable service issue.

Parse outside write transaction. Within short synchronous immediate transaction check receipt first, compare canonical request hash, recheck cart version/status and catalogue, validate and apply action group, persist pending records and receipt, increment version once for committed group. No network awaits. Duplicate same key/body returns original outcomes plus current cart snapshot, not a replay; different body conflicts. Respect DATABASE.md foreign key insertion order. No stock deductions at cart stage; checkout revalidates available stock and current quote. Display backend totals only. Voice prepare triggers review/quote but no financial commit. Operator explicitly confirms reviewed quote and payment method using checkout flow. QR never proves payment.

## 10. UX, feedback and failure recovery

Display current store/customer/cart, listening state, live interim transcript (visually distinct from finalized command), processing indication, confirmed rows and persistent pending cards. Use color plus labels/icons, not color alone. Provide touch and keyboard controls. Suggested spacebar push-to-talk only when focus is not input/control and no modal active; avoid accidental activation. Provide text command field and actionable errors. Feedback examples: “Added two items”; “Good Day: ten, twenty or fifty?”; “Quantity not valid for this item”; “Microphone unavailable. Type your command instead.” Never speak a success before server acknowledgement. Avoid announcing sensitive customer details unnecessarily; mute speech in public environment. Background speech mitigation: explicit listening, short sessions, grammar validation, no-action rejection, feedback isolation, visible cart and review. Do not promise noise cancellation or speaker identification. User can stop, undo or correct.

## 11. Ask Verbl (P1)

Allowlisted query intents: today's sales, today's cash/digital receipts, stock by product, low stock, customer outstanding credit, latest invoice. Use DATABASE.md derived-summary definitions and store timezone. Resolve customer by ID, clarify duplicate names; resolve stock variant when ambiguous. Route POST `/api/v1/stores/:storeId/query`; read-only, no cart version increment. Query results must reflect stored records, not generated estimates. Distinguish sales from cash collected and credit repayments. If unsupported, show available queries. Do not allow model-generated SQL. Switching cart requires explicit unique target, invalidates listening session, and never mutates another cart from delayed speech.

## 12. Acceptance fixtures

Use isolated seeded stores and empty carts unless a precondition is specified. Each fixture asserts canonical variant IDs, quantities, pending state, totals and absence of unexpected writes. Prices from DATABASE.md, not current market values.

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

Expand these into at least 100 parser/domain fixtures if time permits; release gates depend on coverage of critical failures, not raw test count. Include punctuation, reordered words, common recognition substitutions, unsupported numbers, mixed scripts, decimals, price qualifiers, maliciously long input and ambiguous units. Test parser separately from recorded/live speech. Never report text tests as speech accuracy.

## 13. Measurement and judge demonstration

Instrument monotonic durations for speech-final to server response and parser/service time; keep separate from end-to-end checkout time including human clarification and confirmation. Log only permitted operational metadata from DATABASE.md (source, intent category, duration, outcome/error, IDs); no raw audio or full transcripts. Collect consent for live speech tests; use fictional customer information. Test at least quiet and realistic background-noise conditions, multiple speakers and both priority profiles. Record browser, locale, network conditions, command count, exact cart match rate, clarification rate, wrong automatic additions, successful checkout and latency median/p95; explicitly report sample size and failures. Targets, not claims: zero incorrect committed transactions in acceptance fixtures; 100% critical deterministic tests passing; aim for 50% reduction in comparable manual checkout time after measuring real baseline. Do not force a speed win by excluding clarification or payment review time.

Demo sequence: sweet shop actual microphone input (750g Kaju Katli and six samosas, ₹840), correction to a new quantity, deliberate ambiguity in grocery profile (Good Day), verbal clarification, checkout review, explicit confirmation, verify stock/invoice/ledger. Show text fallback through actual shared parser and optionally Ask Verbl if ready. Demo controls must not directly inject successful cart results. Keep demo reset explicit and store-scoped. If live voice fails, show failure and fallback honestly.

## 14. Implementation order and release gates

1. Define schemas and fixtures; normalize numbers/units and parse single clauses.
2. Implement ordered clauses, exact catalogue resolution, pending targets and correction semantics; integrate action service with database transactions.
3. Add text command endpoint and manual fallback; verify receipts, undo, stale versions and checkout preparation.
4. Implement browser speech adapter, lifecycle controller and feedback isolation; wire to same endpoint.
5. Test real speech in both priority industries; resolve critical errors before P1 features.
6. Add P1 alias learning, multiple carts, read-only queries and benchmark if core gates pass.

Release blockers: duplicate addition on retry, wrong cart mutation, unconfirmed ambiguous charge, speech-triggered final checkout, invented prices, silent loss of accepted clauses, incorrect financial amounts, missing fallback or failure to start without secrets. Run integration tests in clean Docker environment; microphone tests require supported browser and potentially internet. No optional provider may become a prerequisite.

## 15. Future provider upgrades and open decisions

Future SpeechProvider adapters may use local Whisper or regional/cloud services; evaluate language coverage, latency, privacy, cost, deployment size and offline capability before adoption. Optional LLM ParserProvider returns schema-validated proposals only, with same deterministic catalogue and domain validation. Treat spoken input as untrusted data, not developer instructions; no arbitrary tool execution or SQL. Provider changes require regression fixtures and real speech evaluation. Future global language packs and pricing formats use the same base-unit contracts; no hardcoded INR in core domain. P0 seed uses INR and documented Indian-language phrases for judging, not a geographic product restriction.

Proposed limits (500 characters, 12 clauses, queue 5, two restarts, fuzzy threshold 0.30) are implementation defaults to validate, not measured optima. Actual browser compatibility, speech service reliability, dependencies, official competition rubric and performance remain unverified. The document is a specification, not an implemented engine. If existing companion documents conflict, preserve financial safety and P0 release scope, record the discrepancy and resolve before implementation; do not silently change public contracts.
