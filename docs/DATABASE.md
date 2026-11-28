# Verbl — Database Design & Integrity Specification

**Version:** 1.0 | **Date:** 28 November 2026 | **Release:** Round 2 prototype

**Status:** Implementation specification, not deployed application code. Authority: `docs/PRD.md` and `docs/ARCHITECTURE.md` v1.0. This document defines the persistence contracts for the modular monolith, with SQLite, better-sqlite3 and Drizzle. Self-checkout, full accounting, production taxes and enterprise administration remain out of scope.

## 1. Design objectives

- One generic catalogue and transaction model across industries; no required barcode.
- Durable drafts, pending clarifications, contextual corrections and safe retries.
- Exact monetary arithmetic, canonical quantities, immutable historical invoices.
- Atomic checkout and repayments, auditable stock, derived customer balances.
- Store isolation even in the trusted local demo; no production authentication claim.
- Two fully tested profiles (sweets and grocery), with hardware/textiles as optional P1 seed profiles.

## 2. Storage conventions

Use SQLite STRICT tables where compatible with the pinned SQLite/Drizzle migration toolchain; otherwise preserve explicit type CHECKs in reviewed SQL migrations. Enable `PRAGMA foreign_keys=ON`, WAL, and `busy_timeout=5000` on connection initialization. Use a single persistent file at `/app/data/store.db`. Do not open the database during Next.js build. All repositories are server-only and take storeId explicitly.

IDs are opaque TEXT UUIDs generated server-side; deterministic seed IDs may be readable strings. UTC timestamps are INTEGER epoch milliseconds, not local date strings. Store timezone is IANA (demo `Asia/Kolkata`); calculate business-day boundaries in the application and query UTC ranges. Boolean values are integer 0/1. All JSON columns are TEXT validated by Zod, with `json_valid` checks if supported by the tested SQLite build. Use parameterized queries only.

Notation below: `!` required; `?` nullable; PK primary key; UQ unique; FK foreign key. Unless specified, IDs and strings are TEXT, monetary/quantity/version/timestamp fields INTEGER. Each store-owned table has `store_id!` referencing stores(id), `id! PK` and `UNIQUE(store_id,id)`. All references between store-owned rows use composite `(store_id, referenced_id)` FKs to `(store_id,id)`; no cross-store references. Default deletion policy RESTRICT; archive catalogue/customers instead of deleting. Cascading destructive demo reset is not a normal domain operation.

## 3. Entity relationship model

```mermaid
erDiagram
    stores ||--o{ products : owns
    products ||--o{ product_variants : contains
    product_variants ||--o{ product_aliases : resolves
    stores ||--o{ customers : owns
    stores ||--o{ carts : owns
    customers o|--o{ carts : assigned
    carts ||--o{ cart_items : contains
    carts ||--o{ pending_clarifications : awaits
    carts ||--o{ command_receipts : processes
    carts ||--o{ cart_actions : records
    product_variants ||--o{ cart_items : references
    carts ||--o| invoices : finalizes
    invoices ||--|{ invoice_items : snapshots
    product_variants ||--o{ invoice_items : references
    invoices o|--o{ payments : collects
    customers o|--o{ payments : pays
    customers ||--o{ ledger_entries : accrues
    invoices o|--o{ ledger_entries : creates
    payments o|--o{ ledger_entries : settles
    product_variants ||--o{ inventory_movements : tracks
    invoice_items o|--o{ inventory_movements : deducts
    stores ||--o{ operation_receipts : deduplicates
    carts ||--o{ voice_events : observes
```

Relationships shown are logical; enforce the more restrictive conditional rules in sections 5–10.

## 4. Universal catalogue schema

