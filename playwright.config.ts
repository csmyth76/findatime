import { defineConfig } from "@playwright/test";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Local data for the tests, kept apart from the .wrangler folder used for development.
const state = process.env.E2E_STATE ?? join(tmpdir(), "better-when2meet-e2e-3") // bumped when the schema gains a column;
const port = 8792;
const phone = (width: number) => ({ viewport: { width, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

export default defineConfig({
  testDir: "tests/e2e",
  outputDir: process.env.E2E_OUTPUT ?? "test-results",
  fullyParallel: true,
  workers: 3,
  timeout: 40_000,
  expect: { timeout: 7_000 },
  reporter: "list",
  use: { baseURL: `http://localhost:${port}`, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "desktop-1280", use: { browserName: "chromium", viewport: { width: 1280, height: 800 } } },
    { name: "phone-360", use: { browserName: "chromium", ...phone(360) } },
    { name: "phone-390", use: { browserName: "chromium", ...phone(390) } },
    { name: "webkit-390", use: { browserName: "webkit", ...phone(390) } },
  ],
  webServer: {
    command: `npm run build && npx wrangler d1 execute better-when2meet --local --persist-to "${state}" --file=schema.sql && npx wrangler dev --local --port ${port} --inspector-port 9292 --persist-to "${state}"`,
    url: `http://localhost:${port}`,
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
