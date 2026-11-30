# Verbl — Words into action.

**Verbl** (`verbl.`) is a multilingual voice-first commerce operating system built for live merchant counters where barcode scanning is slow or unavailable—such as sweet shops, kirana stores, loose-weight grocers, bakeries, and multi-variant neighborhood retail.

Verbl turns conversational **Hindi, English, and Hinglish** speech into server-validated billing actions (`ADD_ITEM`, `SET_QUANTITY`, `INCREMENT_QUANTITY`, `DECREMENT_QUANTITY`, `REMOVE_ITEM`, `QUERY_CART`, `UNDO`, `PREPARE_CHECKOUT`, and voice-controlled checkout) backed by an atomic SQLite commerce engine—without mandatory API keys, external databases, or cloud LLM calls.

---

## Product problem & voice-first solution

At busy retail counters handling loose weighted sweets, unpacked groceries, and multi-price packs (`₹5` / `₹10` / `₹20` / `₹50`), barcode scanners cannot scan mithai trays or loose sugar, and manual POS search slows queues down. Verbl lets the merchant speak naturally—combining weights (`750 gram`, `साढ़े सात सौ ग्राम`, `आधा किलो`), counts (`Soap bar` → defaults to `1`), and price-point variants (`Good Day pachaas wala`) in a single sentence—while keeping every price, total, stock balance, and financial record server-authoritative and operator-confirmed.

---

## Implemented features (Round 2 prototype)

- **Two complete seeded business profiles (40 active SKUs):** `Sweet shop` (`sweets`, 20 SKUs across `S01`–`S20`) and `General store` (`grocery`, 20 SKUs across `G01`–`G20`), including Hindi/English/Hinglish aliases, strict store isolation, and custom merchant-created products (`/inventory`).
- **Deterministic multilingual billing engine (`src/intelligence/`):**
  - Supports **English** (`en-IN`), **Hindi Devanagari + numerals** (`hi-IN`), and **Hinglish** seamlessly across all seeded and merchant-added SKUs.
  - Understands implicit verb-free orders (`"1 किलो काजू कतली"`, `"Soap bar"`), natural compound quantities (`साढ़े`, `सवा`, `पौने`, `डेढ़`, `ढाई`, `1/2`, `0.75`), contextual item math (`"Make lassi half"`, `"काजू कतली का आधा कर दो"`), negations/corrections (`"Maggi teen nahi chaar kar do"`, `"Do not add soap"`), availability questions (`"Do you have Soap bar?"` safely rejected as non-mutating), read-only cart queries, and reversible draft `UNDO`.
- **Intelligent default quantities & minimal clarifications:**
  - Unambiguously resolved `COUNT` products (`Soap bar`, `Samosa`, `Salt packet`, `Rasmalai box`, custom `piece`/`packet`/`box` products) default cleanly to quantity **`1`** without prompting, and repeating them increments cart quantity.
  - Continuous measurement products (`MASS`, `VOLUME`, `LENGTH`—e.g. `Sugar`, `Milk`, `Kaju Katli`, `Lassi`, custom meter items) still clarify weight/volume/length when omitted.
  - Multi-variant `COUNT` families (`Good Day`, `Maggi`, `Parle-G`) retain spoken quantity (or default `1` when omitted, e.g. `"And one good date and rupees"`) and ask focused variant clarification (`"Which Good Day variant? ₹10, ₹20 or ₹50?"`) without guessing the cheapest variant.
- **Voice-controlled checkout & silent checkout mode:**
  - `F8` desktop keyboard shortcut toggles continuous listening across `CART_BILLING`, `CHECKOUT_REVIEW`, `CHECKOUT_CONFIRMATION`, and `SALE_COMPLETED` (single shared `VoiceSessionController` lifecycle, ignoring key-repeat hold events).
  - **Silent checkout (`CHECKOUT_REVIEW`, `CHECKOUT_CONFIRMATION`, `SALE_COMPLETED`):** TTS speech synthesis is cancelled on checkout entry and muted throughout checkout and post-checkout so the operator can speak commands cleanly (`"Cash"`, `"UPI"`, `"Credit"`, `"Cash received"`, `"UPI हो गया"`, `"Customer name Ramesh"`, `"Create a new customer"`, `"Confirm sale"`, `"Back to cart"`, `"Print receipt"`, `"Start a new bill"`), automatically restoring the user's `Essential`/`Voice`/`Silent` feedback mode upon returning to the cart.
