import { defineConfig, devices } from "@playwright/test";
import { appEnv, FAKE, GATEWAY, APP_PORT, OFF_PORT, offEnv } from "./e2e/support/env";

// Smoke runs against a built app by default. Set SMOKE_URL to point it at any
// page instead (ci-selftest uses this to run it against a deliberately bad page).
// Set PW_CHANNEL=chrome to use an installed Chrome when the bundled Chromium
// is not installed. CI installs the bundled Chromium and leaves it unset.
const port = APP_PORT;

export default defineConfig({
  testDir: "./e2e",
  // The sign-in specs share one fake backend, so they run one at a time. A SMOKE_URL run checks one page only.
  workers: 1,
  testMatch: process.env.SMOKE_URL ? /smoke\.spec\.ts/ : /\.spec\.ts$/,
  reporter: [["list"]],
  use: { browserName: "chromium", channel: process.env.PW_CHANNEL || undefined, baseURL: `http://127.0.0.1:${port}` },
  projects: [
    {
      // Default mobile project: low-end Android Chrome (CPU 4x slowdown, slow 4G).
      name: "mobile-390",
      use: { ...devices["Pixel 5"], viewport: { width: 390, height: 844 } },
      metadata: { lowEndAndroid: true },
    },
    {
      name: "desktop-1440",
      use: { viewport: { width: 1440, height: 900 } },
    },
  ],
  // The app runs against a fake of Supabase Auth, PostgREST, Turnstile and the SMS gateway (e2e/support/fake-backend.ts),
  // so no real service is touched. A fresh app each run: the environment above must be the one it starts with.
  webServer: process.env.SMOKE_URL
    ? undefined
    : [
        { command: "pnpm exec tsx e2e/support/fake-backend.ts", url: `${FAKE}/__health`, reuseExistingServer: false, timeout: 60_000 },
        // Asked without its key it answers 401, which is enough to know that it is up.
        { command: "pnpm exec tsx e2e/support/gateway-server.ts", url: `${GATEWAY}/v1/payments`, reuseExistingServer: false, timeout: 60_000 },
        { command: "pnpm start", url: `http://127.0.0.1:${port}/`, reuseExistingServer: false, timeout: 120_000, env: appEnv },
        { command: "pnpm start", url: `http://127.0.0.1:${OFF_PORT}/`, reuseExistingServer: false, timeout: 120_000, env: offEnv },
      ],
});
