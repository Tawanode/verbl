import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { carts } from "../../application/cart";
import { historyState, outcomeSchema } from "../../application/cart-contracts";
import type { CartRepository, CartVariant, Currency } from "../../application/cart-repository";
import { CommerceError } from "../../domain/commerce";
import { repository } from "./repository";

type VariantRow = Omit<CartVariant, "active"> & { active: number };
const variantQuery = `
  SELECT v.id AS variant_id, p.name AS productName, v.label, v.sku, v.dimension,
    v.display_unit AS displayUnit, v.price_basis_qty AS priceBasisQty,
    v.rate_minor AS rateMinor, v.stock_qty AS stockQty, v.revision,
    (v.active AND p.active) AS active
  FROM product_variants v
  JOIN products p ON p.store_id=v.store_id AND p.id=v.product_id`;
const variant = (row: VariantRow): CartVariant => ({ ...row, active: row.active === 1 });

function scoped(db: Database.Database, store: string, cart: string): CartRepository {
  const foundation = repository(db);
  const now = Date.now();
  return {
    draft: () => foundation.draft(store, cart),
    lineVariants: () =>
      db
        .prepare<[string, string], VariantRow>(
          variantQuery +
            `
      JOIN cart_items i ON i.store_id=v.store_id AND i.variant_id=v.id
      WHERE i.store_id=? AND i.cart_id=?`,
        )
        .all(store, cart)
        .map(variant),
    variant(id) {
      const row = db
        .prepare<[string, string], VariantRow>(variantQuery + " WHERE v.store_id=? AND v.id=?")
        .get(store, id);
      return row && variant(row);
    },
    putLine(id, variantId, qtyBase) {
      const result = db
        .prepare(
          `INSERT INTO cart_items
        (id,store_id,cart_id,variant_id,qty_base,created_at,updated_at) VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET qty_base=excluded.qty_base,updated_at=excluded.updated_at
        WHERE cart_items.store_id=excluded.store_id AND cart_items.cart_id=excluded.cart_id
          AND cart_items.variant_id=excluded.variant_id`,
        )
        .run(id, store, cart, variantId, qtyBase, now, now);
      if (result.changes !== 1) throw new Error("Cart line identity mismatch.");
    },
    removeLine(id) {
      db.prepare("DELETE FROM cart_items WHERE store_id=? AND cart_id=? AND id=?").run(
        store,
        cart,
        id,
      );
    },
    putPending(id, commandId, clause, reason, proposal, candidates) {
      db.prepare(
        `INSERT INTO pending_clarifications
        (id,store_id,cart_id,originating_command_id,clause_index,kind,proposal_json,candidate_ids_json,status,created_at)
        VALUES (?,?,?,?,?,?,?,?,'OPEN',?)`,
      ).run(
        id,
        store,
        cart,
        commandId,
        clause,
        reason,
        JSON.stringify(proposal),
        JSON.stringify(candidates),
        now,
      );
    },
    pendingStatus(id, status) {
      const result = db
        .prepare(
          `UPDATE pending_clarifications SET status=?,resolved_at=?
        WHERE store_id=? AND cart_id=? AND id=?`,
        )
        .run(status, status === "OPEN" ? null : now, store, cart, id);
      if (result.changes !== 1) throw new Error("Missing clarification record.");
    },
    receipt(commandId) {
      const row = db
        .prepare<[string, string, string], { hash: string; outcomes: string }>(
          `
        SELECT request_hash AS hash,outcome_json AS outcomes FROM command_receipts
        WHERE store_id=? AND cart_id=? AND command_id=?`,
        )
        .get(store, cart, commandId);
      return (
        row && { hash: row.hash, outcomes: outcomeSchema.array().parse(JSON.parse(row.outcomes)) }
      );
    },
    startReceipt(command, hash) {
      db.prepare(
        `INSERT INTO command_receipts
        (id,store_id,cart_id,command_id,request_hash,source,outcome_json,resulting_version,created_at)
        VALUES (?,?,?,?,?,?,'[]',?,?)`,
      ).run(
        randomUUID(),
        store,
        cart,
        command.commandId,
        hash,
        command.source.toUpperCase(),
        command.expectedVersion,
        now,
      );
    },
    finishReceipt(commandId, version, outcomes) {
      db.prepare(
        `UPDATE command_receipts SET outcome_json=?,resulting_version=?
        WHERE store_id=? AND cart_id=? AND command_id=?`,
      ).run(JSON.stringify(outcomes), version, store, cart, commandId);
    },
    diagnostic(command, outcomes, elapsedMs) {
      const statuses = new Set(outcomes.map((entry) => entry.status));
      const reasons = [...new Set(outcomes.flatMap((entry) => entry.reasonCode ?? []))];
      db.prepare(
        `INSERT INTO voice_events
        (id,store_id,cart_id,command_id,source,intent_summary,outcome,latency_ms,error_code,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        randomUUID(), store, cart, command.commandId, command.source.toUpperCase(),
        outcomes.map((entry) => entry.intent).join(","),
        statuses.size === 1 ? outcomes[0].status : "partial",
        elapsedMs, reasons.join(",") || null, Date.now(),
      );
    },
    latestChange() {
      const row = db
        .prepare<[string, string], { id: string; before_json: string }>(
          `
        SELECT id,before_json FROM cart_actions WHERE store_id=? AND cart_id=? AND undone_at IS NULL
        AND action_type NOT IN ('UNDO','CANCEL_CART') ORDER BY sequence DESC LIMIT 1`,
        )
        .get(store, cart);
      return row && { id: row.id, before: historyState.parse(JSON.parse(row.before_json)) };
    },
    recentFocusVariantId() {
      const row = db
        .prepare<[string, string], { before_json: string; after_json: string }>(
          `
        SELECT before_json, after_json FROM cart_actions
        WHERE store_id=? AND cart_id=? AND undone_at IS NULL
        AND action_type NOT IN ('UNDO','CANCEL_CART')
        ORDER BY sequence DESC LIMIT 1`,
        )
        .get(store, cart);
      if (!row) return null;
      const before = historyState.parse(JSON.parse(row.before_json));
      const after = historyState.parse(JSON.parse(row.after_json));
      const beforeQty = new Map(before.lines.map((l) => [l.variant_id, l.qty_base]));
      const changedOrAdded = after.lines.filter(
        (l) => beforeQty.get(l.variant_id) !== l.qty_base,
      );
      return changedOrAdded.length === 1 ? changedOrAdded[0].variant_id : null;
    },
    markUndone(id) {
      db.prepare("UPDATE cart_actions SET undone_at=? WHERE store_id=? AND cart_id=? AND id=?").run(
        now,
        store,
        cart,
        id,
      );
    },
    audit(commandId, sequence, kind, before, after) {
      db.prepare(
        `INSERT INTO cart_actions
        (id,store_id,cart_id,action_group_id,sequence,action_type,before_json,after_json,created_at)
        VALUES (?,?,?,?,?,?,?,?,?)`,
      ).run(
        randomUUID(),
        store,
        cart,
        commandId,
        sequence,
        kind,
        JSON.stringify(before),
        JSON.stringify(after),
        now,
      );
    },
    advance(version, cancel) {
      const changed = db
        .prepare(
          `UPDATE carts SET version=version+1, updated_at=?, status=?, closed_at=?
        WHERE store_id=? AND id=? AND status='OPEN' AND version=?`,
        )
        .run(now, cancel ? "CANCELLED" : "OPEN", cancel ? now : null, store, cart, version);
      if (changed.changes !== 1)
        throw new CommerceError(409, "STALE_VERSION", "Reload the current cart and retry.");
    },
  };
}

export function cartService(db: Database.Database) {
  return carts({
    read: (work) => db.transaction(work)(),
    write: (work) => db.transaction(work).immediate(),
    savepoint: (work) => db.transaction(work)(),
    currency: (store) =>
      db
        .prepare<[string], Currency>(
          `SELECT currency_code AS currencyCode,
      currency_scale AS currencyScale FROM stores WHERE id=?`,
        )
        .get(store),
    insertCart(store, cart) {
      const now = Date.now();
      db.prepare(
        `INSERT INTO carts (id,store_id,status,version,created_at,updated_at)
        VALUES (?,?,'OPEN',0,?,?)`,
      ).run(cart, store, now, now);
    },
    forCart: (store, cart) => scoped(db, store, cart),
  });
}
