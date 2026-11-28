import { afterEach, expect, it, vi } from "vitest";
import { GET } from "../../src/app/api/v1/health/route";
import {
  database,
  closeDatabase,
} from "../../src/infrastructure/db/connection.mts";

afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
});

it("returns uncached readiness after migration and seed", async () => {
  vi.stubEnv("DATABASE_PATH", ":memory:");
  const response = GET();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("content-type")).toContain("application/json");
  expect(await response.json()).toEqual({
    ready: true,
    services: {
      application: { status: "ready", uptimeSeconds: expect.any(Number) },
      database: { connected: true, migrated: true, seeded: true },
    },
  });
});

it("returns 503 when an initialized database loses a seed marker", async () => {
  vi.stubEnv("DATABASE_PATH", ":memory:");
  database().exec("DELETE FROM seed_profiles WHERE store_id='sweets'");
  const response = GET();
  expect(response.status).toBe(503);
  expect((await response.json()).ready).toBe(false);
});