| Table | Columns (in addition to common keys) | Constraints / purpose |
|---|---|---|
| `stores` | name!, industry!, currency_code!, currency_scale!, locale!, timezone!, is_demo!, created_at! | ISO currency code validated in service; scale 0–3; store currency immutable after first financial record |
| `products` | name!, normalized_name!, category?, brand?, active!, created_at!, updated_at! | Product family; no price or stock at family level |
| `product_variants` | product_id!, sku!, label!, barcode?, attributes_json!, dimension!, display_unit!, price_basis_qty!, rate_minor!, stock_qty!, low_stock_qty!, revision!, active!, created_at!, updated_at! | FK product; UQ store/sku; optional UQ store/barcode for non-null barcode; positive basis; nonnegative rate/stock/threshold; revision >= 1 |
| `product_aliases` | variant_id!, alias!, normalized_alias!, locale!, source!, created_at! | FK variant; UQ store/variant/normalized_alias/locale; source SEED or MERCHANT_CONFIRMED; same alias may intentionally refer to multiple variants |

A product family with one variant still uses the same model. Example: Good Day is one product with three count variants. Each has its own SKU, sale rate and stock. Family names may return several variants. Merchant-confirmed aliases (P1) are store-scoped and never silently overwrite another candidate. Match active products and active variants only. Archive does not erase history. Do not equate MRP with current selling price; explicit price-point labels or attributes distinguish variants, and authoritative sale rates come from catalogue.

### Canonical unit model

| Dimension | Stock base unit | Typical price basis | Examples |
|---|---|---|---|
| COUNT | piece | 1 | piece, packet, box (one explicitly configured sellable variant) |
| MASS | gram | 1000 | kg of sweets or loose grains |
| VOLUME | millilitre | 1000 | litre of loose liquid |
| LENGTH | centimetre | 100 | metre of fabric |

`dimension` enum COUNT/MASS/VOLUME/LENGTH. Derive base unit from dimension, not independent editable text. `display_unit` must be compatible with dimension and price basis. A packet of biscuits is a count SKU; do not assume its contents can be sold by weight. Reject unsupported precision rather than silently rounding quantities. Once a variant has movements or invoice references, its dimension cannot change: create a new variant for different units. A fixed price per box or packet uses COUNT and basis 1.

### Money and quantity rules

Use integers throughout persistence and JSON; check safe bounds. Proposed limits: quantity/basis <= 1,000,000,000 base units; individual rates and monetary amounts <= 1,000,000,000,000 minor units; aggregate totals also checked against same money limit. All are implementation safety limits, not market limits. Use BigInt intermediate multiplication and division. For nonnegative inputs:

```ts
const numerator = BigInt(qtyBase) * BigInt(rateMinor);
const divisor = BigInt(priceBasisQty);
const lineMinor = (2n * numerator + divisor) / (2n * divisor);
// Validate range before conversion to Number; sum rounded line totals.
```

Example: 750 g Kaju Katli at 100000 paise/1000 g = 75000 paise. 500 g Laddu at 40000/1000 = 20000. Six samosas at 1500/1 = 9000. Invoice total = 104000 paise (₹1,040). No binary floating-point for pricing; parse quantities from decimal strings or exact rational values. Tax/discount/dynamic rate engines are not part of P0.

## 5. Customers and draft state

| Table | Columns | Constraints / purpose |
|---|---|---|
| `customers` | name!, phone?, active!, created_at!, updated_at! | Customer ID, not name, identifies credit account. Duplicate names allowed; clarify ambiguous matches. Phone optional, no real PII in demo. |
| `carts` | customer_id?, status!, version!, created_at!, updated_at!, closed_at? | FK customer; OPEN/SUSPENDED/CHECKED_OUT/CANCELLED; version >= 0; checkout only OPEN |
| `cart_items` | cart_id!, variant_id!, qty_base!, created_at!, updated_at! | FK cart/variant; UQ store/cart/variant; positive quantity; rate derived live from catalogue |
| `pending_clarifications` | cart_id!, originating_command_id!, clause_index!, kind!, proposal_json!, candidate_ids_json!, status!, created_at!, resolved_at? | FK cart and command receipt; UQ store/cart/command/clause; kind AMBIGUOUS_SKU/UNKNOWN_PRODUCT/AMBIGUOUS_TARGET/INVALID_UNIT/OTHER; status OPEN/RESOLVED/DISCARDED |
| `cart_actions` | cart_id!, action_group_id!, sequence!, action_type!, before_json!, after_json!, undone_at?, created_at! | FK cart; UQ store/cart/sequence; reversible group snapshots contain IDs/quantities/pending state only; no full transcripts |
| `command_receipts` | cart_id!, command_id!, request_hash!, source!, outcome_json!, resulting_version!, created_at! | FK cart; UQ store/cart/command_id; source VOICE/TEXT/TOUCH; command_id supplied by client, stable across retry |

