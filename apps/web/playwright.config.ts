import { defineConfig, devices } from "@playwright/test";

// Smoke runs against a built app by default. Set SMOKE_URL to point it at any
// page instead (ci-selftest uses this to run it against a deliberately bad page).
// Set PW_CHANNEL=chrome to use an installed Chrome when the bundled Chromium
// is not installed. CI installs the bundled Chromium and leaves it unset.
const port = 3100;

export default defineConfig({
  testDir: "./e2e",
  reporter: [["list"]],
  use: { browserName: "chromium", channel: process.env.PW_CHANNEL || undefined },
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
  webServer: process.env.SMOKE_URL
    ? undefined
    : {
        command: "pnpm start",
        url: `http://127.0.0.1:${port}/`,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
});
