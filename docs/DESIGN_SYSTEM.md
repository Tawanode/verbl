# Verbl — Design System & Product Experience

**Version:** 1.0 | **Stage:** Round 2 | **Status:** Implementation specification

**Dependencies:** PRD.md, ARCHITECTURE.md, DATABASE.md, VOICE_ENGINE.md. This document defines presentation and interaction, not new business rules. Where a UI proposal conflicts with financial or voice contracts, those contracts prevail. Self-checkout, kiosks, hardware integration, production authentication and full accounting are excluded.

## 1. Design intent

Verbl is a voice-first commerce operating system. The operator should be able to recognize the active business, speak a natural command, see what changed, correct a mistake, and confirm a transaction without navigating away from the counter. Design for busy staff, not just a screenshot. Sweet shop and grocery profiles must use identical components and workflows; only catalogue data, units, locale and profile labels differ.

Brand: **Verbl**, wordmark `verbl.`, tagline “Words into action.” Personality: precise, calm, premium, approachable, internationally usable. Avoid generic AI gradients, excessive glassmorphism, oversized dashboard cards, decorative robots and ornamental graphs. Use a restrained lime accent with charcoal typography, neutral surfaces and whitespace. Voice is visually central, but the cart and total remain the primary financial information.

## 2. Design tokens

Implement semantic CSS custom properties in `src/app/globals.css`; bind Tailwind and shadcn components to these rather than repeating literal colors. Default light theme; dark theme is optional polish, not a release blocker. Never mix theme tokens and hardcoded white text on lime.

| Token | Light | Dark (optional) | Purpose |
|---|---|---|---|
| background | #F7F8F5 | #101310 | Workspace |
| surface | #FFFFFF | #191E19 | Cards, panels |
| surface-muted | #EFF1ED | #252C25 | Secondary zones |
| foreground | #101310 | #F7F8F5 | Main text |
| muted-foreground | #596259 | #B1BBB1 | Supporting text |
| border | #DCE1D9 | #394439 | Dividers |
| control-border | #899486 | #859285 | Input boundaries |
| primary | #C7F36B | #C7F36B | Primary CTA |
| primary-foreground | #101310 | #101310 | CTA text |
| primary-hover | #B5E458 | #D4F78F | Hover |
| focus | #426B16 | #C7F36B | Focus ring |
| success | #166534 | #86EFAC | Confirmed |
| success-bg | #ECFDF3 | #143524 | Confirmed surface |
| warning | #92400E | #FCD34D | Clarification |
| warning-bg | #FFF7E6 | #392C13 | Clarification surface |
| danger | #B91C1C | #FCA5A5 | Error/destructive |
| danger-bg | #FEF2F2 | #411E1E | Error surface |
| info | #1D4ED8 | #93C5FD | Information |
| info-bg | #EFF6FF | #182A42 | Information surface |

Use text/icon/label alongside every status. Lime is an action/brand accent, not a universal success indicator. Verify actual rendered contrast (WCAG 2.2 AA target: 4.5:1 ordinary text, 3:1 large text and meaningful control boundaries); do not assume token pairs certify compliance. Subtle borders may separate decorative surfaces but not serve as sole control indicators.

Typography: Geist or Inter, locally bundled assets only; system sans fallback, Devanagari fallback such as Noto Sans Devanagari if available under an appropriate license. Do not introduce build-time font downloads that break zero-key startup. Use tabular numerals for monetary values and quantities. Preserve original product spelling and Unicode.

| Role | Size / line height | Weight |
|---|---|---|
| Display total | 36–48 / 1.1 | 650–700 |
| Page title | 26–30 / 1.2 | 650 |
| Section heading | 18–20 / 1.35 | 600 |
| Cart product | 16–18 / 1.4 | 600 |
| Body | 14–16 / 1.5 | 400–500 |
| Control | 14–16 / 1.4 | 550–600 |
| Caption | 12–13 / 1.45 | 400–500 |

