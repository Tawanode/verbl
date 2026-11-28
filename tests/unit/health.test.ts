import { expect, it, vi } from "vitest";
import { getApplicationHealth } from "../../src/server/health";

it("samples process uptime on each readiness check", () => {
  const uptime = vi.spyOn(process, "uptime");
  try {
    uptime.mockReturnValueOnce(1.9).mockReturnValueOnce(4.2);
    expect(getApplicationHealth().services.application.uptimeSeconds).toBe(1);
    expect(getApplicationHealth().services.application.uptimeSeconds).toBe(4);
  } finally {
    uptime.mockRestore();
  }
});