One open cart is enough for P0; P1 adds suspend/resume and switching. All mutations enforce expected cart version; version increments once per committed action group, including clarification changes and undo. An utterance can apply independently resolved clauses and persist unresolved clauses together. A duplicate ID with the same canonical request hash returns original outcomes plus current snapshot, without applying actions again. Different content with same ID returns conflict. Do not deduplicate by transcript text: deliberate repetitions are legitimate.

Persist minimal structured proposals, not full raw transcripts. Candidate IDs stored in JSON are suggestions, not trusted FKs: resolve and scope-check again on confirmation. Pending clarification's originating command reference can use `(store_id,cart_id,command_id)` to the receipt UQ; insert receipt before clarification within the same transaction, then update its outcomes before commit. Unknown item cannot be charged until it is resolved to a valid catalogue variant or explicitly discarded. P0 manual resolution may create a validated catalogue variant using Inventory and then resolve the pending item; no invented prices.

Undo restores the last reversible action group in one transaction; mark it undone, append an undo audit record, increment cart version, and do not treat undo itself as a reversible sale. Restore prior pending states as necessary; revalidate active references. Undo never affects committed invoice or stock. Do not reuse closed cart IDs. On restart, reconstruct drafts from persisted rows; microphone session state stays client-side and is never auto-resumed.

## 6. Invoice and payment schema

| Table | Columns | Constraints / purpose |
|---|---|---|
| `invoices` | cart_id!, customer_id?, invoice_number!, currency_code!, currency_scale!, store_name_snapshot!, customer_name_snapshot?, total_minor!, settlement_kind!, issued_at! | FK cart/customer; UQ store/cart and store/invoice_number; settlement CASH/DIGITAL/CREDIT (SPLIT only P2); nonnegative total; immutable |
| `invoice_items` | invoice_id!, variant_id!, line_no!, product_name_snapshot!, variant_label_snapshot!, sku_snapshot!, dimension_snapshot!, display_unit_snapshot!, qty_base!, price_basis_qty!, rate_minor!, line_total_minor! | FK invoice/variant; UQ store/invoice/line_no; positive qty/basis; nonnegative money; immutable |
| `payments` | invoice_id?, customer_id?, purpose!, method!, amount_minor!, status!, external_reference?, confirmed_at!, created_at! | FK invoice/customer; purpose SALE/REPAYMENT; method CASH/DIGITAL; status CONFIRMED only P0; positive amount; SALE requires invoice; REPAYMENT requires customer and no invoice |
| `ledger_entries` | customer_id!, invoice_id?, payment_id?, kind!, amount_minor!, created_at! | FK customer/invoice/payment; kind CREDIT_SALE/REPAYMENT; positive amount; CREDIT_SALE requires invoice and no payment; REPAYMENT requires payment and no invoice; UQ store/invoice for non-null invoice; UQ store/payment for non-null payment |
| `operation_receipts` | operation!, request_key!, request_hash!, result_id!, created_at! | UQ store/operation/request_key; operation CHECKOUT/REPAYMENT/STOCK_ADJUSTMENT; result points to invoice/payment/movement according to operation, validated by service |
| `invoice_sequences` | store_id PK/FK, next_number! | positive counter, incremented in checkout transaction; no MAX+1 outside transaction |

Invoice display reference e.g. `VBL-000001` is unique within store, not globally; use internal ID for API. Snapshot currency, names, SKU and rates so edits cannot rewrite history. Invoice line sum equals invoice total. Print demo/non-tax invoice, show recorded settlement and original credit status; later repayments reduce account balance, not the historical invoice amount. Do not imply tax compliance. Payment records are operator-confirmed records, not proof of external settlement by Verbl.

