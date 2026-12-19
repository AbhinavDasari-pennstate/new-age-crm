import { expect, test } from "@playwright/test";
import { gzipSync } from "node:zlib";

// The same figure as BUDGET_BYTES in ci/src/bundle-budget.ts (1 KB = 1,000 bytes).
const BUDGET_BYTES = 170_000;

// pnpm budget:bundle reads prerendered HTML, which a page that reads the query string and cookies does not have.
// So the applicant sign-in pages are measured here, as the browser loads them: every script under /_next/static,
// gzipped, must stay inside the same 170 KB budget (blueprint section 5).
// The public pages are measured the same way. The enquiry page is measured after the date is given, with the bot check's script
// left out: that comes from Cloudflare, not from this app's bundle.
for (const path of ["/sign-in", "/sign-in?by=email&lang=hi", "/", "/programmes", "/programmes/bsc-physics", "/programmes/bsc-physics?lang=hi", "/enquire", "/enquire?lang=hi", "/privacy"]) {
  test(`${path} loads at most ${BUDGET_BYTES} bytes of gzipped JavaScript`, async ({ page }) => {
    const sizes = new Map<string, number>();
    page.on("response", async (res) => {
      const url = new URL(res.url());
      if (url.pathname.startsWith("/_next/static/") && url.pathname.endsWith(".js") && res.ok()) sizes.set(url.pathname, gzipSync(await res.body()).length);
    });
    await page.goto(path, { waitUntil: "networkidle" });
    const total = [...sizes.values()].reduce((a, b) => a + b, 0);
    expect(sizes.size, "no scripts were measured").toBeGreaterThan(0);
    expect(total).toBeLessThanOrEqual(BUDGET_BYTES);
  });
}
