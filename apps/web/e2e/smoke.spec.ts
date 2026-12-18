import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const url = process.env.SMOKE_URL ?? "http://127.0.0.1:3100/";

test.beforeEach(async ({ page }, testInfo) => {
  if (!testInfo.project.metadata.lowEndAndroid) return;
  // Lighthouse "mobile slow 4G": CPU 4x slowdown, 1.6 Mbps down, 750 Kbps up, 150 ms latency.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 150,
    downloadThroughput: 200_000,
    uploadThroughput: 93_750,
  });
});

test("home page renders, fits the viewport and has no axe violations", async ({ page }) => {
  await page.goto(url);
  await expect(page).toHaveTitle(/New Age/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, "page scrolls sideways").toBeLessThanOrEqual(0);

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
});