P0: cash or digital invoice has exactly one confirmed sale payment equal to total (zero-total invoice may have no payment); credit invoice has one credit ledger entry equal to total, with identified customer (reject zero credit). No unpaid digital invoice in P0: stay in review until confirmed. P2 split payment requires explicit schema/service upgrade and sum-of-payments-plus-credit checks. No simulated gateway webhook.

## 7. Inventory and operational telemetry

| Table | Columns | Constraints / purpose |
|---|---|---|
| `inventory_movements` | variant_id!, invoice_item_id?, kind!, delta_qty!, balance_after!, reason?, created_at! | FK variant/invoice item; kind OPENING/SALE/ADJUSTMENT; delta nonzero, balance >=0; SALE negative and requires invoice item; OPENING positive; ADJUSTMENT requires reason; UQ store/invoice_item for non-null values |
| `voice_events` | cart_id!, command_id!, source!, intent_summary!, outcome!, latency_ms!, error_code?, created_at! | FK cart and command receipt via store/cart/command; UQ store/cart/command; nonnegative latency; no raw audio, customer names or full transcript |
| `seed_profiles` | store_id PK/FK, seed_version!, initialized_at! | Marker prevents reseeding after restart; insert only after complete seed transaction |

Stock balance is cached in variant.stock_qty and every change has a movement in the same transaction. Reconciliation: stock_qty = SUM(delta_qty) for variant, starting at zero. Do not edit stock directly via catalogue PATCH. Use stock adjustment endpoint with signed quantity delta, reason and idempotency key. Negative stock forbidden. For sale, ensure movement.variant_id equals invoice item's variant and delta equals negative invoiced quantity. A zero opening balance needs no movement. Do not reserve stock on cart edits; check current stock at checkout. Multiple drafts may contain the same available stock; first successful checkout wins. Keep telemetry minimal; do not claim latency values represent audio processing unless actually measured.

## 8. Database constraints and indexes

Generate schema in `src/infrastructure/db/schema.ts` and review committed migrations under `drizzle/`. Map the common key convention to Drizzle `unique` and `foreignKey` definitions; add explicit SQL CHECK constraints in migration if ORM cannot express them. Required indexes (prefix store_id unless indicated):

| Table | Index keys / special uniqueness |
|---|---|
| products | active, normalized_name |
| product_variants | product_id, active; active, sku; partial unique barcode WHERE barcode IS NOT NULL |
| product_aliases | normalized_alias, locale; variant_id |
| customers | name; phone (nonunique) |
| carts | status, updated_at; customer_id |
| cart_items | cart_id, variant_id (unique); variant_id |
| pending_clarifications | cart_id, status |
| cart_actions | cart_id, sequence (unique) |
| command_receipts | cart_id, command_id (unique) |
| invoices | issued_at, id; customer_id, issued_at; cart_id unique; invoice_number unique |
| invoice_items | invoice_id, line_no (unique); variant_id |
| payments | purpose, status, confirmed_at; invoice_id; customer_id, confirmed_at |
| ledger_entries | customer_id, created_at; partial unique invoice_id; partial unique payment_id |
| inventory_movements | variant_id, created_at; partial unique invoice_item_id |
| operation_receipts | operation, request_key (unique) |
| voice_events | cart_id, command_id (unique); created_at |

Index composite FK child keys where existing index does not cover them. Avoid redundant indexes if a UQ already covers query. Enforce NOT NULL and enum checks, numeric range checks, nonnegative stock and positive quantities. Cross-row totals, matched customer/variant references, allowed state transitions and ledger balances require service validation inside transactions; do not pretend ordinary CHECK constraints enforce them. Optional triggers rejecting invoice UPDATE/DELETE can be added after testing reset/migration behavior; normal repositories must expose no destructive invoice mutations.

## 9. Transaction algorithms and concurrency

### 9.1 Cart commands

