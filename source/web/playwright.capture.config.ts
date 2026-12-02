import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

const external = process.env.E2E_BASE_URL;
const port = process.env.CAPTURE_PORT ?? "18081";
const baseURL = external ?? `http://127.0.0.1:${port}`;
const dbDir = mkdtempSync(join(tmpdir(), "matchmark-capture-"));

export default defineConfig({
  testDir: "e2e/capture",
  testMatch: "**/*.capture.spec.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: true,
  retries: 0,
  reporter: "list",
  expect: { timeout: 20_000 },
  use: { baseURL, trace: "retain-on-failure" },
  projects: [
    {
      name: "capture",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 2,
      },
    },
  ],
  webServer: external
    ? undefined
    : {
        command: "go run ./cmd/server",
        cwd: "..",
        url: `${baseURL}/`,
        reuseExistingServer: false,
        timeout: 180_000,
        env: {
          CGO_ENABLED: "0",
          ADMIN_USERNAME: process.env.E2E_ADMIN_USERNAME ?? "e2e-admin",
          ADMIN_PASSWORD: process.env.E2E_ADMIN_PASSWORD ?? "e2e-admin-password-1234",
          DB_PATH: join(dbDir, "matchmark.db"),
          LISTEN_ADDR: `127.0.0.1:${port}`,
          TRUSTED_PROXY: "127.0.0.1",
        },
      },
});
