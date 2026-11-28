CREATE TRIGGER variant_dimension_history
BEFORE UPDATE OF dimension ON product_variants
WHEN NEW.dimension <> OLD.dimension AND (
  EXISTS (SELECT 1 FROM inventory_movements WHERE store_id=OLD.store_id AND variant_id=OLD.id)
  OR EXISTS (SELECT 1 FROM invoice_items WHERE store_id=OLD.store_id AND variant_id=OLD.id)
)
BEGIN
  SELECT RAISE(ABORT, 'Variant dimension has historical references');
END;
--> statement-breakpoint
CREATE TRIGGER store_currency_history
BEFORE UPDATE OF currency_code,currency_scale ON stores
WHEN (NEW.currency_code <> OLD.currency_code OR NEW.currency_scale <> OLD.currency_scale) AND (
  EXISTS (SELECT 1 FROM invoices WHERE store_id=OLD.id)
  OR EXISTS (SELECT 1 FROM payments WHERE store_id=OLD.id)
  OR EXISTS (SELECT 1 FROM ledger_entries WHERE store_id=OLD.id)
)
BEGIN
  SELECT RAISE(ABORT, 'Store currency has financial history');
END;