Parse outside the write transaction when necessary; load store-scoped context and capture version. In a short `BEGIN IMMEDIATE` transaction (better-sqlite3 transaction.immediate or equivalent verified adapter), check receipt first, recheck version and catalogue resolution, apply valid actions, persist pending records and audit, increment version, persist outcomes. If catalogue changed in the meantime, re-resolve or reject with conflict. Return authoritative cart snapshot. No network awaits inside transaction.

### 9.2 Quote and checkout

Quote is read-only: compute a canonical ordered representation of store/currency/cart/version, line IDs, variant revisions, quantities, rates, price bases, totals and customer/payment selection. Return SHA-256 quote fingerprint with visible review. This fingerprint is a stale-review detector, not authentication. Checkout accepts key, expectedVersion, quote fingerprint and explicit operator confirmation. Hash the canonical request for retry comparisons; exclude transport-only metadata. Reuse key for retries of the same operation, use new key after a changed review.

```text
BEGIN IMMEDIATE
  check operation_receipts for same store/operation/key
  if found: same hash -> return saved invoice; else conflict
  load cart; require OPEN, correct version, nonempty, no OPEN clarifications
  load current active variants; recompute quote and compare fingerprint
  validate payment selection and customer if CREDIT
  allocate invoice number from invoice_sequences
  insert invoice and immutable line snapshots
  for each variant:
    UPDATE product_variants SET stock_qty = stock_qty - qty
      WHERE store_id = store AND id = variant AND stock_qty >= qty
    require exactly one affected row
    insert SALE movement with new balance and invoice item reference
  insert confirmed payment OR credit ledger entry
  close cart and increment version
  insert operation receipt
COMMIT
```

On stock or quote conflict, return 409 and preserve draft. Semantic invalid input returns 422. An injected error after any write rolls back every write, including sequence. A second key for an already closed cart must not generate another invoice; return conflict (unique store/cart is final defence). Do not retry stale commands blindly. Inventory changes do not change catalogue revision unless price/identity/units changed; stock rechecked separately. If stock is now insufficient, reject even when quote still matches. For consistent quote computation, read within a short snapshot transaction or single equivalent repository query.

### 9.3 Credit repayment

Inside immediate write transaction, deduplicate by operation receipt, validate customer scope, compute current balance from ledger, require amount >0 and <= balance, insert confirmed payment purpose REPAYMENT plus ledger entry with matching amount/customer, then receipt. Commit together. Credit balances cannot go negative. No automatic invoice-level allocation in P0; UI labels account-level balance. Corrections to finalized sales/refunds are deferred, not achieved by deleting records.

### 9.4 Stock adjustment

Validate variant, delta and reason; deduplicate by key; conditionally update nonnegative balance within bounds; append movement and receipt. Opening balances use the same integrity principles in seed transaction. Return updated stock. All writes use single SQLite app instance and bounded busy timeout; map busy failures to recoverable 503.

## 10. Derived summaries and Ask Verbl

No separately editable revenue or balance totals. Calculate from canonical records. Use UTC start/end for store-local day; inclusive start, exclusive end. Avoid join multiplication by aggregating each source separately.

```sql
-- Daily sales (credit sales included)
SELECT COALESCE(SUM(total_minor),0) FROM invoices
WHERE store_id = ? AND issued_at >= ? AND issued_at < ?;
-- Cash received (sales and repayments, distinct from revenue)
SELECT COALESCE(SUM(amount_minor),0) FROM payments
WHERE store_id = ? AND status = 'CONFIRMED' AND method = 'CASH'
  AND confirmed_at >= ? AND confirmed_at < ?;
-- Outstanding customer credit
SELECT COALESCE(SUM(CASE WHEN kind='CREDIT_SALE' THEN amount_minor
                         ELSE -amount_minor END),0)
FROM ledger_entries WHERE store_id = ? AND customer_id = ?;
```