Use 4px base spacing: 4, 8, 12, 16, 20, 24, 32, 40, 48. Page padding 24 desktop, 20 tablet, 16 mobile. Radius: 8 controls, 12 cards, 16 major panels, full circle microphone. Shadows: subtle only for overlays and sticky areas; normal surfaces use borders. Icons: Lucide 18–20px, 24px prominent, 32px microphone. Icon-only actions require accessible names and tooltip on desktop.

## 3. Application shell

Default route `/` opens Live Counter immediately with seeded demo data. No marketing landing page, sign-up, onboarding gate or separate product apps. Use a 216–232px desktop sidebar with wordmark, business selector, navigation and a compact bottom status area. Header contains page name, active store, language control, and demo label. Keep the counter toolbar visible when scrolling. Use a simple mobile drawer for navigation.

| Navigation | Route | Priority |
|---|---|---|
| Counter | / | P0 |
| Overview | /overview | P0 |
| Inventory | /inventory | P0 |
| Customers & Books | /customers | P0 |
| Transactions | /transactions | P0 |
| Settings | /settings | P0 |
| Judge playground | /playground | P1 |
| Print invoice | /transactions/[id]/print | P0, contextual |

Active nav uses a muted surface and strong label, not lime on every icon. Show current store and active cart identity persistently on Counter. Store switch must stop listening, invalidate late events, preserve draft, load the selected store's authoritative data; never carry over cart, pending clarification or totals from previous store. On loading use a skeleton or clear status, not previous store data under new store name. No production security claims for trusted local demo.

## 4. Live Counter — flagship screen

Desktop layout: shell sidebar, main cart workspace (flexible 60–65%), voice panel (35–40%, minimum ~300px). Prioritize visible cart rows and checkout summary. At narrow desktop widths collapse sidebar before squeezing essential controls. Avoid horizontal scrolling on the counter.

```text
┌──────────┬──────────────────────────────┬──────────────────────┐
│ verbl.   │ Live counter  /  Sweet shop  │ Voice assistant      │
│ Store ▾  │ Active cart • Walk-in        │ Ready to listen      │
│          │ New bill / saved carts (P1)  │       ( MIC )        │
│ Counter  │                              │ Tap to start         │
│ Overview │ Product       Qty  Rate Total│ Live waveform/status │
│ Inventory│ Kaju Katli    750g ...   ₹750 │ Heard: 750 gram ...  │
│ Books    │ Samosa        6    ...    ₹90 │ Added two products   │
│ History  │                              │                      │
│ Settings │ Clarifications (if any)      │ Type a command [→]   │
│          │                              │ Undo • Help          │
│ Demo     │ Total ₹840    [Review bill]   │                      │
└──────────┴──────────────────────────────┴──────────────────────┘
```

### Cart workspace

- Header: active cart identifier, customer label (Walk-in unless selected), number of resolved lines, status. P0 one open cart; P1 add suspend/resume and explicit cart switch.
- Resolved item rows show product and variant, quantity with unit, rate and basis (₹/kg, ₹/piece etc.), line total, edit and remove. Never omit rate basis for weighed goods. For small screens use stacked cards with the same information. Avoid summing incompatible quantities (kg + pieces); show product line count instead.
- Edit quantity via numeric field and compatible unit selector; +/- only for count items where sensible. Use server response as source of truth; pending actions disable affected controls while keeping status visible. Remove and undo use the shared validated action endpoint. Undo only latest reversible action group, never a finalized invoice.
- Empty cart: “Start with your voice” plus one short profile-specific example and manual product picker. Do not fill with fake successful results.
- Manual add picker: searchable catalogue, name/variant/unit/rate/stock, quantity, Add item. Requires valid SKU. Keyboard and touch must provide equivalent access to voice workflow.
- Running total uses authoritative confirmed lines only, with “Confirmed subtotal” when any unresolved clause exists. Show pending count and reason checkout is unavailable. No estimated ambiguous price silently added. Sticky footer: item count, total, Review bill button; prevent overlap with content and safe-area insets.
- On cart changes highlight affected rows briefly using a neutral/lime tint, plus textual acknowledgement. For removal focus next row or cart header. Avoid automatic scroll jumps while user edits.

### Voice panel

