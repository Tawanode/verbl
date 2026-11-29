# Verbl

**Words into action.** Verbl is a multilingual voice-first commerce operating system for merchant-operated counters. The **M6 Round 2 Prototype** pairs the Live Counter (`/`) and deterministic SQLite commerce engine (`sweets` and `grocery`) with five database-backed management workspaces (`/overview`, `/inventory`, `/customers`, `/transactions`, and `/settings`) plus an interactive **Judge Guide & Text Playground** (`/guide`), continuous voice capture (Browser Web Speech API and an optional Local Faster Whisper `medium` sidecar), and explicit human-confirmed checkout without mandatory API keys or external AI services.

> **M6 prototype scope:** Verbl runs out of the box via `docker compose up --build -d --wait` with zero `.env` files, API keys, Python packages, or Whisper weights using browser speech recognition (`SpeechRecognition` in desktop Chrome/Edge), direct text commands, and manual item entry. Spoken voice commands can prepare checkout review (`PREPARE_CHECKOUT`), query the active cart (`QUERY_CART`), undo uncommitted draft changes (`UNDO`), trigger receipt printing (`PRINT_INVOICE`) on committed bills, and start a new bill (`START_NEW_BILL`), while invoice creation, cash/digital fund acknowledgement, credit assignment, stock adjustments, and repayments always require explicit operator confirmation in the UI or confirmed API calls.

## Run locally with Docker

From the repository root, with Docker Engine and the Compose plugin running, use the following command. Compose discovers [docker-compose.yml](docker-compose.yml) automatically. Initial image and package downloads need internet access. All application assets are local.

```sh
docker compose up --build -d --wait
```