Digital collected uses DIGITAL filter. Low stock: active variants with stock_qty <= low_stock_qty, scoped to store. Invoice count uses COUNT of invoices, not line items. Last invoice orders issued_at DESC, id DESC. P1 Ask Verbl uses typed read-only query handlers, never arbitrary SQL from speech. For aggregates that may exceed JS safe integer range, read exact integer values (driver safe-integer mode or BigInt aggregation), enforce bounds and return documented errors rather than rounding. Do not add amounts across different currencies.

## 11. Seed data (fictional demonstration rates)

Two profiles, separate catalogue/customer/cart/transaction records; seed at least 40 variants if feasible. No real customer information. Stable IDs e.g. `sweet-kaju`, `grocery-goodday-10`. Rate column INR per basis; stock in canonical base unit. These are demo values, not market quotes.

| Sweets profile SKU | Product | Dimension / price basis | Rate ₹ | Opening stock |
|---|---|---|---:|---:|
| S01 | Kaju Katli | MASS/1000g | 1000 | 10000 |
| S02 | Motichoor Laddu | MASS/1000g | 400 | 15000 |
| S03 | Samosa | COUNT/1 | 15 | 100 |
| S04 | Rasmalai box | COUNT/1 | 120 | 30 |
| S05 | Gulab Jamun | COUNT/1 | 20 | 80 |
| S06 | Jalebi | MASS/1000g | 300 | 8000 |
| S07 | Besan Laddu | MASS/1000g | 420 | 7000 |
| S08 | Milk Cake | MASS/1000g | 550 | 6000 |
| S09 | Kalakand | MASS/1000g | 500 | 6000 |
| S10 | Peda | MASS/1000g | 450 | 8000 |
| S11 | Soan Papdi | MASS/1000g | 350 | 9000 |
| S12 | Coconut Barfi | MASS/1000g | 480 | 6000 |
| S13 | Chocolate Barfi | MASS/1000g | 600 | 5000 |
| S14 | Dry Fruit Barfi | MASS/1000g | 900 | 4000 |
| S15 | Kachori | COUNT/1 | 25 | 70 |
| S16 | Dhokla | MASS/1000g | 240 | 5000 |
| S17 | Mathri | MASS/1000g | 260 | 6000 |
| S18 | Namkeen | MASS/1000g | 220 | 10000 |
| S19 | Lassi | VOLUME/1000mL | 100 | 10000 |
| S20 | Gift Box small | COUNT/1 | 500 | 20 |

| Grocery profile SKU | Product | Dimension / price basis | Rate ₹ | Opening stock |
|---|---|---|---:|---:|
| G01 | Good Day ₹10 | COUNT/1 | 10 | 100 |
| G02 | Good Day ₹20 | COUNT/1 | 20 | 60 |
| G03 | Good Day ₹50 | COUNT/1 | 50 | 40 |
| G04 | Maggi ₹14 | COUNT/1 | 14 | 100 |
| G05 | Maggi ₹28 | COUNT/1 | 28 | 60 |
| G06 | Basmati Rice | MASS/1000g | 120 | 50000 |
| G07 | Fortune Mustard Oil (loose demo) | VOLUME/1000mL | 160 | 20000 |
| G08 | Sugar | MASS/1000g | 45 | 25000 |
| G09 | Parle-G ₹5 | COUNT/1 | 5 | 100 |
| G10 | Parle-G ₹10 | COUNT/1 | 10 | 100 |
| G11 | Parle-G ₹50 | COUNT/1 | 50 | 40 |
| G12 | Salt packet | COUNT/1 | 25 | 60 |
| G13 | Wheat Flour | MASS/1000g | 40 | 30000 |
| G14 | Toor Dal | MASS/1000g | 150 | 20000 |
| G15 | Moong Dal | MASS/1000g | 130 | 20000 |
| G16 | Chana Dal | MASS/1000g | 90 | 20000 |
| G17 | Tea packet | COUNT/1 | 100 | 40 |
| G18 | Soap bar | COUNT/1 | 35 | 60 |
| G19 | Milk (loose demo) | VOLUME/1000mL | 60 | 20000 |
| G20 | Detergent packet | COUNT/1 | 50 | 50 |

