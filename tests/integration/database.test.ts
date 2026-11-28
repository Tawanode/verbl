import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  migrate,
  openDatabase,
  ready,
} from "../../src/infrastructure/db/connection.mts";
import { resetDemo, seed } from "../../src/infrastructure/db/seed.mts";
import { repository } from "../../src/infrastructure/db/repository";

describe("M1 database", () => {
  let dir: string;
  let db: ReturnType<typeof openDatabase>;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "verbl-db-"));
    db = openDatabase(join(dir, "test.db"));
    migrate(db);
    seed(db);
  });
  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });
  const value = (sql: string) => db.prepare(sql).pluck().get();

  it("rolls back a partially applied migration and preserves pre-existing tables", () => {
    const existing = openDatabase(join(dir, "collision.db"));
    try {
      existing.exec("CREATE TABLE customers(note TEXT); INSERT INTO customers VALUES ('keep')");
      expect(() => migrate(existing)).toThrow();
      expect(existing.prepare("SELECT note FROM customers").pluck().get()).toBe("keep");
      expect(existing.prepare("SELECT name FROM sqlite_schema WHERE type='table'").pluck().all()).toEqual(["customers"]);
    } finally {
      existing.close();
    }
  });

  it("aborts both profile seeds on an unmarked store ID collision", () => {
    const existing = openDatabase(join(dir, "unmarked.db"));
    try {
      migrate(existing);
      existing.exec("INSERT INTO stores VALUES ('grocery','Existing','grocery','INR',2,'en-IN','Asia/Kolkata',0,1)");
      expect(() => seed(existing)).toThrow();
      expect(existing.prepare("SELECT name FROM stores").pluck().all()).toEqual(["Existing"]);
      expect(existing.prepare("SELECT count(*) FROM product_variants").pluck().get()).toBe(0);
    } finally {
      existing.close();
    }
  });

  it("DB01 applies the reviewed schema and verifies each connection", () => {
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
    expect(db.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(db.pragma("busy_timeout", { simple: true })).toBe(5000);
    expect(
      value(
        "SELECT count(*) FROM pragma_table_list WHERE strict=1 AND name NOT LIKE '__verbl%'",
      ),
    ).toBe(19);
    expect(db.pragma("foreign_key_check")).toEqual([]);
    expect(ready(db)).toEqual({ migrated: true, seeded: true });
  });
  it("DB01 preserves merchant edits, movements and empty demo ledgers on replay", () => {
    db.prepare(
      "UPDATE product_variants SET rate_minor=99 WHERE store_id='sweets' AND sku='S01'",
    ).run();
    migrate(db);
    seed(db);
    expect(
      value("SELECT rate_minor FROM product_variants WHERE sku='S01'"),
    ).toBe(99);
    for (const [table, count] of Object.entries({
      stores: 2,
      products: 35,
      product_variants: 40,
      inventory_movements: 40,
      seed_profiles: 2,
      carts: 2,
      customers: 2,
      ledger_entries: 0,
      invoices: 0,
      __verbl_migrations: 2,
    })) {
      expect(value("SELECT count(*) FROM " + table)).toBe(count);
    }
  });
  it("matches every SKU, label, dimension, price basis, rate and opening balance in the specification", () => {
    const spec = readFileSync("docs/DATABASE.md", "utf8");
    const rows = [
      ...spec.matchAll(
        /^\| ([SG]\d{2}) \| ([^|]+) \| (COUNT|MASS|VOLUME)\/(\d+)(?:g|mL)? \| (\d+) \| (\d+) \|/gm,
      ),
    ];
    expect(rows).toHaveLength(40);
    const lookup = db.prepare(
      "SELECT label, dimension, price_basis_qty, rate_minor, stock_qty FROM product_variants WHERE store_id=? AND sku=?",
    );
    for (const [, sku, label, dimension, basis, rupees, stock] of rows) {
      expect(
        lookup.get(sku.startsWith("S") ? "sweets" : "grocery", sku),
      ).toEqual({
        label,
        dimension,
        price_basis_qty: Number(basis),
        rate_minor: Number(rupees) * 100,
        stock_qty: Number(stock),
      });
    }
  });
  it("rejects migration drift without modifying existing data", () => {
    db.exec("UPDATE __verbl_migrations SET hash='different'");
    expect(() => migrate(db)).toThrow(/history mismatch/);
    expect(ready(db).migrated).toBe(false);
    expect(value("SELECT count(*) FROM product_variants")).toBe(40);
  });
  it("DB02 rejects cross-store and missing parent references", () => {
    const set = db.prepare(
      "UPDATE carts SET customer_id=? WHERE store_id='sweets'",
    );
    expect(() => set.run("grocery-ramesh")).toThrow(/FOREIGN KEY/);
    expect(() => set.run("missing")).toThrow(/FOREIGN KEY/);
  });
  it("enforces scoped SKU and barcode uniqueness while accepting absent barcodes", () => {
    const sku = db.prepare(
      "UPDATE product_variants SET sku=? WHERE id='grocery-G01'",
    );
    expect(() => sku.run("G02")).toThrow(/UNIQUE/);
    sku.run("S01");
    expect(
      value("SELECT count(*) FROM product_variants WHERE barcode IS NULL"),
    ).toBe(40);
    expect(() =>
      db.exec(
        "UPDATE product_variants SET barcode='same' WHERE store_id='grocery'",
      ),
    ).toThrow(/UNIQUE/);
  });
  it.each([
    "stock_qty=-1",
    "rate_minor=0.5",
    "rate_minor=1000000000001",
    "price_basis_qty=0",
    "revision=0",
    "attributes_json='[]'",
    "dimension='TIME'",
    "display_unit='m'",
  ])("DB05 rejects invalid %s", (assignment) => {
    expect(() =>
      db.exec("UPDATE product_variants SET " + assignment + " WHERE sku='S01'"),
    ).toThrow();
  });
  it("supports length independently of the industry profile", () => {
    expect(() =>
      db.exec(
        "UPDATE product_variants SET dimension='LENGTH', display_unit='m' WHERE sku='S01'",
      ),
    ).toThrow(/historical/);
    db.exec(
      "INSERT INTO product_variants SELECT 'fabric',store_id,product_id,'FAB','Fabric',NULL,'{}','LENGTH','m',100,1200,0,0,1,1,created_at,updated_at FROM product_variants WHERE sku='S01'",
    );
    expect(
      repository(db)
        .catalogue("sweets")
        .find((v) => v.sku === "FAB")?.dimension,
    ).toBe("LENGTH");
  });
  it("preserves the store currency once financial history exists", () => {
    db.exec(
      "INSERT INTO invoices VALUES ('fixture','sweets','sweets-draft',NULL,'VBL-000001','INR',2,'Sweet shop',NULL,0,'CASH',1)",
    );
    expect(() =>
      db.exec("UPDATE stores SET currency_code='EUR' WHERE id='sweets'"),
    ).toThrow(/financial history/);
  });
  it("returns scoped active catalogue, aliases and price-point attributes", () => {
    const repo = repository(db);
    expect(repo.stores()).toHaveLength(2);
    expect(repo.hasStore("absent")).toBe(false);
    expect(repo.catalogue("absent")).toEqual([]);
    const goods = repo.catalogue("grocery");
    expect(goods).toHaveLength(20);
    expect(goods.filter((v) => v.name === "Good Day")).toHaveLength(3);
    expect(goods.find((v) => v.sku === "G03")).toMatchObject({
      rateMinor: 5000,
      stockQty: 40,
      attributes: { price_point_minor: 5000 },
    });
    expect(
      goods.find((v) => v.sku === "G08")?.aliases.map((a) => a.alias),
    ).toContain("चीनी");
    db.exec(
      "UPDATE products SET active=0 WHERE store_id='grocery' AND name='Good Day'",
    );
    expect(repo.catalogue("grocery")).toHaveLength(17);
  });
  it("DB06 reopens a persisted draft with store isolation and untouched stock", () => {
    db.exec(
      "INSERT INTO cart_items VALUES ('line','sweets','sweets-draft','sweets-S01',123,1,1)",
    );
    db.close();
    db = openDatabase(join(dir, "test.db"));
    const repo = repository(db);
    expect(repo.carts("sweets")).toHaveLength(1);
    expect(repo.draft("grocery", "sweets-draft")).toBeUndefined();
    expect(repo.draft("sweets", "sweets-draft")?.items[0].qty_base).toBe(123);
    expect(
      value("SELECT stock_qty FROM product_variants WHERE sku='S01'"),
    ).toBe(10000);
  });
  it("DB21 reconciles every opening movement with current stock", () => {
    expect(
      db
        .prepare(
          "SELECT v.id FROM product_variants v LEFT JOIN inventory_movements m ON m.store_id=v.store_id AND m.variant_id=v.id GROUP BY v.id HAVING v.stock_qty != COALESCE(SUM(m.delta_qty),0)",
        )
        .all(),
    ).toEqual([]);
  });
  it("DB23 requires a marked demo store and confirmation and resets only that store", () => {
    vi.stubEnv("DEMO_MODE", "false");
    expect(() => resetDemo(db, "sweets", "RESET:sweets")).toThrow();
    vi.stubEnv("DEMO_MODE", "true");
    expect(() => resetDemo(db, "sweets", "RESET:grocery")).toThrow();
    db.exec(
      "UPDATE products SET category='edited'; UPDATE stores SET is_demo=0 WHERE id='grocery'",
    );
    expect(() => resetDemo(db, "grocery", "RESET:grocery")).toThrow();
    resetDemo(db, "sweets", "RESET:sweets");
    expect(
      value(
        "SELECT count(*) FROM products WHERE store_id='grocery' AND category='edited'",
      ),
    ).toBe(15);
    expect(
      value(
        "SELECT count(*) FROM products WHERE store_id='sweets' AND category IS NULL",
      ),
    ).toBe(20);
  });
});