- **Interim-transcript & financial safety safeguards:**
  - Unfinalized interim speech transcripts are display-only and **never** auto-execute cart mutations, payment acknowledgements, customer creation, credit assignment, or sale confirmation. Stalled or interrupted unfinalized hypotheses are staged safely in a non-destructive banner requiring explicit operator **`Confirm & run`** or **`Dismiss`**, and superseded immediately if a genuine finalized transcript arrives (for example, interim `"Confirm sale"` followed by finalized `"Do not confirm the sale"`).
  - Server-authoritative minor-unit integer arithmetic (`paise`), SHA-256 quote fingerprints, atomic SQLite sale + stock movement + payment/credit transactions, duplicate request idempotency, immutable invoice snapshots, and operator-attested cash/digital settlement separation.
- **Full business workspace & Judge Guide:**
  - Seven Next.js App Router pages: `/` (`Live Counter`), `/overview`, `/inventory`, `/customers` (ledger & repayments), `/transactions`, `/settings`, and `/guide` (`Judge Guide & Text Playground`).

---

## Technology stack & architecture

- **Runtime & Framework:** Node.js `22.23.5` (Docker baseline), Next.js 16 App Router (TypeScript), React 19, Tailwind CSS v4, Lucide icons.
- **Persistence & Schema:** SQLite (`better-sqlite3` with `foreign_keys = ON`, `WAL` mode, `STRICT` tables), Drizzle ORM, versioned SQL migrations (`drizzle/`).
- **Speech & Intelligence:** Deterministic pure-TypeScript NLP pipeline (`normalizer` → `numbers` & `units` → `parser` → `catalogue-matcher` → `context-resolver` → `feedback` + `Fuse.js` fuzzy candidates), Browser `SpeechRecognition` / `webkitSpeechRecognition` + `speechSynthesis`, optional FastAPI + `faster-whisper` (`medium` / `small`) sidecar (`speech-service/`).
- **Verification:** Vitest (unit + SQLite/API integration), Playwright (desktop & mobile Chromium E2E), ESLint (`--max-warnings=0`), `tsc --noEmit`, Docker Compose.

```text
verbl/
├── src/
│   ├── app/                  # Next.js routes & /api/v1/* handlers (Node runtime)
│   ├── components/           # Shared navigation & app shell
│   ├── features/             # Live Counter, Checkout, Invoice, Management, Judge Guide UI
│   ├── domain/               # Framework-free integer money, canonical units & basis rules
│   ├── application/          # Store-scoped cart & checkout application services and DTO contracts
│   ├── infrastructure/db/    # SQLite connection, migrations, seeders & transactional repositories
│   ├── intelligence/         # Deterministic EN/HI/HG NLP parser, matcher, resolver & checkout commands
│   ├── voice/                # Speech providers, session controller, provenance guard & F8 shortcut
│   ├── server/               # HTTP handler validation & safe error mapping
│   └── shared/               # Shared contract utilities
├── drizzle/                  # Versioned SQLite migrations & snapshots
├── scripts/                  # DB CLI, commerce & intelligence verification helpers
├── speech-service/           # Optional Python Faster Whisper FastAPI sidecar
├── tests/                    # Unit, SQLite integration & Playwright E2E suites
├── docs/                     # Foundational PRD, architecture, database, voice, design, testing & roadmap specs
├── Dockerfile                # Multi-stage Node 22.23.5 standalone container
└── docker-compose.yml        # Zero-key default app service + optional speech profile
```

---

## Quick start with Docker (Zero API keys required)

Verbl starts cleanly out of the box with **no `.env` file, no paid API keys, no external database, and no Python/GPU setup**.

```sh
docker compose up --build -d --wait
```

