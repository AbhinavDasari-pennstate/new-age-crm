import { expect, test } from "@playwright/test";
import { APP } from "./support/env";
import { recordRequests } from "./support/enquiry";
import { resetBackend } from "./support/helpers";

test.beforeEach(resetBackend);

// A college's own site puts one script tag on a page. It adds a link to the enquiry page; it makes no request of its own
// and sets no cookie, and the enquiry opens here, not inside the college's page.
// The college page is stood up on another loopback port: Chrome refuses a script from a loopback address on a page from a public
// name that is not https, which a real college site is.
const HOST = "http://127.0.0.1:3399";
// Chrome asks for permission before a page script reaches a loopback address; the test browser has nobody to ask. A real college
// page and this app are both public https sites, where the check does not apply.
test.use({ launchOptions: { args: ["--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights"] } });

for (const [attrs, expected] of [
  ["", `${APP}/enquire?src=widget`],
  [`data-programme="bsc-physics"`, `${APP}/enquire?src=widget&programme=bsc-physics`],
  [`data-programme="bsc-physics" data-lang="hi"`, `${APP}/enquire?src=widget&programme=bsc-physics&lang=hi`],
  [`data-label="Ask us"`, `${APP}/enquire?src=widget`],
  // Anything that is not a programme address name is dropped, never put into the link.
  [`data-programme="x&lang=hi&next=//evil.test"`, `${APP}/enquire?src=widget`],
] as const) {
  test(`the widget with ${attrs || "no options"} links to the enquiry page`, async ({ page, context }) => {
    await page.route(`${HOST}/**`, (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>College</title></head><body><main><h1>Our college</h1><p id="slot"></p><script src="${APP}/widget.js" ${attrs}></script></main></body></html>` }));
    const seen = recordRequests(page);
    await page.goto(`${HOST}/`);
    const a = page.locator("a[data-newage-enquire], main a").first();
    await expect(a).toBeVisible();
    await expect(a).toHaveAttribute("href", expected);
    await expect(a).toHaveAttribute("target", "_blank");
    await expect(a).toHaveAttribute("rel", /noopener/);
    expect(seen.filter((r) => r.url.startsWith(APP)).map((r) => r.url)).toEqual([`${APP}/widget.js`]);
    expect(await context.cookies()).toEqual([]);
    await expect(a).toHaveText(attrs.includes("data-label") ? "Ask us" : attrs.includes('data-lang="hi"') ? "पूछताछ करें" : "Enquire");
  });
}

test("the link opens the age step of the enquiry in a new tab", async ({ page, context }) => {
  await page.route(`${HOST}/**`, (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>College</title></head><body><main><h1>Our college</h1><script src="${APP}/widget.js" data-programme="ma-english"></script></main></body></html>` }));
  await page.goto(`${HOST}/`);
  const [popup] = await Promise.all([context.waitForEvent("page"), page.locator("main a").first().click()]);
  await popup.waitForLoadState();
  expect(popup.url()).toBe(`${APP}/enquire?src=widget&programme=ma-english`);
  await expect(popup.getByLabel("Day")).toBeVisible();
});