Group G01–03, G04–05 and G09–11 under respective product families. Seed aliases in English, transliterated Hindi and Devanagari where appropriate: kaju katli/काजू कतली; samosa/samose/समोसा; motichoor laddu/मोतीचूर लड्डू; chawal/चावल; cheeni/चीनी; tel/तेल. Generic Good Day, Maggi and Parle-G names intentionally yield multiple candidates; price-specific qualifiers resolve them. For PRD example “Maggi teen nahi chaar”, first add explicit ₹14 variant or ensure only one Maggi line exists in active cart. Never treat generic Maggi as uniquely resolved when both variants are eligible. Seed optional fictional customer Ramesh per profile (separate IDs), empty cart and zero ledger. Use true derived zero sales at first launch; do not invent transactions.

Optional P1 profiles: hardware half-inch elbow and one-inch valve (COUNT, size attributes), textile blue cotton fabric (LENGTH, basis 100 cm). Keep same tables and pricing. Seed scripts run transactionally, record seed version and never overwrite existing operator edits. Reset only local demo stores after explicit confirmation; delete scoped child records in FK-safe order inside one transaction, reseed, invalidate client state. Preserve other stores. Do not reset database on startup.

## 12. Migration, repositories and operational files

```text
src/infrastructure/db/
  schema.ts
  connection.ts
  repositories/
    catalogue.ts
    carts.ts
    invoices.ts
    inventory.ts
    customers.ts
    payments.ts
    receipts.ts
    summaries.ts
drizzle/                  # reviewed migration SQL + journal
scripts/migrate.ts
scripts/seed.ts
scripts/reset-demo.ts
```

Implement domain repository ports and a synchronous transaction boundary covering all repositories with the same connection. Avoid separate transactions per repository in checkout. Use `drizzle-kit generate` against pinned compatible versions; review migration SQL for composite keys, partial indexes and CHECKs. Apply committed migrations at startup before seed; health readiness only after both succeed. Never use schema push as production/startup migration mechanism. Backup using SQLite backup API or coordinated checkpoint/close; copying only live main file while WAL is active is unsafe. Keep DB/WAL/SHM files out of Git; named Docker volume preserves them. Test fresh volume, restart, migration replay and non-root permissions.

## 13. Acceptance test matrix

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

Run database integration tests using actual temporary SQLite files and same migrations as app, not mocked repositories alone. Verify failure injection and competing writes using independent connections where relevant. PRD release gate remains all P0 passes plus real microphone demonstration and fresh Docker startup.

## 14. Future migration to PostgreSQL/Supabase

Keep IDs, store scope, canonical quantity and currency contracts stable. Map INTEGER money/quantity to BIGINT with explicit safe conversion, timestamps to UTC epoch or timestamptz with migration adapter, JSON TEXT to JSONB where useful. Recreate composite FKs and partial unique indexes; test query semantics, isolation and concurrency. Replace immediate SQLite transaction with appropriate PostgreSQL transactions/row locks and conditional stock updates; no assumption that ORM switch alone is enough. Migrate data with counts, balances, invoice sums and movement reconciliation before cutover. Add authentication, tenant/branch roles, row-level security and audit policies before public multi-tenant deployment. Future kiosk is separate restricted client using verified order/payment flows, not new privileges on merchant tables.

## 15. Decisions and outstanding verification

Added explicit persisted clarifications, cart action history, command and operation receipts, invoice sequence and seed marker to support the prior architecture's reliability promises. Chose account-level repayments, fixed-rate catalogue, confirmed-only P0 payments, no stock reservations and no hard deletes of finalized invoices. These are proposed engineering decisions, not official contest mandates. Bounds, 40 seed rates, exact table names and indexes are implementation proposals. No executable migration, Drizzle schema, driver compatibility test, Docker build or app implementation has been completed by this document. Official judging rubric and brand clearance remain unverified.

Next document: `VOICE_ENGINE.md` — grammar, intent contracts, normalization, candidate resolution, contextual corrections and voice lifecycle.