Large 88–112px microphone control on desktop, 72–88px mobile; clear start/stop label. Use an accessible toggle button with aria-pressed where appropriate. Mic activation is always explicit, never on page load. Voice language selector and feedback mute near microphone. Show “English”, “Hindi”, “Hinglish” as supported command modes; explain browser recognition language selection and limitations in Settings. Do not advertise fully localized UI or unrestricted speech understanding.

| Engine state | Visible status | Control / response |
|---|---|---|
| idle | Ready to listen | Start listening |
| requesting_permission | Waiting for microphone permission | Cancel / use text |
| listening | Listening… | Stop listening; interim transcript |
| processing | Understanding command… | Keep stop available; prevent overlapping submission |
| awaiting_clarification | Clarification needed | Show pending card; allow explicit response |
| speaking | Verbl is responding | Mute/stop; recognition paused |
| stopped | Microphone off | Start again |
| error | Microphone unavailable / specific reason | Retry if recoverable; text fallback |

Use waveform only if linked to real audio amplitude; otherwise use a clearly labelled activity animation, not a fake audio meter. Idle waveform static; reduced motion uses static status icon. Interim transcript visually distinct (muted label “Hearing…”), final transcript labelled “Heard”; server acknowledgement labelled “Verbl”. Show latest command and optionally a small recent session history held in memory only. Do not persist raw transcripts or audio by default. If speech is processed externally, explain this near first activation or Settings. Do not speak success before server acknowledgement. Pause recognition during feedback and stop on checkout, cart/store switch, unmount, error or user request according to VOICE_ENGINE.md.

Text input permanently available: placeholder “Type a billing command…”; Enter submits; disabled only while current request cannot safely accept a new action. Send via same command service with source text; show real outcomes. Text fallback must remain usable without speech service. Suggested Space push-to-talk only if implemented safely, never when focused in fields/buttons or modal. Show actual shortcut in UI, not a promised unimplemented shortcut.

### Clarification card

Persisted cards are separate from confirmed cart rows. Show heard phrase (if available in session), problem label, original requested quantity, candidate names, exact variants, rate/basis and stock where useful. Use amber border and icon with “Needs confirmation”. Offer 2–3 top candidates when available, plus search catalogue and discard. No preselected chargeable choice; candidates are server-revalidated. For multiple pending items, show each and make the target explicit. Bare voice response resolves only unique compatible pending target. Unknown item can be resolved through validated catalogue creation/selection or discarded; no free-form invented price. If a command partly succeeds, show both applied and unresolved outcomes. Cards survive reload and block checkout until resolved/discarded. Discard confirmation may be inline; never hide unresolved items via timeout.

## 5. Checkout and receipt

Review bill opens a modal or full-height mobile sheet; stop listening before opening. Voice “Bill bana do” prepares review only. Fetch fresh server quote; display loading without enabling confirmation. Review includes store/cart/customer, item quantities/rates, confirmed total, payment method and status. No taxes/discounts fields in P0; label demo/non-tax invoice.

Payment methods: cash, digital/UPI recorded manually, credit. Cash/digital require explicit operator acknowledgement that funds received; no simulated payment represented as verified gateway settlement. If optional QR is shown, label it demo or payment request and clearly state QR is not proof of payment. Credit requires a valid customer selection or creation; show outstanding credit separately from amount of this sale. P0 no split payments; P2 only if domain support tested. Never display “Paid” for unconfirmed funds.

Primary final action: “Confirm sale · ₹840” (dynamic amount), secondary “Back to cart”. Separate explicit confirmation from voice review; no auto-submit, Enter on arbitrary field, or single spoken commit. On submit disable repeat action; preserve same idempotency key for exact retry after uncertain network result. If quote changed, show changed price/stock, reload current quote and require fresh review. If checkout fails, preserve cart, show reason and recovery. On success show invoice number, recorded payment status, total and options Print receipt, View transaction, New bill. Do not clear draft or show success before confirmed response. Completed invoices immutable in Round 2; no edit/delete/refund UI unless later supported.

