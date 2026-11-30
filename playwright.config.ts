import { defineConfig } from "@playwright/test";

const port = 3100;
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  use: { baseURL, trace: "retain-on-failure" },
  projects: [
    {
      name: "desktop-foundation",
      testMatch: /foundation\.spec\.ts/,
      use: { viewport: { width: 1440, height: 900 } },
    },
    {
      name: "mobile",
      testMatch: /foundation\.spec\.ts/,
      use: { viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true },
    },
    {
      name: "desktop",
      testMatch: /counter\.spec\.ts/,
      dependencies: ["desktop-foundation", "mobile"],
      use: { viewport: { width: 1440, height: 900 } },
    },
    {
      name: "mobile-counter",
      testMatch: /counter\.spec\.ts/,
      dependencies: ["desktop"],
      use: { viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true },
    },
    {
      name: "desktop-management",
      testMatch: /management\.spec\.ts/,
      dependencies: ["mobile-counter"],
      use: { viewport: { width: 1440, height: 900 } },
    },
    {
      name: "mobile-management",
      testMatch: /management\.spec\.ts/,
      dependencies: ["desktop-management"],
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
    {
      name: "desktop-m6",
      testMatch: /m6-conversational\.spec\.ts/,
      dependencies: ["mobile-management"],
      use: { viewport: { width: 1440, height: 900 } },
    },
    {
      name: "mobile-m6",
      testMatch: /m6-conversational\.spec\.ts/,
      dependencies: ["desktop-m6"],
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
  ],
  webServer: {
    env: { DATABASE_PATH: ":memory:", NEXT_PUBLIC_VERBL_E2E: "1" },
    command: `node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port ${port}`,
    url: `${baseURL}/api/v1/health`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