- **Default application URL:** [http://localhost:3000](http://localhost:3000) (`127.0.0.1` on the local machine; Compose publishes `VERBL_HOST_BIND` defaulting to `0.0.0.0` on port `${VERBL_PORT:-3000}` so external or VM evaluators can also reach it—set `VERBL_HOST_BIND=127.0.0.1` in `.env` or your shell to restrict to loopback).
- **Health endpoint:** [http://localhost:3000/api/v1/health](http://localhost:3000/api/v1/health) (`HTTP 200`, `ready: true`, `migrated: true`, `seeded: true`).
- **Persistence:** SQLite data is stored at `/app/data/store.db` on the named `verbl_data` Docker volume. Ordinary `docker compose down` or `--force-recreate` preserves all invoices, stock movements, and customer balances. Never pass `-v` unless resetting disposable evaluation data.

Optional settings are documented in [.env.example](.env.example).

> **Accessibility & security note (trusted local evaluation only):** By default Compose publishes the app on **all host interfaces** (`VERBL_HOST_BIND` defaults to `0.0.0.0`, host port `${VERBL_PORT:-3000}`, container `0.0.0.0:3000`) so VM/container evaluators can reach it. Anyone who can reach that host port can read and **mutate** the demo data. **Verbl has no production authentication, no multi-tenant access control, and no payment-gateway verification** (cash/digital payment records are operator confirmations, not bank/PSP reconciliation; digital/UPI is operator-attested, not verified settlement). **Do not expose this prototype as a public production service.** On a shared machine, restrict it to loopback with `VERBL_HOST_BIND=127.0.0.1`, keep sensitive customer data out, and use fictional data only.

### Optional Local Faster Whisper sidecar

Verbl uses Browser `SpeechRecognition` by default. To test local VAD chunked Whisper transcription without browser cloud STT, run the optional FastAPI service documented in [speech-service/README.md](speech-service/README.md) (or `docker compose --profile speech up --build`) and configure `VERBL_ASR_ENDPOINT`. Default Docker evaluation does not require Python or Whisper weights.

---

## Local development & test commands

Use Node `22.23.5` (matching [.nvmrc](.nvmrc)). On Windows PowerShell with restricted script policies, use `npm.cmd` and `npx.cmd`.

```sh
npm ci --ignore-scripts
npm run dev
```

Sequential verification gates (avoid running `test:e2e` and `build` concurrently):

```sh
npm run typecheck
npm run lint
npm test
npm run test:e2e
npm run build
docker compose config --quiet
```

---

## Usage guide: Profiles, voice commands & fallbacks

### Business profiles

- **Sweet shop (`sweets`):** Peda, Kaju Katli, Motichoor Laddu, Samosa, Kachori, Gulab Jamun, Rasmalai box, Lassi, Gift Box small, etc.
- **General store (`grocery`):** Good Day (`₹10` / `₹20` / `₹50`), Maggi (`₹14` / `₹28`), Parle-G (`₹5` / `₹10` / `₹50`), Soap bar (`₹35`), Salt packet (`₹25`), Detergent packet (`₹50`), Sugar, Basmati Rice, Wheat Flour, Milk, Mustard Oil, etc.

### Keyboard shortcut, default rules & checkout flow

- **Start / Stop mic:** Press **`F8`** on desktop (or click **Start listening** / **Stop listening**). Continuous listening stays off on refresh and store switch until intentionally started.
- **Default `COUNT` quantity & variants:**
  - Saying `"Soap bar"`, `"Samosa"`, or `"रसमलाई का डब्बा"` adds quantity `1` immediately.
  - Saying `"Sugar"`, `"Milk"`, or `"Kaju Katli"` prompts for quantity (`"How much Sugar would you like?"` / `"कितनी Kaju Katli?"`).
  - Saying `"And one good date and rupees"` retains quantity `1` and asks `"Which Good Day variant? ₹10, ₹20 or ₹50?"`. Reply with `"Ten rupees"`, `"The ten-rupee one"`, `"Twenty"`, `"Fifty wala"`, or `"दस वाला"`.
- **Sample commands (Hindi, English, Hinglish):**
  - **Order & math (multi-product ordering; one utterance can add several items, set/remove quantities, or apply contextual transforms):** `"चार समोसे डाल दो"`, `"सवा सात सौ ग्राम काजू कतली डाल दो"`, `"ek kilo basmati chawal daal do"`, `"Make lassi half"`, `"Maggi teen nahi chaar kar do"`.
  - **Queries & Undo:** `"कितने पैसे हुए?"`, `"What is the total?"`, `"Undo"`, `"पिछला काम वापस कर दो"`.
  - **Silent Checkout:** `"Give me the bill"` / `"बिल बना दो"` → `"Cash"` / `"UPI"` / `"Credit"` → `"Cash received"` / `"कैश मिल गया"` (or `"Customer name Ramesh"` / `"Create a new customer"`) → `"Confirm sale"` / `"बिल कन्फर्म कर दो"` → `"Print receipt"` / `"Start a new bill"`.
- **Text & manual fallbacks:** Use **`Type a command`**, **`Edit & resend`**, clarification chips, or **`Add item`** whenever Web Speech API is unavailable, mic permission is denied, or shop noise interferes.
- **Judge Guide (`/guide`):** Visit `/guide` for pre-loaded multi-step Scenarios A–H and an isolated `playground-` cart that executes live `/commands` calls without touching your active Live Counter draft.

---

## Verification & acceptance summary

- **Final M7.3/M7.4 automated verification (pinned Node `22.23.5`):**
  - `npm run typecheck` (`tsc --noEmit`): **0 errors**
  - `npm run lint` (`eslint . --max-warnings=0`): **0 errors, 0 warnings**
  - `npm test`: **374 / 374 Vitest tests passed across 48 test files** (reconciled with the earlier M7.2.13 baseline of 365 tests across 50 files: 3 temporary zero-assertion scratch diagnostic files `zz-probe-*` containing 3 probe tests were removed during release hygiene cleanup, `tests/unit/interim-safety-m73.test.ts` +7 interim/financial safety tests and additional M7.3 assertions brought the net total to 374 across 48 files with zero regression coverage lost)
  - `npm run test:e2e`: **56 / 56 Playwright E2E tests passed** across Desktop & Mobile Chromium (`430` combined automated tests)
  - `npm run build` (`next build`): **passed** with **0** hits for `__VERBL_TEST_SPEECH_PROVIDER__` or `__VERBL_TEST_FEEDBACK_PROVIDER__` across compiled `.next/static`, `.next/server`, and served production bundles
  - `docker compose config --quiet` & `git diff --check`: **passed**
- **Conservative original source line count:** **`22,562`** non-comment alphanumeric lines across **`105`** source files under `src/` (`*.ts`, `*.tsx`, `*.mts`, `*.css`, excluding `node_modules`, `.next`, tests, lockfiles, skills, generated artifacts, and documentation).
- **Fresh isolated Docker acceptance:** Verified on an uncached clean release-candidate build (`docker compose build --no-cache`, zero `.env`, zero API keys, zero Python/GPU/model downloads), confirming HTTP `200` on main routes and `/guide`, `ready: true` / `migrated: true` / `seeded: true` on `/api/v1/health`, `20` Sweet Shop + `20` General Store SKUs, `31 / 31` live HTTP billing/checkout/credit/repayment/inventory checks, `0` SQLite `foreign_key_check` violations across 20 tables, and full data persistence across `--force-recreate`.
- **Operator-reported physical microphone acceptance (human counter testing; automated CI tests mock browser Web Speech events and do not verify physical microphone hardware):**
  - **M7.2.7B physical microphone acceptance:** `14 / 14` passed.
  - **M7.2.13 General Store physical microphone acceptance:** `16 / 16` passed.
  - **Final M7.3 Round 2 physical microphone acceptance:** Confirmed by the human operator prior to final release publication.

---

## Honest prototype limitations & compliance notes

- **Speech recognition caveats:** Browser `SpeechRecognition` supports one selected locale per active recognition session (`en-IN` or `hi-IN`), depends on user microphone hardware/permissions and ambient noise, and relies on browser vendor STT services (which may require internet even after Docker startup). Automated Playwright speech tests simulate Web Speech events and do not measure real acoustic accuracy; every possible spoken phrase is not guaranteed to parse cleanly, though text and manual billing fallbacks always remain available.
- **Local evaluation security scope:** Verbl is designed for trusted single-counter demo evaluation—there is no multi-tenant login/authentication system on its published port, digital/UPI payment status reflects operator confirmation rather than live bank/PSP webhook reconciliation, and receipt printing uses browser `window.print()`. Third-party license notices for vendored development tooling are preserved in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- **Competition compliance uncertainty:** Official external hackathon competition rules URLs and formal AI-coding disclosure forms have not been independently verified online against this workspace.

---

## Round 3 commercial roadmap

After Round 2 validation: multi-speaker merchant field trials, customizable hybrid on-device ASR/language packs, merchant authentication & role-based access control, GST/tax & ERP/tally integration, live PSP/UPI webhook reconciliation, and verified-order customer self-checkout flows.
