import { expect, it } from "vitest";
import { GET } from "../../src/app/api/v1/health/route";

it("returns uncached JSON for the running application as the only M0 service", async () => {
  const response = GET();
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("application/json");
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    services: { application: { status: "ready", uptimeSeconds: expect.any(Number) } },
  });
});
