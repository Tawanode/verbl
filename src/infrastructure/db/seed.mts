import type Database from "better-sqlite3";
import { aliases, variants } from "./catalogue-fixtures.mts";

const profiles = { sweets: "Sweet shop", grocery: "General store" } as const;
export type ProfileId = keyof typeof profiles;

function seedAliasLocale(value: string): string {
  return /[\u0900-\u097f]/u.test(value) ||
    ["samose", "chawal", "tel", "cheeni", "namak", "aata", "atta", "chai", "sabun", "dudh", "doodh"].includes(value)
    ? "hi-IN"
    : "en-IN";
}

function backfillSeedAliases(db: Database.Database, store: ProfileId) {
  const isDemo = db
    .prepare("SELECT 1 FROM stores WHERE id=? AND is_demo=1")
    .get(store);
  if (!isDemo) return;
  const now = Date.now();
  const findVariant = db.prepare(
    "SELECT id FROM product_variants WHERE id=? AND store_id=? AND active=1",
  );
  const insertIgnoreAlias = db.prepare(
    "INSERT OR IGNORE INTO product_aliases(id,store_id,variant_id,alias,normalized_alias,locale,source,created_at) VALUES (?,?,?,?,?,?,'SEED',?)",
  );
  const removeAmbiguousSingleLaddu = db.prepare(
    "DELETE FROM product_aliases WHERE store_id=? AND variant_id=? AND source='SEED' AND normalized_alias IN ('laddu','लड्डू')",
  );
  removeAmbiguousSingleLaddu.run(store, store + "-S02");
  for (const [sku, label] of variants) {
    if (sku.startsWith("S") !== (store === "sweets")) continue;
    const id = store + "-" + sku;
    if (!findVariant.get(id, store)) continue;
    const family = label.split(" ₹")[0];
    for (const value of [...new Set([family, label, ...(aliases[sku] ?? [])])]) {
      const normalized = value.normalize("NFKC").toLowerCase();
      insertIgnoreAlias.run(
        id + "-alias-seed-" + normalized.replace(/\s+/g, "_"),
        store,
        id,
        value,
        normalized,
        seedAliasLocale(value),
        now,
      );
    }
  }
}

function insertProfile(db: Database.Database, store: ProfileId) {
  const marker = db
    .prepare("SELECT seed_version FROM seed_profiles WHERE store_id=?")
    .get(store);
  if (marker) {
    backfillSeedAliases(db, store);
    return;
  }
  const now = Date.now();
  // A colliding unmarked store must never acquire fictional stock or demo status.
  db.prepare(
    "INSERT INTO stores(id,name,industry,currency_code,currency_scale,locale,timezone,is_demo,created_at) VALUES (?,?,?,'INR',2,'en-IN','Asia/Kolkata',1,?)",
  ).run(store, profiles[store], store, now);
  const product = db.prepare(
    "INSERT INTO products(id,store_id,name,normalized_name,active,created_at,updated_at) VALUES (?,?,?,?,1,?,?)",
  );
  const variant = db.prepare(
    "INSERT INTO product_variants(id,store_id,product_id,sku,label,attributes_json,dimension,display_unit,price_basis_qty,rate_minor,stock_qty,low_stock_qty,revision,active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,0,1,1,?,?)",
  );
  const movement = db.prepare(
    "INSERT INTO inventory_movements(id,store_id,variant_id,kind,delta_qty,balance_after,created_at) VALUES (?,?,?,'OPENING',?,?,?)",
  );
  const alias = db.prepare(
    "INSERT OR IGNORE INTO product_aliases(id,store_id,variant_id,alias,normalized_alias,locale,source,created_at) VALUES (?,?,?,?,?,?,'SEED',?)",
  );
  const families = new Set<string>();
  for (const [sku, label, dimension, basis, rate, stock] of variants) {
    if (sku.startsWith("S") !== (store === "sweets")) continue;
    const family = label.split(" ₹")[0];
    const productId =
      store + "-" + family.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    if (!families.has(productId)) {
      product.run(productId, store, family, family.toLowerCase(), now, now);
      families.add(productId);
    }
    const id = store + "-" + sku;
    const point = label.match(/₹(\d+)/);
    const attributes = point
      ? { price_point_minor: Number(point[1]) * 100 }
      : sku === "S20"
        ? { size: "small" }
        : {};
    const unit =
      dimension === "MASS"
        ? "kg"
        : dimension === "VOLUME"
          ? "L"
          : /box/i.test(label)
            ? "box"
            : /packet/i.test(label) || point
              ? "packet"
              : "piece";
    variant.run(
      id,
      store,
      productId,
      sku,
      label,
      JSON.stringify(attributes),
      dimension,
      unit,
      basis,
      rate,
      stock,
      now,
      now,
    );
    movement.run(id + "-opening", store, id, stock, stock, now);
    for (const [i, value] of [
      ...new Set([family, label, ...(aliases[sku] ?? [])]),
    ].entries()) {
      const locale =
        /[\u0900-\u097f]/u.test(value) ||
        ["samose", "chawal", "tel", "cheeni"].includes(value)
          ? "hi-IN"
          : "en-IN";
      alias.run(
        id + "-alias-" + i,
        store,
        id,
        value,
        value.normalize("NFKC").toLowerCase(),
        locale,
        now,
      );
    }
  }
  db.prepare(
    "INSERT INTO customers(id,store_id,name,active,created_at,updated_at) VALUES (?,?,'Ramesh',1,?,?)",
  ).run(store + "-ramesh", store, now, now);
  db.prepare(
    "INSERT INTO carts(id,store_id,status,version,created_at,updated_at) VALUES (?,?,'OPEN',0,?,?)",
  ).run(store + "-draft", store, now, now);
  db.prepare("INSERT INTO invoice_sequences VALUES (?,1)").run(store);
  db.prepare("INSERT INTO seed_profiles VALUES (?,1,?)").run(store, now);
}

export function seed(db: Database.Database) {
  db.transaction(() => {
    insertProfile(db, "sweets");
    insertProfile(db, "grocery");
  }).immediate();
}

export function resetDemo(
  db: Database.Database,
  store: string,
  confirmation: string,
) {
  if (
    process.env.DEMO_MODE !== "true" ||
    confirmation !== "RESET:" + store ||
    (store !== "sweets" && store !== "grocery")
  )
    throw Error(
      "Demo reset requires demo mode, a known profile and explicit confirmation.",
    );
  db.transaction(() => {
    if (
      !db
        .prepare(
          "SELECT 1 FROM stores JOIN seed_profiles ON stores.id=seed_profiles.store_id WHERE id=? AND is_demo=1",
        )
        .get(store)
    )
      throw Error("Expected a seeded demo store.");
    const children = [
      "voice_events",
      "pending_clarifications",
      "command_receipts",
      "cart_actions",
      "cart_items",
      "operation_receipts",
      "inventory_movements",
      "ledger_entries",
      "payments",
      "invoice_items",
      "invoices",
      "carts",
      "customers",
      "product_aliases",
      "product_variants",
      "products",
      "invoice_sequences",
      "seed_profiles",
    ];
    for (const table of children)
      db.prepare("DELETE FROM " + table + " WHERE store_id=?").run(store);
    db.prepare("DELETE FROM stores WHERE id=?").run(store);
    insertProfile(db, store);
  }).immediate();
}
