import { expect, test, type Page } from "@playwright/test";
import { gzipSync } from "node:zlib";
import { adultAccount, openApplications, startApplication } from "./support/apply";
import { applicant, seed } from "./support/documents";
import { resetBackend } from "./support/helpers";

// The same figure as BUDGET_BYTES in ci/src/bundle-budget.ts (1 KB = 1,000 bytes).
const BUDGET_BYTES = 170_000;

// pnpm budget:bundle reads prerendered HTML, which a page that reads the query string and cookies does not have.
// So the applicant sign-in pages are measured here, as the browser loads them: every script under /_next/static,
// gzipped, must stay inside the same 170 KB budget (blueprint section 5).
// The public pages are measured the same way. The enquiry page is measured after the date is given, with the bot check's script
// left out: that comes from Cloudflare, not from this app's bundle.
async function measure(page: Page, path: string): Promise<number> {
  const sizes = new Map<string, number>();
  page.on("response", async (res) => {
    const url = new URL(res.url());
    if (url.pathname.startsWith("/_next/static/") && url.pathname.endsWith(".js") && res.ok()) sizes.set(url.pathname, gzipSync(await res.body()).length);
  });
  await page.goto(path, { waitUntil: "networkidle" });
  const total = [...sizes.values()].reduce((a, b) => a + b, 0);
  expect(sizes.size, "no scripts were measured").toBeGreaterThan(0);
  return total;
}

for (const path of ["/sign-in", "/sign-in?by=email&lang=hi", "/", "/programmes", "/programmes/bsc-physics", "/programmes/bsc-physics?lang=hi", "/enquire", "/enquire?lang=hi", "/privacy"]) {
  test(`${path} loads at most ${BUDGET_BYTES} bytes of gzipped JavaScript`, async ({ page }) => {
    expect(await measure(page, path)).toBeLessThanOrEqual(BUDGET_BYTES);
  });
}

// A signed-in page, measured after the sign-in so only its own load is counted.
test(`/account/documents loads at most ${BUDGET_BYTES} bytes of gzipped JavaScript`, async ({ page, context }, info) => {
  await resetBackend();
  await applicant(page);
  await seed({ applications: [{}], documents: [{ type: "class_10" }] });
  const signedIn = await context.newPage();
  const total = await measure(signedIn, "/account/documents");
  info.annotations.push({ type: "bytes", description: String(total) });
  console.log(`/account/documents: ${total} bytes of gzipped JavaScript`);
  expect(total).toBeLessThanOrEqual(BUDGET_BYTES);
});

// The application form is behind a sign-in: the page with the autosave script, the heaviest an applicant loads.
test(`the application form loads at most ${BUDGET_BYTES} bytes of gzipped JavaScript`, async ({ page }, testInfo) => {
  await resetBackend();
  await openApplications();
  await adultAccount(page);
  const id = await startApplication(page);
  // That page may still be loading its own scripts: leave it, so only the load below is measured.
  await page.goto("about:blank");
  const sizes = new Map<string, number>();
  page.on("response", async (res) => {
    const url = new URL(res.url());
    if (url.pathname.startsWith("/_next/static/") && url.pathname.endsWith(".js") && res.ok()) sizes.set(url.pathname, gzipSync(await res.body()).length);
  });
  // A fresh browser cache, as a person arriving from a link has.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await page.goto(`/account/application/${id}`, { waitUntil: "networkidle" });
  const total = [...sizes.values()].reduce((a, b) => a + b, 0);
  testInfo.annotations.push({ type: "bytes", description: String(total) });
  console.log(`application form: ${total} bytes of gzipped JavaScript`);
  expect(sizes.size, "no scripts were measured").toBeGreaterThan(0);
  expect(total).toBeLessThanOrEqual(BUDGET_BYTES);
});