Open the [Live Counter](http://localhost:3000) or [application health](http://localhost:3000/api/v1/health). The default configuration needs zero API keys, external databases, Python runtimes, Whisper model weights, or environment files. Compose publishes the app on loopback. To use another host port, set `VERBL_PORT` in your shell or copy the optional [.env.example](.env.example) to `.env` and edit it.

```sh
docker compose ps
docker compose logs app
docker compose stop
docker compose up -d --wait
```

The Node process runs as the unprivileged `node` user. The named volume `verbl_data` is mounted at `/app/data`. Compose sets `DATABASE_PATH=/app/data/store.db` and `DEMO_MODE=true`. Startup applies the committed migrations and seeds missing demo profiles before starting the server. Ordinary `docker compose down` retains the volume. Adding `-v` would delete its contents.

## Develop and test

Use the Node 22 patch in [.nvmrc](.nvmrc) and npm. On Windows PowerShell with restricted script execution, use `npm.cmd` and `npx.cmd` for the commands below. Stop the container first if using the same host port.

```sh
npm ci --ignore-scripts
node -e "require('better-sqlite3')(':memory:').close()"
npm run dev
```

The probe loads the native SQLite driver shipped with the pinned package. On a platform that needs local compilation, install the node-gyp build prerequisites and run `npm rebuild better-sqlite3` with the same Node 22 runtime. The development server listens on loopback port 3000. Run checks from a second terminal.

```sh
npm run typecheck
npm run lint
npm test
npx playwright install chromium
npm run test:e2e
npm run build
docker compose config --quiet
```

`npm test` runs Vitest once. Use `npm run test:unit` or `npm run test:integration` to select a suite. Playwright starts its own local web server on port 3100 and verifies the Live Counter workflow, ambiguity clarification, simulated speech lifecycle events, responsive layouts (desktop and mobile), and health navigation. After a local production build, `npm start` serves it on loopback. Docker sets `VERBL_STANDALONE=1` during its build to package the standalone server.

## Live Counter & voice architecture (M4)

### Counter workspace and explicit financial confirmation

- **Store profiles:** Switch between `sweets` (`Sweet shop`) and `grocery` (`General store`) at the counter header. Draft carts, clarifications, customers, and invoices remain strictly isolated per store.
- **Multimodal input (same backend path):** Operators can speak continuously via microphone (`Browser Speech` or optional `Local Whisper`), type commands in the command bar (`Type a command`), tap `Add item` for manual structured catalogue entry, resolve/discard clarification cards, or edit quantities directly in the bill.
- **Explicit financial confirmation policy:** Voice commands (including `"bill bana do"` / `"चलो बिल बना दो"`) only stop active listening and open the Checkout Review dialog (`PREPARE_CHECKOUT`). Finalizing an invoice requires explicit UI confirmation (or confirmed `POST /checkout` with `quoteFingerprint`, `requestKey`, and `confirmed: true` + `fundsReceived: true` for cash/digital).

### Browser microphone & continuous listening

- **Recommended browsers:** Desktop Google Chrome or Microsoft Edge over `http://localhost:3000` (or `https://`). Browser vendor speech recognition (`window.SpeechRecognition` / `webkitSpeechRecognition`) requires browser permission granted explicitly when clicking `Start listening` (no mic access occurs on initial page load).
- **Language modes & controls:** Switch between `Hinglish` (`hi-IN`), `हिन्दी` (`hi-IN`), and `English` (`en-IN`), test microphone RMS/dBFS levels in `Microphone setup & signal check`, toggle `Essential` / `Voice` / `Silent` feedback (`speechSynthesis`), and interrupt spoken feedback immediately with `Stop speaking`.
- **Text & manual fallback:** If the browser lacks Web Speech API support, mic permission is denied, or ambient shop noise degrades recognition, billing remains 100% operational via `Type a command`, `Edit & resend`, and `Add item`.

### Optional Local Faster Whisper sidecar

Verbl works completely without Python or Whisper. For offline local speech decoding without browser vendor STT, run the optional FastAPI sidecar in [speech-service](speech-service/README.md):

- **Model & runtime (`speech-service/server.py`):** Uses `faster-whisper` (`Systran/faster-whisper-medium` by default when `VERBL_WHISPER_MODEL=medium` or `auto`) on CUDA (`int8_float16`, ~1.1 GiB VRAM) when a CUDA GPU is available, or CPU (`int8`, slower real-time latency) automatically.
- **Finalized chunk transcription vs browser interim streaming:** `Browser Speech` streams live interim hypotheses while you speak before committing the final utterance. `Local Whisper` uses a fixed-hysteresis client VAD capturing 16 kHz mono PCM16 WAV utterances (`340 ms` pre-roll) and sends each finalized utterance once to `POST /api/v1/speech/transcribe` (proxied to `VERBL_ASR_ENDPOINT`, e.g., `http://127.0.0.1:8001`). Audio stays in memory per request (5 MB / 30 s / 20 s inference bounds) and is never saved to disk.
- **Hardware / Docker note:** Default `docker compose up --build -d --wait` starts only the Next.js container. An optional Compose `speech` profile (`VERBL_WHISPER_MODEL=small` for lighter CPU containers) exists in [docker-compose.yml](docker-compose.yml), while local GPU execution runs directly via Python 3.11 + CUDA + `VERBL_ASR_ENDPOINT=http://127.0.0.1:8001`.

### Known voice & speech limitations

- Automated Playwright E2E tests simulate browser Web Speech API events (`__VERBL_TEST_SPEECH_PROVIDER__`) and API responses; real acoustic recognition depends on physical microphone hardware, shop noise, browser vendor cloud STT availability, or local Faster Whisper `medium` accuracy.
- `Local Whisper` uses finalized-chunk VAD transcription (`POST /api/v1/speech/transcribe`) rather than live interim streaming.
- Browser receipt printing relies on `window.print()`, which requires interactive confirmation in the browser's print dialog and may be blocked in automated or restricted browser contexts.
- While phonetic and contextual recovery fixes common Hindi/Whisper distortions (`"समा"`, `"सो"`, `"साथ"`, `"पहुने"`, `"निकाओ"`, `"बेल बनादो"`), noisy or ambiguous utterances are never silently guessed into wrong items or totals—Verbl asks a focused clarification or prompts `Edit & resend`.

## M6 Conversational Billing & Judge Guide

- **Seven application routes:** `/` (`Live Counter`), `/overview`, `/inventory`, `/customers`, `/transactions`, `/settings`, and `/guide` (`Judge Guide & Text Playground`).
- **Completed conversational billing commands:**
  - **Cart queries (`QUERY_CART`):** Read-only total (`"कितने पैसे हुए?"`, `"total कितना हुआ?"`), item count (`"बिल में कितने आइटम हैं?"`), and item quantity (`"बिल में कितनी काजू कतली है?"`, `"काजू कतली कितनी है?"`) without mutating cart state or version.
  - **Natural bilingual Undo (`UNDO`):** Reverses only uncommitted draft `cart_actions` (`"undo the last action"`, `"पिछला काम वापस कर दो"`, `"जो अभी किया उसे वापस करो"`, `"last action undo करो"`). Committed invoices remain immutable.
  - **Print & New Bill (`PRINT_INVOICE`, `START_NEW_BILL`):** Rejects printing uncommitted drafts (`UNCOMMITTED_BILL`), prompts before discarding non-empty drafts (`NON_EMPTY_DRAFT`), and supports post-checkout `Resume voice`, `Print receipt`, and `Start new bill` on `InvoiceDialog`.
- **Judge Guide (`/guide`):** Provides Scenarios A–F with live seeded catalogue rates and an isolated `playground-` cart (never mutating active Live Counter drafts) for testing typed `/commands` without simulating microphone recognition.
- **Verified M6 baseline:** 234 Vitest tests (25 files), 32 Playwright E2E tests (desktop & mobile), 266 total automated tests passed; TypeScript (`tsc --noEmit`), ESLint (`--max-warnings=0`), `next build`, `docker compose config --quiet`, and isolated Docker production runtime acceptance (`VBL-000001` persistence across `--force-recreate`) all passed with zero database schema migrations.

## Catalogue and database

Each seeded profile starts with 20 sellable variants, one fictional customer, an empty open cart and opening stock movements. Read the profiles at `GET /api/v1/stores`. Under `/api/v1/stores/{storeId}`, use `/products` for active catalogue entries with aliases and attributes, `/carts` for persisted carts and `/carts/{cartId}` for items and open clarifications. Use store IDs `sweets` and `grocery`.

Application repository contracts live in `src/application` and SQLite implementations in `src/infrastructure/db`. Node route handlers use these through the server layer. Health returns HTTP 200 when the database is reachable, its migration history matches the packaged SQL and both profile markers exist. An unavailable foundation returns HTTP 503.

Local development defaults to `data/store.db`. Override `DATABASE_PATH` to use a separate file. The first database request initializes the local file. To apply the checked-in SQL or seed explicitly, run `npm run db:migrate` or `npm run db:seed`. Replaying seed preserves initialized profiles. A conflicting unmarked store aborts seeding. Keep the SQL, journal and snapshots in `drizzle/` under version control. The reviewed SQLite migration uses STRICT tables.

To reset a disposable demo profile, set `DEMO_MODE=true` and explicitly select the file using `DATABASE_PATH`. For example, `npm run db:reset-demo -- sweets RESET:sweets` replaces the sweets profile and its records in a transaction. This command requires a marked demo profile. Ordinary startup never resets a store.

The [engineering instructions](AGENTS.md) and [roadmap](docs/ROADMAP.md) govern milestone gates. For submission, the official Compose filename is `docker-compose.yml`; the foundational specifications use the earlier name `compose.yaml`.

## Commerce API

All paths below are relative to `/api/v1/stores/{storeId}`. Responses use the store's currency code and scale. For the seeded INR stores, 100 minor units equal ₹1. This API assumes a trusted local operator. Store scoping protects record relationships. Authentication for public deployment is outside this prototype.

| Method and path | Request and result |
| --- | --- |
| `GET /products`, `GET /customers` | Active catalogue variants or customer accounts in this store. Use their IDs when selecting a variant or customer. |
| `POST /products` | Provide `productName` for a new family or an existing `productId`, plus `label`, `sku`, `dimension`, `displayUnit`, `priceBasisQty` and `rateMinor`. Optional `openingQty` creates an audited opening movement. Returns new product/variant identifiers and the catalogue revision. |
| `PATCH /variants/{variantId}` | Supply `expectedRevision` and changed catalogue fields, such as `label`, `rateMinor`, `attributes` or `active`. Returns the updated revision. Stock changes use the adjustment endpoint. |
| `POST /customers` | Provide `name` and optional `phone` to create a store-scoped customer. Selection for credit uses the returned ID. |
| `GET /carts`, `POST /carts` | List carts or create a new open draft with an empty body or `{}`. Creation returns HTTP 201 and the new cart. |
| `GET /carts/{cartId}` | Cart version, status, stable line IDs, canonical quantities, live prices, totals and open clarifications. An out-of-range live price produces a null total so the operator can remove the affected line. |
| `POST /carts/{cartId}/actions` | Apply one ordered structured group. Returns `commandId`, `cartVersion`, per-clause `outcomes`, `pendingClarifications`, the current `cart` and `feedback`. |
| `POST /carts/{cartId}/commands` | Parse and execute natural-language English, Hindi, or Hinglish billing text (`source`: `"text"` or `"voice"`, max 500 chars / 12 clauses). Returns `commandId`, `cartVersion`, per-clause `outcomes`, `pendingClarifications`, authoritative `cart`, and deterministic `feedback`. |
| `POST /carts/{cartId}/quote` | Review `expectedVersion`, `settlementKind` and optional `customerId`. Returns priced lines, total, customer selection, currency, cart version and SHA-256 `quoteFingerprint`. |
| `POST /carts/{cartId}/checkout` | Repeat the review inputs with the fingerprint, a new `requestKey` and `confirmed: true`. Cash and digital also require `fundsReceived: true`. Returns the committed invoice. |
| `GET /invoices`, `GET /invoices/{invoiceId}` | Store-scoped transaction history, newest first, or invoice header, item snapshots, payments and credit entry. |
| `GET /customers/{customerId}/ledger` | Customer, chronological credit and repayment entries, and current `outstandingMinor`. |
| `POST /customers/{customerId}/repayments` | Supply `requestKey`, positive integer `amountMinor`, `method` (`CASH` or `DIGITAL`) and `confirmed: true`. Returns the confirmed account payment. |
| `POST /variants/{variantId}/stock-adjustments` | Supply `requestKey`, signed canonical integer `deltaQty`, a nonempty `reason` and `confirmed: true`. Returns the movement with its balance immediately after the adjustment. |
| `GET /summary?date=YYYY-MM-DD` | Store-local daily gross sales, credit sales, cash and digital receipts, repayments and invoice count. Outstanding credit is the current account balance across the store. Omit the date for the current store-local day. |

For example, submit this JSON to `/carts/sweets-draft/actions` under the sweets store on a fresh database.

```json
{
  "commandId": "order-1",
  "expectedVersion": 0,
  "source": "touch",
  "actions": [
    { "kind": "ADD_ITEM", "variantId": "sweets-S01", "quantity": { "value": "0.75", "unit": "kg" } },
    { "kind": "ADD_ITEM", "variantId": "sweets-S02", "quantity": { "value": 500, "unit": "g" } },
    { "kind": "ADD_ITEM", "variantId": "sweets-S03", "quantity": { "value": 6, "unit": "piece" } }
  ]
}
```

The resulting cart has version 1 and totals 104000 paise. Quantities accept decimal strings, whole numbers, or exact fractions such as `{"numerator":3,"denominator":4,"unit":"kg"}`. Count, mass, volume and length resolve to integer pieces, grams, millilitres and centimetres. The server rounds each catalogue-priced line half up and sums those minor-unit amounts.

Use `lineId` for `SET_QUANTITY`, `INCREMENT_QUANTITY` and `REMOVE_ITEM`. A `PENDING_CLARIFICATION` action carries its `reason`, a structured `proposal` and store-scoped `candidateIds`. It can accompany a resolved addition. Use `RESOLVE_VARIANT` with the pending ID (`clarificationId`) and an explicit variant, or `DISCARD_PENDING` with that pending ID. Submit `UNDO` or `CANCEL_CART` as a single-action group. Each committed group advances the version once. The exact action schemas are in [cart-contracts.ts](src/application/cart-contracts.ts).

For a cash review, post `{"expectedVersion":1,"settlementKind":"CASH"}` to the cart's `/quote` route. After the operator reviews the response and acknowledges receipt, submit those fields to `/checkout` with the returned fingerprint, key and both confirmation flags. Credit requires an active customer in the same store. Digital confirmation records the operator's acknowledgement. Bank settlement and QR generation are outside M2.

Retry a lost response with the original key and body. A repeated cart command returns its original outcomes with the current snapshot. Repeated financial requests return the original invoice, payment or movement. Changed requests require fresh IDs. Errors use `{"error":{"code":"…","message":"…"}}` with 400 for malformed JSON or path IDs, 404 for missing resources, 409 for state or retry conflicts, 422 for invalid inputs, 503 for an unavailable database and a sanitized 500 for unexpected failures.

M4 shares this single deterministic language pipeline (`src/intelligence/`) across both typed commands and voice transcripts (`source: "text"` or `"voice"`), adding contextual dialogue memory, mathematical transformations, phonetic transcript recovery, and interactive clarification.

## Contextual language engine (M3–M4)

The pure TypeScript pipeline (`normalizer` → `numbers` & `units` → `parser` → `catalogue-matcher` → `context-resolver` → `feedback`) runs deterministically without external LLMs or secret keys, and executes only through `cartService.executeLanguage` inside store-scoped SQLite transactions (`BEGIN IMMEDIATE` with per-clause savepoints).

### Supported capabilities

- **Languages & scripts:** English, Hindi (Devanagari script and digits `०`–`९`), and Hinglish (Latin transliteration), including ASR phonetic recovery (`normalizer` + `transcript-repair` + `phonetic-recovery`).
- **Numbers, fractions & mathematical adjustments:** Cardinals (`ek`/`one`/`एक` through `sau`/`hundred`, compound forms like `साढ़े सात सौ` / `सवा आठ सौ` / `पौने आठ सौ`), exact decimal strings (`0.75`, `2.5`), fractions (`paav`/`पाव` = ¼, `adha`/`आधा` = ½, `pauna`/`पौना` = ¾, `sava`/`सवा` = 1¼, `dedh`/`डेढ़` = 1½, `dhai`/`ढाई` = 2½), and relative item transforms (`"काजू कतली का आधा कर दो"`, `"दुगनी कर दो"`, `"25 प्रतिशत और डाल दो"`).
- **Units & qualifiers:** `COUNT` (`piece`, `packet`, `box`, `nag`, `पीस`, `पैकेट`), `MASS` (`g`, `kg`, `ग्राम`, `किलो`), `VOLUME` (`mL`, `L`, `मिली`, `लीटर`), and `LENGTH` (`cm`, `m`, `सेमी`, `मीटर`). Price-point variant selectors (`das wale`, `pachaas wala`, `₹20`) are separated from purchase quantities so `"do Good Day pachaas wale"` bills 2 packets of the ₹50 variant rather than 50 packets.
- **Intents & multi-turn memory:** `ADD_ITEM`, `SET_QUANTITY` (including negated self-corrections like `"Maggi teen nahi chaar kar do"`), `INCREMENT_QUANTITY` (`"do samose aur daal do"` and contextual pronoun `"इसके दो और डाल दो"`), `DECREMENT_QUANTITY` (`"पौने आठ सौ ग्राम काजू कतली निकाल दो"`), `REMOVE_ITEM` (`"oil hatao"`), `UNDO` (`"undo"`, `"pichla hatao"`), slot-filling clarifications (`RESOLVE_VARIANT`, missing-product/quantity follow-ups, `confirm_pending`, `DISCARD_PENDING`), and `PREPARE_CHECKOUT` (`"bill bana do"`, `"चलो बिल बना दो"` — opens review only, never commits a sale).
- **Catalogue matching & safety:** Store-scoped precedence (`SKU` → exact normalized label/alias → product family + qualifier → `Fuse.js` + cross-script fuzzy candidates capped at 3 requiring confirmation → `UNKNOWN_PRODUCT`). Ambiguous, repeated, or low-confidence ASR clauses persist in `pending_clarifications` and block checkout until confirmed or discarded. Diagnostics record minimal metadata in `voice_events` without storing raw audio or full transcripts.

### Verified command examples

| Profile | Command example | Authoritative outcome |
| --- | --- | --- |
| `sweets` | `"750 gram kaju katli, adha kilo motichoor laddu aur chhe samose"` | Adds S01 (750 g), S02 (500 g), S03 (6 pieces); total `104000` paise (`₹1,040.00`) |
| `sweets` | `"पौने आठ सौ ग्राम काजू कतली निकाल दो"` (with 2,075 g in cart) | Removes `775 g`, leaving `1,300 g` Kaju Katli cleanly without false missing-item error |
| `sweets` | `"samose chaar kar do"` → `"pichla hatao"` → `"bill bana do"` | Updates S03 to 4 (`₹1,010.00`), undoes back to `₹1,040.00`, opens Checkout Review without creating an invoice |
| `sweets` | `"आधा किलो और डाल दो"` → `"काजू कतली"` | Preserves `500 g` slot across turns and adds `500 g` Kaju Katli once clarified |
| `grocery` | `"do Good Day"` → `"pachaas wala"` | Persists `AMBIGUOUS_SKU` across G01/G02/G03 (`₹0`), then resolves to 2 × `Good Day ₹50` (`10000` paise) |
| `grocery` | `"do kilo chawal aur teen Maggi chaudah wale"` → `"Maggi teen nahi chaar kar do"` | Adds G06 (2000 g) + G04 (3 packets), validates prior qty 3 and sets G04 to 4 (`39600` paise / `₹396.00`) |

### Known limitations & unsupported patterns

- **Unsupported compound numbers:** Ambiguous modifier combinations such as standalone `"sawa teen"` / `"pauna do"` or mixed `"पौने 750"` are explicitly flagged (`UNSUPPORTED_NUMBER` or pending confirmation) rather than guessed.
- **No spoken price overrides:** Spoken prices on known items (`"two samose at zero rupees"`) are rejected (`PRICE_OVERRIDE_NOT_ALLOWED`); unknown items with spoken prices remain pending (`UNKNOWN_PRODUCT`) without inventing rates.
- **Bounded deterministic grammar:** Arbitrary free-form conversation (`NO_ACTION`, non-mutating), standalone payment-confirmation phrases (`"pay the bill using cash"`), negations (`"do not add two samose"`), inputs over 500 characters, and inputs with more than 12 clauses are safely rejected.

### M5 automated verification & historical baselines

- **M5 automated suite (Vitest + Playwright + Next.js):** `231/231` Vitest tests passed (`24` test files covering commerce, database, management aggregations/isolation, voice session/capture, pure NLP, and command/dialogue integration), `28/28` Playwright tests passed (`foundation.spec.ts`, `counter.spec.ts`, and `management.spec.ts` across desktop & mobile), `npm run typecheck`, `npm run lint` (`--max-warnings=0`), `npm run build`, `docker compose config --quiet`, and isolated Docker runtime acceptance passed on Node `22.23.5`.
- **Remaining limitations:** Live microphone acceptance for the latest M4.4.4 phonetic fixes remains pending human counter testing (`tests/manual/m4-microphone-checklist.md`); store currency/precision remain read-only once financial history exists; and invoice printing relies on `@media print` receipt formatting.
- **M3 reference measurements (Node `22.23.5`):** Pure parser + matcher latency (1,000 runs across 10 commands after warm-up): `p50 = 0.009 ms`, `p95 = 0.211 ms`, `max = 1.475 ms`; Docker HTTP `/commands` end-to-end (`scripts/verify-intelligence.mts`): `p50 = 9.419 ms`, `p95 = 67.356 ms`.

### Reproduce the production sale checks

Use a fresh Compose project name beginning with `verbl-m2-` and an unused alternate loopback port. In PowerShell, for example, the following verifies the sweet-shop cash sale, grocery credit sale and repayment against an isolated named volume, then checks their persistence after restart.

The M2 production check recorded a ₹1,040 cash sale in the sweet shop and a ₹260 credit sale in the grocery store. A confirmed ₹60 digital repayment left ₹200 outstanding and grocery gross sales at ₹260. The invoices, stock balances and ledger survived a container restart. Identical retries returned the original records.

```powershell
$env:VERBL_PORT = "39463"
docker compose -p verbl-m2-example up --build -d --wait
node scripts/verify-commerce.mts exercise verbl-m2-example
docker compose -p verbl-m2-example restart app
docker compose -p verbl-m2-example up -d --wait
node scripts/verify-commerce.mts verify verbl-m2-example
docker compose -p verbl-m2-example stop
```

## Round 2 submission requirements

| Official requirement | Current implementation |
| --- | --- |
| Public GitHub project | [Tawanode/verbl on GitHub](https://github.com/Tawanode/verbl) is public. |
| Docker setup file named `docker-compose.yml` | The repository uses this single Compose file. |
| Application port published through Compose | The default mapping is `127.0.0.1:3000:3000`. The server listens on `0.0.0.0:3000` inside the container. |
| Exposed port opens the actual application | The root URL opens the Verbl Live Counter workspace. |
| Main screen opens without secret API keys | The default Compose service starts without secret credentials, `.env` files, or Python/Whisper dependencies. |
| Include `.env.example` when environment variables are used | It contains only the optional `VERBL_PORT=3000` default. |
| Startup without an `.env` file | Compose uses built-in defaults for zero-file startup. |
| Approximately 300 or more lines of original code written during the hackathon | M2 alone adds at least 1,740 original application source lines under the count below. |

### Original application source count

The M2 checkpoint adds 1,740 counted lines across 26 new TypeScript files under `src/` compared with M1 (`c3a41a8`). This is a lower bound that excludes edits to existing source, all M0 and M1 code, starter-template code, tests, verification scripts, tooling, dependencies, lockfiles, generated files and documentation. In each included file, count physical lines containing a letter or digit after excluding standalone comment lines. Blank and punctuation-only lines contribute zero.

```powershell
$m2Files = git diff --name-only --diff-filter=A c3a41a8 HEAD -- src
($m2Files | ForEach-Object {
  git show "HEAD:$_" | Where-Object { $_ -match '[\p{L}\p{N}]' -and $_ -notmatch '^\s*(//|/\*|\*)' }
} | Measure-Object -Line).Lines
```

## M1 dependency audit

On 28 November 2026, `npm audit` reported four moderate entries on one development dependency chain. The underlying advisory affects the esbuild development server. Verbl uses Drizzle Kit to generate migrations and runs the resulting SQL through its SQLite migration runner. The standalone production container does not ship this tooling. `npm audit --omit=dev` reported zero vulnerabilities.

| Locked package | Audit finding |
| --- | --- |
| `esbuild@0.18.20` (nested under `@esbuild-kit/core-utils`) | Affected by [GHSA-67mh-4wv8-2f99](https://github.com/advisories/GHSA-67mh-4wv8-2f99). |
| `@esbuild-kit/core-utils@3.3.2` | Includes the affected esbuild version. |
| `@esbuild-kit/esm-loader@2.6.5` | Pulls in the affected core-utils chain. |
| `drizzle-kit@0.31.11` | Pulls in the affected loader for development tooling. |

npm proposed replacing Drizzle Kit with `0.18.1`, a breaking downgrade. M1 retains the verified lockfile.

## M0 verification record

On 28 November 2026, Node 22.23.5 passed a strict-peer lockfile install, type checking, lint, both Vitest tests, both Chromium smoke tests and the production build. Docker Engine 29.9.3 and Compose 5.7.1 built and started the app on Linux/amd64 without an environment file. The production screen and health route returned HTTP 200. A temporary file survived container removal and recreation on the named volume and was then removed.

The clean-source build used a copy of the Git-visible workspace files while the repository awaited its first commit. npm reported ESLint 9.39.5 as out of support. The React, import and accessibility plugins in the pinned Next ESLint configuration still declare a maximum supported ESLint major of 9.
