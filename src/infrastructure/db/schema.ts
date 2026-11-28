import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const stores = sqliteTable(
  "stores",
  {
    id: text("id").primaryKey().notNull(),
    name: text("name").notNull(),
    industry: text("industry").notNull(),
    currency_code: text("currency_code").notNull(),
    currency_scale: integer("currency_scale").notNull(),
    locale: text("locale").notNull(),
    timezone: text("timezone").notNull(),
    is_demo: integer("is_demo").notNull(),
    created_at: integer("created_at").notNull(),
  },
  () => [
    check(
      "stores_currency_code_valid",
      sql`currency_code GLOB '[A-Z][A-Z][A-Z]'`,
    ),
    check("stores_currency_scale_valid", sql`currency_scale BETWEEN 0 AND 3`),
    check("stores_is_demo_valid", sql`is_demo BETWEEN 0 AND 1`),
    check(
      "stores_created_at_valid",
      sql`created_at BETWEEN 0 AND 9007199254740991`,
    ),
  ],
);

export const products = sqliteTable(
  "products",
  {
    id: text("id").primaryKey().notNull(),
    store_id: text("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    normalized_name: text("normalized_name").notNull(),
    category: text("category"),
    brand: text("brand"),
    active: integer("active").notNull(),
    created_at: integer("created_at").notNull(),
    updated_at: integer("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("products_store_id_id").on(t.store_id, t.id),
    check("products_active_valid", sql`active BETWEEN 0 AND 1`),
    check(
      "products_created_at_valid",
      sql`created_at BETWEEN 0 AND 9007199254740991`,
    ),
    check(
      "products_updated_at_valid",
      sql`updated_at BETWEEN 0 AND 9007199254740991`,
    ),
    index("products_active_normalized_name_idx").on(
      t.store_id,
      t.active,
      t.normalized_name,
    ),
  ],
);

export const product_variants = sqliteTable(
  "product_variants",
  {
    id: text("id").primaryKey().notNull(),
    store_id: text("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    product_id: text("product_id").notNull(),
    sku: text("sku").notNull(),
    label: text("label").notNull(),
    barcode: text("barcode"),
    attributes_json: text("attributes_json").notNull(),
    dimension: text("dimension").notNull(),
    display_unit: text("display_unit").notNull(),
    price_basis_qty: integer("price_basis_qty").notNull(),
    rate_minor: integer("rate_minor").notNull(),
    stock_qty: integer("stock_qty").notNull(),
    low_stock_qty: integer("low_stock_qty").notNull(),
    revision: integer("revision").notNull(),
    active: integer("active").notNull(),
    created_at: integer("created_at").notNull(),
    updated_at: integer("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("product_variants_store_id_id").on(t.store_id, t.id),
    foreignKey({
      columns: [t.store_id, t.product_id],
      foreignColumns: [products.store_id, products.id],
    }).onDelete("restrict"),
    check(
      "product_variants_attributes_json_valid",
      sql`json_valid(attributes_json) AND json_type(attributes_json)='object'`,
    ),
    check(
      "product_variants_dimension_valid",
      sql`dimension IN ('COUNT', 'MASS', 'VOLUME', 'LENGTH')`,
    ),
    check(
      "product_variants_price_basis_qty_valid",
      sql`price_basis_qty BETWEEN 1 AND 1000000000`,
    ),
    check(
      "product_variants_rate_minor_valid",
      sql`rate_minor BETWEEN 0 AND 1000000000000`,
    ),
    check(
      "product_variants_stock_qty_valid",
      sql`stock_qty BETWEEN 0 AND 1000000000`,
    ),
    check(
      "product_variants_low_stock_qty_valid",
      sql`low_stock_qty BETWEEN 0 AND 1000000000`,
    ),
    check(
      "product_variants_revision_valid",
      sql`revision BETWEEN 1 AND 9007199254740991`,
    ),
    check("product_variants_active_valid", sql`active BETWEEN 0 AND 1`),
    check(
      "product_variants_created_at_valid",
      sql`created_at BETWEEN 0 AND 9007199254740991`,
    ),
    check(
      "product_variants_updated_at_valid",
      sql`updated_at BETWEEN 0 AND 9007199254740991`,
    ),
    check(
      "product_variants_units",
      sql`(dimension='COUNT' AND display_unit IN ('piece','packet','box') AND price_basis_qty=1) OR (dimension='MASS' AND display_unit IN ('g','kg')) OR (dimension='VOLUME' AND display_unit IN ('mL','L')) OR (dimension='LENGTH' AND display_unit IN ('cm','m'))`,
    ),
    index("product_variants_product_id_active_idx").on(
      t.store_id,
      t.product_id,
      t.active,
    ),
    index("product_variants_active_sku_idx").on(t.store_id, t.active, t.sku),
    uniqueIndex("product_variants_sku_idx").on(t.store_id, t.sku),
    uniqueIndex("product_variants_barcode_idx")
      .on(t.store_id, t.barcode)
      .where(sql`${t.barcode} IS NOT NULL`),
  ],
);

export const product_aliases = sqliteTable(
  "product_aliases",
  {
    id: text("id").primaryKey().notNull(),
    store_id: text("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    variant_id: text("variant_id").notNull(),
    alias: text("alias").notNull(),
    normalized_alias: text("normalized_alias").notNull(),
    locale: text("locale").notNull(),
    source: text("source").notNull(),
    created_at: integer("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("product_aliases_store_id_id").on(t.store_id, t.id),
    foreignKey({
      columns: [t.store_id, t.variant_id],
      foreignColumns: [product_variants.store_id, product_variants.id],
    }).onDelete("restrict"),
    check(
      "product_aliases_source_valid",
      sql`source IN ('SEED', 'MERCHANT_CONFIRMED')`,
    ),
    check(
      "product_aliases_created_at_valid",
      sql`created_at BETWEEN 0 AND 9007199254740991`,
    ),
    index("product_aliases_normalized_alias_locale_idx").on(
      t.store_id,
      t.normalized_alias,
      t.locale,
    ),
    uniqueIndex("product_aliases_variant_id_normalized_alias_locale_idx").on(
      t.store_id,
      t.variant_id,
      t.normalized_alias,
      t.locale,
    ),
  ],
);

export const customers = sqliteTable(
  "customers",
  {
    id: text("id").primaryKey().notNull(),
    store_id: text("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    phone: text("phone"),
    active: integer("active").notNull(),
    created_at: integer("created_at").notNull(),
    updated_at: integer("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("customers_store_id_id").on(t.store_id, t.id),
    check("customers_active_valid", sql`active BETWEEN 0 AND 1`),
    check(
      "customers_created_at_valid",
      sql`created_at BETWEEN 0 AND 9007199254740991`,
    ),
    check(
      "customers_updated_at_valid",
      sql`updated_at BETWEEN 0 AND 9007199254740991`,
    ),
    index("customers_name_idx").on(t.store_id, t.name),
    index("customers_phone_idx").on(t.store_id, t.phone),
  ],
);

export const carts = sqliteTable(
  "carts",
  {
    id: text("id").primaryKey().notNull(),
    store_id: text("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    customer_id: text("customer_id"),
    status: text("status").notNull(),
    version: integer("version").notNull(),
    created_at: integer("created_at").notNull(),
    updated_at: integer("updated_at").notNull(),
    closed_at: integer("closed_at"),
  },
  (t) => [
    uniqueIndex("carts_store_id_id").on(t.store_id, t.id),
    foreignKey({
      columns: [t.store_id, t.customer_id],
      foreignColumns: [customers.store_id, customers.id],
    }).onDelete("restrict"),
    check(
      "carts_status_valid",
      sql`status IN ('OPEN', 'SUSPENDED', 'CHECKED_OUT', 'CANCELLED')`,
    ),
    check("carts_version_valid", sql`version BETWEEN 0 AND 9007199254740991`),
    check(
      "carts_created_at_valid",
      sql`created_at BETWEEN 0 AND 9007199254740991`,
    ),
    check(
      "carts_updated_at_valid",
      sql`updated_at BETWEEN 0 AND 9007199254740991`,
    ),
    check(
      "carts_closed_at_valid",
      sql`closed_at BETWEEN 0 AND 9007199254740991`,
    ),
    index("carts_status_updated_at_idx").on(t.store_id, t.status, t.updated_at),
    index("carts_customer_id_idx").on(t.store_id, t.customer_id),
  ],
);

export const cart_items = sqliteTable(
  "cart_items",
  {
    id: text("id").primaryKey().notNull(),
    store_id: text("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    cart_id: text("cart_id").notNull(),
    variant_id: text("variant_id").notNull(),
    qty_base: integer("qty_base").notNull(),
    created_at: integer("created_at").notNull(),
    updated_at: integer("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("cart_items_store_id_id").on(t.store_id, t.id),
    foreignKey({
      columns: [t.store_id, t.cart_id],
      foreignColumns: [carts.store_id, carts.id],
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.store_id, t.variant_id],
      foreignColumns: [product_variants.store_id, product_variants.id],
    }).onDelete("restrict"),
    check("cart_items_qty_base_valid", sql`qty_base BETWEEN 1 AND 1000000000`),
    check(
      "cart_items_created_at_valid",
      sql`created_at BETWEEN 0 AND 9007199254740991`,
    ),
    check(
      "cart_items_updated_at_valid",
      sql`updated_at BETWEEN 0 AND 9007199254740991`,
    ),
    uniqueIndex("cart_items_cart_id_variant_id_idx").on(
      t.store_id,
      t.cart_id,
      t.variant_id,
    ),
    index("cart_items_variant_id_idx").on(t.store_id, t.variant_id),
  ],
);

export const command_receipts = sqliteTable(
  "command_receipts",
  {
    id: text("id").primaryKey().notNull(),
    store_id: text("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    cart_id: text("cart_id").notNull(),
    command_id: text("command_id").notNull(),
    request_hash: text("request_hash").notNull(),
    source: text("source").notNull(),
    outcome_json: text("outcome_json").notNull(),
    resulting_version: integer("resulting_version").notNull(),
    created_at: integer("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("command_receipts_store_id_id").on(t.store_id, t.id),
    foreignKey({
      columns: [t.store_id, t.cart_id],
      foreignColumns: [carts.store_id, carts.id],
    }).onDelete("restrict"),
    check(
      "command_receipts_source_valid",
      sql`source IN ('VOICE', 'TEXT', 'TOUCH')`,
    ),
    check("command_receipts_outcome_json_valid", sql`json_valid(outcome_json)`),
    check(
      "command_receipts_resulting_version_valid",
      sql`resulting_version BETWEEN 0 AND 9007199254740991`,
    ),
    check(
      "command_receipts_created_at_valid",
      sql`created_at BETWEEN 0 AND 9007199254740991`,
    ),
    uniqueIndex("command_receipts_cart_id_command_id_idx").on(
      t.store_id,
      t.cart_id,
      t.command_id,
    ),
  ],
);

export const pending_clarifications = sqliteTable(
  "pending_clarifications",
  {
    id: text("id").primaryKey().notNull(),
    store_id: text("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    cart_id: text("cart_id").notNull(),
    originating_command_id: text("originating_command_id").notNull(),
    clause_index: integer("clause_index").notNull(),
    kind: text("kind").notNull(),
    proposal_json: text("proposal_json").notNull(),
    candidate_ids_json: text("candidate_ids_json").notNull(),
    status: text("status").notNull(),
    created_at: integer("created_at").notNull(),
    resolved_at: integer("resolved_at"),
  },
  (t) => [
    uniqueIndex("pending_clarifications_store_id_id").on(t.store_id, t.id),
    foreignKey({
      columns: [t.store_id, t.cart_id],
      foreignColumns: [carts.store_id, carts.id],
    }).onDelete("restrict"),
    check(
      "pending_clarifications_clause_index_valid",
      sql`clause_index BETWEEN 0 AND 9007199254740991`,
    ),
    check(
      "pending_clarifications_kind_valid",
      sql`kind IN ('AMBIGUOUS_SKU', 'UNKNOWN_PRODUCT', 'AMBIGUOUS_TARGET', 'INVALID_UNIT', 'OTHER')`,
    ),
    check(
      "pending_clarifications_proposal_json_valid",
      sql`json_valid(proposal_json)`,
    ),
    check(
      "pending_clarifications_candidate_ids_json_valid",
      sql`json_valid(candidate_ids_json) AND json_type(candidate_ids_json)='array'`,
    ),
    check(
      "pending_clarifications_status_valid",
      sql`status IN ('OPEN', 'RESOLVED', 'DISCARDED')`,
    ),
    check(
      "pending_clarifications_created_at_valid",
      sql`created_at BETWEEN 0 AND 9007199254740991`,
    ),
    check(
      "pending_clarifications_resolved_at_valid",
      sql`resolved_at BETWEEN 0 AND 9007199254740991`,
    ),
    foreignKey({
      columns: [t.store_id, t.cart_id, t.originating_command_id],
      foreignColumns: [
        command_receipts.store_id,
        command_receipts.cart_id,
        command_receipts.command_id,
      ],
    }).onDelete("restrict"),
    index("pending_clarifications_cart_id_status_idx").on(
      t.store_id,
      t.cart_id,
      t.status,
    ),
    uniqueIndex(
      "pending_clarifications_cart_id_originating_command_id_clause_index_idx",
    ).on(t.store_id, t.cart_id, t.originating_command_id, t.clause_index),
  ],
);

export const cart_actions = sqliteTable(
  "cart_actions",
  {
    id: text("id").primaryKey().notNull(),
    store_id: text("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    cart_id: text("cart_id").notNull(),
    action_group_id: text("action_group_id").notNull(),
    sequence: integer("sequence").notNull(),
    action_type: text("action_type").notNull(),
    before_json: text("before_json").notNull(),
    after_json: text("after_json").notNull(),
    undone_at: integer("undone_at"),
    created_at: integer("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("cart_actions_store_id_id").on(t.store_id, t.id),
    foreignKey({
      columns: [t.store_id, t.cart_id],
      foreignColumns: [carts.store_id, carts.id],
    }).onDelete("restrict"),
    check(
      "cart_actions_sequence_valid",
      sql`sequence BETWEEN 0 AND 9007199254740991`,
    ),
    check("cart_actions_before_json_valid", sql`json_valid(before_json)`),
    check("cart_actions_after_json_valid", sql`json_valid(after_json)`),
    check(
      "cart_actions_undone_at_valid",
      sql`undone_at BETWEEN 0 AND 9007199254740991`,
    ),
    check(
      "cart_actions_created_at_valid",
      sql`created_at BETWEEN 0 AND 9007199254740991`,
    ),
    uniqueIndex("cart_actions_cart_id_sequence_idx").on(
      t.store_id,
      t.cart_id,
      t.sequence,
    ),
  ],
);

export const invoices = sqliteTable(
  "invoices",
  {
    id: text("id").primaryKey().notNull(),
    store_id: text("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    cart_id: text("cart_id").notNull(),
    customer_id: text("customer_id"),
    invoice_number: text("invoice_number").notNull(),
    currency_code: text("currency_code").notNull(),
    currency_scale: integer("currency_scale").notNull(),
    store_name_snapshot: text("store_name_snapshot").notNull(),
    customer_name_snapshot: text("customer_name_snapshot"),
    total_minor: integer("total_minor").notNull(),
    settlement_kind: text("settlement_kind").notNull(),
    issued_at: integer("issued_at").notNull(),
  },
  (t) => [
    uniqueIndex("invoices_store_id_id").on(t.store_id, t.id),
    foreignKey({
      columns: [t.store_id, t.cart_id],
      foreignColumns: [carts.store_id, carts.id],
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.store_id, t.customer_id],
      foreignColumns: [customers.store_id, customers.id],
    }).onDelete("restrict"),
    check(
      "invoices_currency_code_valid",
      sql`currency_code GLOB '[A-Z][A-Z][A-Z]'`,
    ),
    check("invoices_currency_scale_valid", sql`currency_scale BETWEEN 0 AND 3`),
    check(
      "invoices_total_minor_valid",
      sql`total_minor BETWEEN 0 AND 1000000000000`,
    ),
    check(
      "invoices_settlement_kind_valid",
      sql`settlement_kind IN ('CASH', 'DIGITAL', 'CREDIT')`,
    ),
    check(
      "invoices_issued_at_valid",
      sql`issued_at BETWEEN 0 AND 9007199254740991`,
    ),
    check(
      "invoices_relationship",
      sql`settlement_kind!='CREDIT' OR (customer_id IS NOT NULL AND total_minor>0)`,
    ),
    index("invoices_issued_at_id_idx").on(t.store_id, t.issued_at, t.id),
    index("invoices_customer_id_issued_at_idx").on(
      t.store_id,
      t.customer_id,
      t.issued_at,
    ),
    uniqueIndex("invoices_cart_id_idx").on(t.store_id, t.cart_id),
    uniqueIndex("invoices_invoice_number_idx").on(t.store_id, t.invoice_number),
  ],
);

export const invoice_items = sqliteTable(
  "invoice_items",
  {
    id: text("id").primaryKey().notNull(),
    store_id: text("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    invoice_id: text("invoice_id").notNull(),
    variant_id: text("variant_id").notNull(),
    line_no: integer("line_no").notNull(),
    product_name_snapshot: text("product_name_snapshot").notNull(),
    variant_label_snapshot: text("variant_label_snapshot").notNull(),
    sku_snapshot: text("sku_snapshot").notNull(),
    dimension_snapshot: text("dimension_snapshot").notNull(),
    display_unit_snapshot: text("display_unit_snapshot").notNull(),
    qty_base: integer("qty_base").notNull(),
    price_basis_qty: integer("price_basis_qty").notNull(),
    rate_minor: integer("rate_minor").notNull(),
    line_total_minor: integer("line_total_minor").notNull(),
  },
  (t) => [
    uniqueIndex("invoice_items_store_id_id").on(t.store_id, t.id),
    foreignKey({
      columns: [t.store_id, t.invoice_id],
      foreignColumns: [invoices.store_id, invoices.id],
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.store_id, t.variant_id],
      foreignColumns: [product_variants.store_id, product_variants.id],
    }).onDelete("restrict"),
    check(
      "invoice_items_line_no_valid",
      sql`line_no BETWEEN 1 AND 9007199254740991`,
    ),
    check(
      "invoice_items_dimension_snapshot_valid",
      sql`dimension_snapshot IN ('COUNT', 'MASS', 'VOLUME', 'LENGTH')`,
    ),
    check(
      "invoice_items_qty_base_valid",
      sql`qty_base BETWEEN 1 AND 1000000000`,
    ),
    check(
      "invoice_items_price_basis_qty_valid",
      sql`price_basis_qty BETWEEN 1 AND 1000000000`,
    ),
    check(
      "invoice_items_rate_minor_valid",
      sql`rate_minor BETWEEN 0 AND 1000000000000`,
    ),
    check(
      "invoice_items_line_total_minor_valid",
      sql`line_total_minor BETWEEN 0 AND 1000000000000`,
    ),
    check(
      "invoice_items_units",
      sql`(dimension_snapshot='COUNT' AND display_unit_snapshot IN ('piece','packet','box') AND price_basis_qty=1) OR (dimension_snapshot='MASS' AND display_unit_snapshot IN ('g','kg')) OR (dimension_snapshot='VOLUME' AND display_unit_snapshot IN ('mL','L')) OR (dimension_snapshot='LENGTH' AND display_unit_snapshot IN ('cm','m'))`,
    ),
    uniqueIndex("invoice_items_invoice_id_line_no_idx").on(
      t.store_id,
      t.invoice_id,
      t.line_no,
    ),
    index("invoice_items_variant_id_idx").on(t.store_id, t.variant_id),
  ],
);

export const payments = sqliteTable(
  "payments",
  {
    id: text("id").primaryKey().notNull(),
    store_id: text("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    invoice_id: text("invoice_id"),
    customer_id: text("customer_id"),
    purpose: text("purpose").notNull(),
    method: text("method").notNull(),
    amount_minor: integer("amount_minor").notNull(),
    status: text("status").notNull(),
    external_reference: text("external_reference"),
    confirmed_at: integer("confirmed_at").notNull(),
    created_at: integer("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("payments_store_id_id").on(t.store_id, t.id),
    foreignKey({
      columns: [t.store_id, t.invoice_id],
      foreignColumns: [invoices.store_id, invoices.id],
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.store_id, t.customer_id],
      foreignColumns: [customers.store_id, customers.id],
    }).onDelete("restrict"),
    check("payments_purpose_valid", sql`purpose IN ('SALE', 'REPAYMENT')`),
    check("payments_method_valid", sql`method IN ('CASH', 'DIGITAL')`),
    check(
      "payments_amount_minor_valid",
      sql`amount_minor BETWEEN 1 AND 1000000000000`,
    ),
    check("payments_status_valid", sql`status IN ('CONFIRMED')`),
    check(
      "payments_confirmed_at_valid",
      sql`confirmed_at BETWEEN 0 AND 9007199254740991`,
    ),
    check(
      "payments_created_at_valid",
      sql`created_at BETWEEN 0 AND 9007199254740991`,
    ),
    check(
      "payments_relationship",
      sql`(purpose='SALE' AND invoice_id IS NOT NULL) OR (purpose='REPAYMENT' AND customer_id IS NOT NULL AND invoice_id IS NULL)`,
    ),
    index("payments_purpose_status_confirmed_at_idx").on(
      t.store_id,
      t.purpose,
      t.status,
      t.confirmed_at,
    ),
    index("payments_invoice_id_idx").on(t.store_id, t.invoice_id),
    index("payments_customer_id_confirmed_at_idx").on(
      t.store_id,
      t.customer_id,
      t.confirmed_at,
    ),
  ],
);

export const ledger_entries = sqliteTable(
  "ledger_entries",
  {
    id: text("id").primaryKey().notNull(),
    store_id: text("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    customer_id: text("customer_id").notNull(),
    invoice_id: text("invoice_id"),
    payment_id: text("payment_id"),
    kind: text("kind").notNull(),
    amount_minor: integer("amount_minor").notNull(),
    created_at: integer("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("ledger_entries_store_id_id").on(t.store_id, t.id),
    foreignKey({
      columns: [t.store_id, t.customer_id],
      foreignColumns: [customers.store_id, customers.id],
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.store_id, t.invoice_id],
      foreignColumns: [invoices.store_id, invoices.id],
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.store_id, t.payment_id],
      foreignColumns: [payments.store_id, payments.id],
    }).onDelete("restrict"),
    check(
      "ledger_entries_kind_valid",
      sql`kind IN ('CREDIT_SALE', 'REPAYMENT')`,
    ),
    check(
      "ledger_entries_amount_minor_valid",
      sql`amount_minor BETWEEN 1 AND 1000000000000`,
    ),
    check(
      "ledger_entries_created_at_valid",
      sql`created_at BETWEEN 0 AND 9007199254740991`,
    ),
    check(
      "ledger_entries_relationship",
      sql`(kind='CREDIT_SALE' AND invoice_id IS NOT NULL AND payment_id IS NULL) OR (kind='REPAYMENT' AND payment_id IS NOT NULL AND invoice_id IS NULL)`,
    ),
    index("ledger_entries_customer_id_created_at_idx").on(
      t.store_id,
      t.customer_id,
      t.created_at,
    ),
    uniqueIndex("ledger_entries_invoice_id_idx")
      .on(t.store_id, t.invoice_id)
      .where(sql`${t.invoice_id} IS NOT NULL`),
    uniqueIndex("ledger_entries_payment_id_idx")
      .on(t.store_id, t.payment_id)
      .where(sql`${t.payment_id} IS NOT NULL`),
  ],
);

export const operation_receipts = sqliteTable(
  "operation_receipts",
  {
    id: text("id").primaryKey().notNull(),
    store_id: text("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    operation: text("operation").notNull(),
    request_key: text("request_key").notNull(),
    request_hash: text("request_hash").notNull(),
    result_id: text("result_id").notNull(),
    created_at: integer("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("operation_receipts_store_id_id").on(t.store_id, t.id),
    check(
      "operation_receipts_operation_valid",
      sql`operation IN ('CHECKOUT', 'REPAYMENT', 'STOCK_ADJUSTMENT')`,
    ),
    check(
      "operation_receipts_created_at_valid",
      sql`created_at BETWEEN 0 AND 9007199254740991`,
    ),
    uniqueIndex("operation_receipts_operation_request_key_idx").on(
      t.store_id,
      t.operation,
      t.request_key,
    ),
  ],
);

export const invoice_sequences = sqliteTable(
  "invoice_sequences",
  {
    store_id: text("store_id")
      .primaryKey()
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    next_number: integer("next_number").notNull(),
  },
  () => [
    check(
      "invoice_sequences_next_number_valid",
      sql`next_number BETWEEN 1 AND 9007199254740991`,
    ),
  ],
);

export const inventory_movements = sqliteTable(
  "inventory_movements",
  {
    id: text("id").primaryKey().notNull(),
    store_id: text("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    variant_id: text("variant_id").notNull(),
    invoice_item_id: text("invoice_item_id"),
    kind: text("kind").notNull(),
    delta_qty: integer("delta_qty").notNull(),
    balance_after: integer("balance_after").notNull(),
    reason: text("reason"),
    created_at: integer("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("inventory_movements_store_id_id").on(t.store_id, t.id),
    foreignKey({
      columns: [t.store_id, t.variant_id],
      foreignColumns: [product_variants.store_id, product_variants.id],
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.store_id, t.invoice_item_id],
      foreignColumns: [invoice_items.store_id, invoice_items.id],
    }).onDelete("restrict"),
    check(
      "inventory_movements_kind_valid",
      sql`kind IN ('OPENING', 'SALE', 'ADJUSTMENT')`,
    ),
    check(
      "inventory_movements_delta_qty_valid",
      sql`delta_qty BETWEEN -1000000000 AND 1000000000 AND delta_qty != 0`,
    ),
    check(
      "inventory_movements_balance_after_valid",
      sql`balance_after BETWEEN 0 AND 1000000000`,
    ),
    check(
      "inventory_movements_created_at_valid",
      sql`created_at BETWEEN 0 AND 9007199254740991`,
    ),
    check(
      "inventory_movements_relationship",
      sql`(kind='SALE' AND delta_qty<0 AND invoice_item_id IS NOT NULL) OR (invoice_item_id IS NULL AND ((kind='OPENING' AND delta_qty>0) OR (kind='ADJUSTMENT' AND length(trim(coalesce(reason,'')))>0)))`,
    ),
    index("inventory_movements_variant_id_created_at_idx").on(
      t.store_id,
      t.variant_id,
      t.created_at,
    ),
    uniqueIndex("inventory_movements_invoice_item_id_idx")
      .on(t.store_id, t.invoice_item_id)
      .where(sql`${t.invoice_item_id} IS NOT NULL`),
  ],
);

export const voice_events = sqliteTable(
  "voice_events",
  {
    id: text("id").primaryKey().notNull(),
    store_id: text("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    cart_id: text("cart_id").notNull(),
    command_id: text("command_id").notNull(),
    source: text("source").notNull(),
    intent_summary: text("intent_summary").notNull(),
    outcome: text("outcome").notNull(),
    latency_ms: integer("latency_ms").notNull(),
    error_code: text("error_code"),
    created_at: integer("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("voice_events_store_id_id").on(t.store_id, t.id),
    foreignKey({
      columns: [t.store_id, t.cart_id],
      foreignColumns: [carts.store_id, carts.id],
    }).onDelete("restrict"),
    check(
      "voice_events_source_valid",
      sql`source IN ('VOICE', 'TEXT', 'TOUCH')`,
    ),
    check(
      "voice_events_latency_ms_valid",
      sql`latency_ms BETWEEN 0 AND 9007199254740991`,
    ),
    check(
      "voice_events_created_at_valid",
      sql`created_at BETWEEN 0 AND 9007199254740991`,
    ),
    foreignKey({
      columns: [t.store_id, t.cart_id, t.command_id],
      foreignColumns: [
        command_receipts.store_id,
        command_receipts.cart_id,
        command_receipts.command_id,
      ],
    }).onDelete("restrict"),
    uniqueIndex("voice_events_cart_id_command_id_idx").on(
      t.store_id,
      t.cart_id,
      t.command_id,
    ),
    index("voice_events_created_at_idx").on(t.store_id, t.created_at),
  ],
);

export const seed_profiles = sqliteTable(
  "seed_profiles",
  {
    store_id: text("store_id")
      .primaryKey()
      .notNull()
      .references(() => stores.id, { onDelete: "restrict" }),
    seed_version: integer("seed_version").notNull(),
    initialized_at: integer("initialized_at").notNull(),
  },
  () => [
    check(
      "seed_profiles_seed_version_valid",
      sql`seed_version BETWEEN 1 AND 9007199254740991`,
    ),
    check(
      "seed_profiles_initialized_at_valid",
      sql`initialized_at BETWEEN 0 AND 9007199254740991`,
    ),
  ],
);