Print view: store name, unique invoice reference, local date/time, customer if relevant, product/variant, quantity/unit, rate/basis, line total, grand total, recorded payment status, demo/non-tax label. White background, black text, no sidebar, microphone, buttons or decorative backgrounds in print CSS. Support narrow receipt (~80mm) and ordinary page layout as tested; long names wrap, amounts align. Do not claim thermal printer integration; browser print only.

## 6. Overview

Use a restrained operations summary, not the default landing screen. Top row: Today's sales, Cash/digital received (separate if useful), Outstanding credit, Completed invoices. Show selected store, store timezone date, and data period. Derived data only; sales are distinct from receipts and repayments. Zero is a valid value, not loading. Include recent transactions and low-stock list from real records. Optional chart only if actual data supports it; no synthetic growth percentages or fabricated trends. Each card may link to related page/filter if implemented. Provide refresh and last updated indicator if useful. Follow DATABASE.md summary definitions.

## 7. Inventory

Header “Inventory”, search by product/alias/SKU, profile scope, Add product. Table: Product, Variant, Rate & basis, Available stock, Status, Actions. Optional filters for category/low stock; do not require barcode. Group parent products and variants if convenient, but always expose specific SKU for editing. Search empty state differs from empty catalogue. Show stock in understandable units and keep canonical conversion server-owned. For mobile, compact cards with expandable variants.

Product editor: name, optional attributes, measurement dimension, pricing unit/base quantity, rate, optional barcode, aliases; validate required fields and show inline errors. Use server validation and store currency precision. Initial opening stock creates audited movement. Existing stock changes only through stock adjustment dialog (signed amount, compatible unit, reason, confirmation); never direct stock field PATCH. Display current and proposed balance, reject negative resulting stock. Existing historical invoice values unaffected by catalogue edits. Archive/deactivate only if API supports it and constraints respected; no destructive deletion of referenced products. Alias editor P1 learning workflow shows exact mapping and checks collision before saving; no automatic learning toggle that implies model training.

## 8. Customers & Books

Use customer list with search, name, outstanding balance, recent activity; phone optional only if supported by schema. Add customer via simple validated form. Detail view: customer identity, balance, chronological ledger with credit sales and repayments, date, reference, amount and direction. Display “Outstanding credit” not profit or full accounting. Account-level repayment form: amount, method, explicit received acknowledgement and confirm; reject overpayment, zero/negative and stale balance. Use same idempotent recovery pattern as checkout. Never expose unrelated customer information in voice feedback; mute available. Duplicate names require explicit selection, not auto-match.

## 9. Transactions

Table: invoice reference, date/time, customer, total, payment status, action. Search by reference/customer and filter date/status if implemented. Detail drawer/page shows immutable item snapshots, payment records and credit status as supported; distinguish historical sale payment from current account credit balance. Print button opens print route. Empty state “No transactions yet” links to counter. Do not offer fake export, refund, delete or accounting controls. Status labels reflect stored records, not assumed payment success.

## 10. Settings and demo playground

Settings: business profile selector, current currency/locale/timezone display (editable only if supported safely; do not reinterpret historical monetary values), voice language and feedback mute, browser speech availability, microphone permission guidance, text fallback and reset. Demo reset explicitly identifies affected store/data, requires destructive confirmation, stops voice, clears client caches and reloads authoritative state. No secret inputs needed for core flow. State prominently that demo uses fictional data and local trusted environment; no account/password or enterprise settings that do not work.

P1 Playground: sample sweet-shop and grocery commands with Copy/Run text. Run sends actual text to same parser and visibly labels source “Text demo”; never calls mock success. Show per-clause outcome, pending cards and measured latency if instrumented. Reset isolated demo data only with confirmation. Optional benchmark uses matched manual/voice trials, includes review and corrections, records actual sample size, labels sample figures as illustrative. Do not invent accuracy stats.

P1 Ask Verbl: globally accessible button or panel separate from billing mic session. Start explicit query capture or text input; stop counter mic first. Read-only allowlisted questions, actual store-scoped results, period/source and clarification for duplicate names or variants. No generic chat promising unrestricted actions. Show available queries if unsupported; no cart mutation. Keep P1 hidden until working, rather than disabled placeholder navigation.
