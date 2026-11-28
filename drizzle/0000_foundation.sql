CREATE TABLE `cart_actions` (
	`id` text PRIMARY KEY NOT NULL,
	`store_id` text NOT NULL,
	`cart_id` text NOT NULL,
	`action_group_id` text NOT NULL,
	`sequence` integer NOT NULL,
	`action_type` text NOT NULL,
	`before_json` text NOT NULL,
	`after_json` text NOT NULL,
	`undone_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`cart_id`) REFERENCES `carts`(`store_id`,`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "cart_actions_sequence_valid" CHECK(sequence BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "cart_actions_before_json_valid" CHECK(json_valid(before_json)),
	CONSTRAINT "cart_actions_after_json_valid" CHECK(json_valid(after_json)),
	CONSTRAINT "cart_actions_undone_at_valid" CHECK(undone_at BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "cart_actions_created_at_valid" CHECK(created_at BETWEEN 0 AND 9007199254740991)
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `cart_actions_store_id_id` ON `cart_actions` (`store_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `cart_actions_cart_id_sequence_idx` ON `cart_actions` (`store_id`,`cart_id`,`sequence`);--> statement-breakpoint
CREATE TABLE `cart_items` (
	`id` text PRIMARY KEY NOT NULL,
	`store_id` text NOT NULL,
	`cart_id` text NOT NULL,
	`variant_id` text NOT NULL,
	`qty_base` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`cart_id`) REFERENCES `carts`(`store_id`,`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`variant_id`) REFERENCES `product_variants`(`store_id`,`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "cart_items_qty_base_valid" CHECK(qty_base BETWEEN 1 AND 1000000000),
	CONSTRAINT "cart_items_created_at_valid" CHECK(created_at BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "cart_items_updated_at_valid" CHECK(updated_at BETWEEN 0 AND 9007199254740991)
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `cart_items_store_id_id` ON `cart_items` (`store_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `cart_items_cart_id_variant_id_idx` ON `cart_items` (`store_id`,`cart_id`,`variant_id`);--> statement-breakpoint
CREATE INDEX `cart_items_variant_id_idx` ON `cart_items` (`store_id`,`variant_id`);--> statement-breakpoint
CREATE TABLE `carts` (
	`id` text PRIMARY KEY NOT NULL,
	`store_id` text NOT NULL,
	`customer_id` text,
	`status` text NOT NULL,
	`version` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`closed_at` integer,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`customer_id`) REFERENCES `customers`(`store_id`,`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "carts_status_valid" CHECK(status IN ('OPEN', 'SUSPENDED', 'CHECKED_OUT', 'CANCELLED')),
	CONSTRAINT "carts_version_valid" CHECK(version BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "carts_created_at_valid" CHECK(created_at BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "carts_updated_at_valid" CHECK(updated_at BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "carts_closed_at_valid" CHECK(closed_at BETWEEN 0 AND 9007199254740991)
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `carts_store_id_id` ON `carts` (`store_id`,`id`);--> statement-breakpoint
CREATE INDEX `carts_status_updated_at_idx` ON `carts` (`store_id`,`status`,`updated_at`);--> statement-breakpoint
CREATE INDEX `carts_customer_id_idx` ON `carts` (`store_id`,`customer_id`);--> statement-breakpoint
CREATE TABLE `command_receipts` (
	`id` text PRIMARY KEY NOT NULL,
	`store_id` text NOT NULL,
	`cart_id` text NOT NULL,
	`command_id` text NOT NULL,
	`request_hash` text NOT NULL,
	`source` text NOT NULL,
	`outcome_json` text NOT NULL,
	`resulting_version` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`cart_id`) REFERENCES `carts`(`store_id`,`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "command_receipts_source_valid" CHECK(source IN ('VOICE', 'TEXT', 'TOUCH')),
	CONSTRAINT "command_receipts_outcome_json_valid" CHECK(json_valid(outcome_json)),
	CONSTRAINT "command_receipts_resulting_version_valid" CHECK(resulting_version BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "command_receipts_created_at_valid" CHECK(created_at BETWEEN 0 AND 9007199254740991)
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `command_receipts_store_id_id` ON `command_receipts` (`store_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `command_receipts_cart_id_command_id_idx` ON `command_receipts` (`store_id`,`cart_id`,`command_id`);--> statement-breakpoint
CREATE TABLE `customers` (
	`id` text PRIMARY KEY NOT NULL,
	`store_id` text NOT NULL,
	`name` text NOT NULL,
	`phone` text,
	`active` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "customers_active_valid" CHECK(active BETWEEN 0 AND 1),
	CONSTRAINT "customers_created_at_valid" CHECK(created_at BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "customers_updated_at_valid" CHECK(updated_at BETWEEN 0 AND 9007199254740991)
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `customers_store_id_id` ON `customers` (`store_id`,`id`);--> statement-breakpoint
CREATE INDEX `customers_name_idx` ON `customers` (`store_id`,`name`);--> statement-breakpoint
CREATE INDEX `customers_phone_idx` ON `customers` (`store_id`,`phone`);--> statement-breakpoint
CREATE TABLE `inventory_movements` (
	`id` text PRIMARY KEY NOT NULL,
	`store_id` text NOT NULL,
	`variant_id` text NOT NULL,
	`invoice_item_id` text,
	`kind` text NOT NULL,
	`delta_qty` integer NOT NULL,
	`balance_after` integer NOT NULL,
	`reason` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`variant_id`) REFERENCES `product_variants`(`store_id`,`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`invoice_item_id`) REFERENCES `invoice_items`(`store_id`,`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "inventory_movements_kind_valid" CHECK(kind IN ('OPENING', 'SALE', 'ADJUSTMENT')),
	CONSTRAINT "inventory_movements_delta_qty_valid" CHECK(delta_qty BETWEEN -1000000000 AND 1000000000 AND delta_qty != 0),
	CONSTRAINT "inventory_movements_balance_after_valid" CHECK(balance_after BETWEEN 0 AND 1000000000),
	CONSTRAINT "inventory_movements_created_at_valid" CHECK(created_at BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "inventory_movements_relationship" CHECK((kind='SALE' AND delta_qty<0 AND invoice_item_id IS NOT NULL) OR (invoice_item_id IS NULL AND ((kind='OPENING' AND delta_qty>0) OR (kind='ADJUSTMENT' AND length(trim(coalesce(reason,'')))>0))))
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `inventory_movements_store_id_id` ON `inventory_movements` (`store_id`,`id`);--> statement-breakpoint
CREATE INDEX `inventory_movements_variant_id_created_at_idx` ON `inventory_movements` (`store_id`,`variant_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `inventory_movements_invoice_item_id_idx` ON `inventory_movements` (`store_id`,`invoice_item_id`) WHERE "inventory_movements"."invoice_item_id" IS NOT NULL;--> statement-breakpoint
CREATE TABLE `invoice_items` (
	`id` text PRIMARY KEY NOT NULL,
	`store_id` text NOT NULL,
	`invoice_id` text NOT NULL,
	`variant_id` text NOT NULL,
	`line_no` integer NOT NULL,
	`product_name_snapshot` text NOT NULL,
	`variant_label_snapshot` text NOT NULL,
	`sku_snapshot` text NOT NULL,
	`dimension_snapshot` text NOT NULL,
	`display_unit_snapshot` text NOT NULL,
	`qty_base` integer NOT NULL,
	`price_basis_qty` integer NOT NULL,
	`rate_minor` integer NOT NULL,
	`line_total_minor` integer NOT NULL,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`invoice_id`) REFERENCES `invoices`(`store_id`,`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`variant_id`) REFERENCES `product_variants`(`store_id`,`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "invoice_items_line_no_valid" CHECK(line_no BETWEEN 1 AND 9007199254740991),
	CONSTRAINT "invoice_items_dimension_snapshot_valid" CHECK(dimension_snapshot IN ('COUNT', 'MASS', 'VOLUME', 'LENGTH')),
	CONSTRAINT "invoice_items_qty_base_valid" CHECK(qty_base BETWEEN 1 AND 1000000000),
	CONSTRAINT "invoice_items_price_basis_qty_valid" CHECK(price_basis_qty BETWEEN 1 AND 1000000000),
	CONSTRAINT "invoice_items_rate_minor_valid" CHECK(rate_minor BETWEEN 0 AND 1000000000000),
	CONSTRAINT "invoice_items_line_total_minor_valid" CHECK(line_total_minor BETWEEN 0 AND 1000000000000),
	CONSTRAINT "invoice_items_units" CHECK((dimension_snapshot='COUNT' AND display_unit_snapshot IN ('piece','packet','box') AND price_basis_qty=1) OR (dimension_snapshot='MASS' AND display_unit_snapshot IN ('g','kg')) OR (dimension_snapshot='VOLUME' AND display_unit_snapshot IN ('mL','L')) OR (dimension_snapshot='LENGTH' AND display_unit_snapshot IN ('cm','m')))
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `invoice_items_store_id_id` ON `invoice_items` (`store_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `invoice_items_invoice_id_line_no_idx` ON `invoice_items` (`store_id`,`invoice_id`,`line_no`);--> statement-breakpoint
CREATE INDEX `invoice_items_variant_id_idx` ON `invoice_items` (`store_id`,`variant_id`);--> statement-breakpoint
CREATE TABLE `invoice_sequences` (
	`store_id` text PRIMARY KEY NOT NULL,
	`next_number` integer NOT NULL,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "invoice_sequences_next_number_valid" CHECK(next_number BETWEEN 1 AND 9007199254740991)
) STRICT;
--> statement-breakpoint
CREATE TABLE `invoices` (
	`id` text PRIMARY KEY NOT NULL,
	`store_id` text NOT NULL,
	`cart_id` text NOT NULL,
	`customer_id` text,
	`invoice_number` text NOT NULL,
	`currency_code` text NOT NULL,
	`currency_scale` integer NOT NULL,
	`store_name_snapshot` text NOT NULL,
	`customer_name_snapshot` text,
	`total_minor` integer NOT NULL,
	`settlement_kind` text NOT NULL,
	`issued_at` integer NOT NULL,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`cart_id`) REFERENCES `carts`(`store_id`,`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`customer_id`) REFERENCES `customers`(`store_id`,`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "invoices_currency_code_valid" CHECK(currency_code GLOB '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "invoices_currency_scale_valid" CHECK(currency_scale BETWEEN 0 AND 3),
	CONSTRAINT "invoices_total_minor_valid" CHECK(total_minor BETWEEN 0 AND 1000000000000),
	CONSTRAINT "invoices_settlement_kind_valid" CHECK(settlement_kind IN ('CASH', 'DIGITAL', 'CREDIT')),
	CONSTRAINT "invoices_issued_at_valid" CHECK(issued_at BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "invoices_relationship" CHECK(settlement_kind!='CREDIT' OR (customer_id IS NOT NULL AND total_minor>0))
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `invoices_store_id_id` ON `invoices` (`store_id`,`id`);--> statement-breakpoint
CREATE INDEX `invoices_issued_at_id_idx` ON `invoices` (`store_id`,`issued_at`,`id`);--> statement-breakpoint
CREATE INDEX `invoices_customer_id_issued_at_idx` ON `invoices` (`store_id`,`customer_id`,`issued_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `invoices_cart_id_idx` ON `invoices` (`store_id`,`cart_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `invoices_invoice_number_idx` ON `invoices` (`store_id`,`invoice_number`);--> statement-breakpoint
CREATE TABLE `ledger_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`store_id` text NOT NULL,
	`customer_id` text NOT NULL,
	`invoice_id` text,
	`payment_id` text,
	`kind` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`customer_id`) REFERENCES `customers`(`store_id`,`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`invoice_id`) REFERENCES `invoices`(`store_id`,`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`payment_id`) REFERENCES `payments`(`store_id`,`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "ledger_entries_kind_valid" CHECK(kind IN ('CREDIT_SALE', 'REPAYMENT')),
	CONSTRAINT "ledger_entries_amount_minor_valid" CHECK(amount_minor BETWEEN 1 AND 1000000000000),
	CONSTRAINT "ledger_entries_created_at_valid" CHECK(created_at BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "ledger_entries_relationship" CHECK((kind='CREDIT_SALE' AND invoice_id IS NOT NULL AND payment_id IS NULL) OR (kind='REPAYMENT' AND payment_id IS NOT NULL AND invoice_id IS NULL))
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `ledger_entries_store_id_id` ON `ledger_entries` (`store_id`,`id`);--> statement-breakpoint
CREATE INDEX `ledger_entries_customer_id_created_at_idx` ON `ledger_entries` (`store_id`,`customer_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `ledger_entries_invoice_id_idx` ON `ledger_entries` (`store_id`,`invoice_id`) WHERE "ledger_entries"."invoice_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `ledger_entries_payment_id_idx` ON `ledger_entries` (`store_id`,`payment_id`) WHERE "ledger_entries"."payment_id" IS NOT NULL;--> statement-breakpoint
CREATE TABLE `operation_receipts` (
	`id` text PRIMARY KEY NOT NULL,
	`store_id` text NOT NULL,
	`operation` text NOT NULL,
	`request_key` text NOT NULL,
	`request_hash` text NOT NULL,
	`result_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "operation_receipts_operation_valid" CHECK(operation IN ('CHECKOUT', 'REPAYMENT', 'STOCK_ADJUSTMENT')),
	CONSTRAINT "operation_receipts_created_at_valid" CHECK(created_at BETWEEN 0 AND 9007199254740991)
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `operation_receipts_store_id_id` ON `operation_receipts` (`store_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `operation_receipts_operation_request_key_idx` ON `operation_receipts` (`store_id`,`operation`,`request_key`);--> statement-breakpoint
CREATE TABLE `payments` (
	`id` text PRIMARY KEY NOT NULL,
	`store_id` text NOT NULL,
	`invoice_id` text,
	`customer_id` text,
	`purpose` text NOT NULL,
	`method` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`status` text NOT NULL,
	`external_reference` text,
	`confirmed_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`invoice_id`) REFERENCES `invoices`(`store_id`,`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`customer_id`) REFERENCES `customers`(`store_id`,`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "payments_purpose_valid" CHECK(purpose IN ('SALE', 'REPAYMENT')),
	CONSTRAINT "payments_method_valid" CHECK(method IN ('CASH', 'DIGITAL')),
	CONSTRAINT "payments_amount_minor_valid" CHECK(amount_minor BETWEEN 1 AND 1000000000000),
	CONSTRAINT "payments_status_valid" CHECK(status IN ('CONFIRMED')),
	CONSTRAINT "payments_confirmed_at_valid" CHECK(confirmed_at BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "payments_created_at_valid" CHECK(created_at BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "payments_relationship" CHECK((purpose='SALE' AND invoice_id IS NOT NULL) OR (purpose='REPAYMENT' AND customer_id IS NOT NULL AND invoice_id IS NULL))
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `payments_store_id_id` ON `payments` (`store_id`,`id`);--> statement-breakpoint
CREATE INDEX `payments_purpose_status_confirmed_at_idx` ON `payments` (`store_id`,`purpose`,`status`,`confirmed_at`);--> statement-breakpoint
CREATE INDEX `payments_invoice_id_idx` ON `payments` (`store_id`,`invoice_id`);--> statement-breakpoint
CREATE INDEX `payments_customer_id_confirmed_at_idx` ON `payments` (`store_id`,`customer_id`,`confirmed_at`);--> statement-breakpoint
CREATE TABLE `pending_clarifications` (
	`id` text PRIMARY KEY NOT NULL,
	`store_id` text NOT NULL,
	`cart_id` text NOT NULL,
	`originating_command_id` text NOT NULL,
	`clause_index` integer NOT NULL,
	`kind` text NOT NULL,
	`proposal_json` text NOT NULL,
	`candidate_ids_json` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`resolved_at` integer,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`cart_id`) REFERENCES `carts`(`store_id`,`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`cart_id`,`originating_command_id`) REFERENCES `command_receipts`(`store_id`,`cart_id`,`command_id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "pending_clarifications_clause_index_valid" CHECK(clause_index BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "pending_clarifications_kind_valid" CHECK(kind IN ('AMBIGUOUS_SKU', 'UNKNOWN_PRODUCT', 'AMBIGUOUS_TARGET', 'INVALID_UNIT', 'OTHER')),
	CONSTRAINT "pending_clarifications_proposal_json_valid" CHECK(json_valid(proposal_json)),
	CONSTRAINT "pending_clarifications_candidate_ids_json_valid" CHECK(json_valid(candidate_ids_json) AND json_type(candidate_ids_json)='array'),
	CONSTRAINT "pending_clarifications_status_valid" CHECK(status IN ('OPEN', 'RESOLVED', 'DISCARDED')),
	CONSTRAINT "pending_clarifications_created_at_valid" CHECK(created_at BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "pending_clarifications_resolved_at_valid" CHECK(resolved_at BETWEEN 0 AND 9007199254740991)
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `pending_clarifications_store_id_id` ON `pending_clarifications` (`store_id`,`id`);--> statement-breakpoint
CREATE INDEX `pending_clarifications_cart_id_status_idx` ON `pending_clarifications` (`store_id`,`cart_id`,`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `pending_clarifications_cart_id_originating_command_id_clause_index_idx` ON `pending_clarifications` (`store_id`,`cart_id`,`originating_command_id`,`clause_index`);--> statement-breakpoint
CREATE TABLE `product_aliases` (
	`id` text PRIMARY KEY NOT NULL,
	`store_id` text NOT NULL,
	`variant_id` text NOT NULL,
	`alias` text NOT NULL,
	`normalized_alias` text NOT NULL,
	`locale` text NOT NULL,
	`source` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`variant_id`) REFERENCES `product_variants`(`store_id`,`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "product_aliases_source_valid" CHECK(source IN ('SEED', 'MERCHANT_CONFIRMED')),
	CONSTRAINT "product_aliases_created_at_valid" CHECK(created_at BETWEEN 0 AND 9007199254740991)
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `product_aliases_store_id_id` ON `product_aliases` (`store_id`,`id`);--> statement-breakpoint
CREATE INDEX `product_aliases_normalized_alias_locale_idx` ON `product_aliases` (`store_id`,`normalized_alias`,`locale`);--> statement-breakpoint
CREATE UNIQUE INDEX `product_aliases_variant_id_normalized_alias_locale_idx` ON `product_aliases` (`store_id`,`variant_id`,`normalized_alias`,`locale`);--> statement-breakpoint
CREATE TABLE `product_variants` (
	`id` text PRIMARY KEY NOT NULL,
	`store_id` text NOT NULL,
	`product_id` text NOT NULL,
	`sku` text NOT NULL,
	`label` text NOT NULL,
	`barcode` text,
	`attributes_json` text NOT NULL,
	`dimension` text NOT NULL,
	`display_unit` text NOT NULL,
	`price_basis_qty` integer NOT NULL,
	`rate_minor` integer NOT NULL,
	`stock_qty` integer NOT NULL,
	`low_stock_qty` integer NOT NULL,
	`revision` integer NOT NULL,
	`active` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`product_id`) REFERENCES `products`(`store_id`,`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "product_variants_attributes_json_valid" CHECK(json_valid(attributes_json) AND json_type(attributes_json)='object'),
	CONSTRAINT "product_variants_dimension_valid" CHECK(dimension IN ('COUNT', 'MASS', 'VOLUME', 'LENGTH')),
	CONSTRAINT "product_variants_price_basis_qty_valid" CHECK(price_basis_qty BETWEEN 1 AND 1000000000),
	CONSTRAINT "product_variants_rate_minor_valid" CHECK(rate_minor BETWEEN 0 AND 1000000000000),
	CONSTRAINT "product_variants_stock_qty_valid" CHECK(stock_qty BETWEEN 0 AND 1000000000),
	CONSTRAINT "product_variants_low_stock_qty_valid" CHECK(low_stock_qty BETWEEN 0 AND 1000000000),
	CONSTRAINT "product_variants_revision_valid" CHECK(revision BETWEEN 1 AND 9007199254740991),
	CONSTRAINT "product_variants_active_valid" CHECK(active BETWEEN 0 AND 1),
	CONSTRAINT "product_variants_created_at_valid" CHECK(created_at BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "product_variants_updated_at_valid" CHECK(updated_at BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "product_variants_units" CHECK((dimension='COUNT' AND display_unit IN ('piece','packet','box') AND price_basis_qty=1) OR (dimension='MASS' AND display_unit IN ('g','kg')) OR (dimension='VOLUME' AND display_unit IN ('mL','L')) OR (dimension='LENGTH' AND display_unit IN ('cm','m')))
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `product_variants_store_id_id` ON `product_variants` (`store_id`,`id`);--> statement-breakpoint
CREATE INDEX `product_variants_product_id_active_idx` ON `product_variants` (`store_id`,`product_id`,`active`);--> statement-breakpoint
CREATE INDEX `product_variants_active_sku_idx` ON `product_variants` (`store_id`,`active`,`sku`);--> statement-breakpoint
CREATE UNIQUE INDEX `product_variants_sku_idx` ON `product_variants` (`store_id`,`sku`);--> statement-breakpoint
CREATE UNIQUE INDEX `product_variants_barcode_idx` ON `product_variants` (`store_id`,`barcode`) WHERE "product_variants"."barcode" IS NOT NULL;--> statement-breakpoint
CREATE TABLE `products` (
	`id` text PRIMARY KEY NOT NULL,
	`store_id` text NOT NULL,
	`name` text NOT NULL,
	`normalized_name` text NOT NULL,
	`category` text,
	`brand` text,
	`active` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "products_active_valid" CHECK(active BETWEEN 0 AND 1),
	CONSTRAINT "products_created_at_valid" CHECK(created_at BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "products_updated_at_valid" CHECK(updated_at BETWEEN 0 AND 9007199254740991)
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `products_store_id_id` ON `products` (`store_id`,`id`);--> statement-breakpoint
CREATE INDEX `products_active_normalized_name_idx` ON `products` (`store_id`,`active`,`normalized_name`);--> statement-breakpoint
CREATE TABLE `seed_profiles` (
	`store_id` text PRIMARY KEY NOT NULL,
	`seed_version` integer NOT NULL,
	`initialized_at` integer NOT NULL,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "seed_profiles_seed_version_valid" CHECK(seed_version BETWEEN 1 AND 9007199254740991),
	CONSTRAINT "seed_profiles_initialized_at_valid" CHECK(initialized_at BETWEEN 0 AND 9007199254740991)
) STRICT;
--> statement-breakpoint
CREATE TABLE `stores` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`industry` text NOT NULL,
	`currency_code` text NOT NULL,
	`currency_scale` integer NOT NULL,
	`locale` text NOT NULL,
	`timezone` text NOT NULL,
	`is_demo` integer NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "stores_currency_code_valid" CHECK(currency_code GLOB '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "stores_currency_scale_valid" CHECK(currency_scale BETWEEN 0 AND 3),
	CONSTRAINT "stores_is_demo_valid" CHECK(is_demo BETWEEN 0 AND 1),
	CONSTRAINT "stores_created_at_valid" CHECK(created_at BETWEEN 0 AND 9007199254740991)
) STRICT;
--> statement-breakpoint
CREATE TABLE `voice_events` (
	`id` text PRIMARY KEY NOT NULL,
	`store_id` text NOT NULL,
	`cart_id` text NOT NULL,
	`command_id` text NOT NULL,
	`source` text NOT NULL,
	`intent_summary` text NOT NULL,
	`outcome` text NOT NULL,
	`latency_ms` integer NOT NULL,
	`error_code` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`cart_id`) REFERENCES `carts`(`store_id`,`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`store_id`,`cart_id`,`command_id`) REFERENCES `command_receipts`(`store_id`,`cart_id`,`command_id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "voice_events_source_valid" CHECK(source IN ('VOICE', 'TEXT', 'TOUCH')),
	CONSTRAINT "voice_events_latency_ms_valid" CHECK(latency_ms BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "voice_events_created_at_valid" CHECK(created_at BETWEEN 0 AND 9007199254740991)
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `voice_events_store_id_id` ON `voice_events` (`store_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `voice_events_cart_id_command_id_idx` ON `voice_events` (`store_id`,`cart_id`,`command_id`);--> statement-breakpoint
CREATE INDEX `voice_events_created_at_idx` ON `voice_events` (`store_id`,`created_at`);