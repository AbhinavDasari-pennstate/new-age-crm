import { expect, test } from "@playwright/test";
import { APP } from "./support/env";
import { recordRequests } from "./support/enquiry";
import { resetBackend } from "./support/helpers";

test.beforeEach(resetBackend);

const PAGES = ["/", "/programmes", "/programmes/bsc-physics", "/programmes/ma-english", "/privacy", "/accessibility", "/parent/start?r=0123456789abcdef&p=bsc-physics"];

for (const lang of ["en", "hi"]) {
  test(`every step 0 page (${lang}) sends no personal data, sets no cookie and loads nothing from another site`, async ({ page, context }) => {
    const seen = recordRequests(page);
    const setCookies: string[] = [];
    page.on("response", async (res) => {
      const h = (await res.allHeaders())["set-cookie"];
      if (h) setCookies.push(`${res.url()}: ${h}`);
    });
    for (const p of PAGES) {
      await page.goto(`${p}${p.includes("?") ? "&" : "?"}lang=${lang}`, { waitUntil: "networkidle" });
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    }
    expect(seen.length).toBeGreaterThan(PAGES.length);
    for (const r of seen) {
      expect(r.url.startsWith(APP), `a request left this site: ${r.url}`).toBe(true);
      expect(r.method, r.url).toBe("GET");
      expect(r.body, r.url).toBeNull();
    }
    expect(setCookies).toEqual([]);
    expect(await context.cookies()).toEqual([]);
    expect(await page.evaluate(() => ({ local: { ...localStorage }, session: sessionStorage.length }))).toEqual({ local: { "app-visits": "2" }, session: 0 });
  });
}

test("the eligibility checker keeps the marks on the phone: typing them sends nothing", async ({ page }) => {
  await page.goto("/programmes/bsc-physics?lang=en", { waitUntil: "networkidle" });
  const seen = recordRequests(page);
  await page.getByLabel("Overall marks (%)").fill("72.5");
  await expect(page.getByRole("status").filter({ hasText: "Fill in every mark" })).toBeVisible();
  await page.getByLabel("Physics marks (%)").fill("50");
  await expect(page.getByRole("status")).toContainText("Your marks are below what this programme asks for.");
  await expect(page.getByRole("status")).toContainText("Physics: the programme asks for 55%, you entered 50%.");
  await page.getByLabel("Physics marks (%)").fill("58");
  await expect(page.getByRole("status")).toContainText("Your marks meet what this programme asks for.");
  await page.getByLabel("Overall marks (%)").press("Enter");
  expect(seen, "typing marks made a request").toEqual([]);
  expect(page.url()).not.toMatch(/72|marks/);
});

test("a programme with no published rule says to ask, and the page offers no checker for it", async ({ page }) => {
  await page.goto("/programmes/ma-english", { waitUntil: "networkidle" });
  await expect(page.getByText("The college has not published an eligibility rule")).toBeVisible();
  await expect(page.getByLabel("Overall marks (%)")).toHaveCount(0);
});

test("the prospectus downloads with no form, no cookie and nothing recorded about the visitor", async ({ page, context }) => {
  await page.goto("/programmes/bsc-physics", { waitUntil: "networkidle" });
  const href = await page.getByRole("link", { name: "Download the prospectus (PDF)" }).getAttribute("href");
  expect(href).toBe("/prospectus/bsc-physics.pdf");
  const res = await context.request.get(`${APP}${href}`);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("application/pdf");
  expect(res.headers()["set-cookie"]).toBeUndefined();
  expect((await res.body()).subarray(0, 5).toString()).toBe("%PDF-");
  expect(await context.cookies()).toEqual([]);
  // Only a file a listed programme names is served.
  for (const bad of ["/prospectus/unknown.pdf", "/prospectus/..%2Fenv.pdf", "/prospectus/bsc-physics.PDF"]) expect((await context.request.get(`${APP}${bad}`)).status()).toBe(404);
});

test("the footer of every page names the Data Protection Officer and links the two statements", async ({ page }) => {
  for (const p of ["/", "/programmes", "/privacy"]) {
    await page.goto(p, { waitUntil: "networkidle" });
    await expect(page.getByText("Dr Meera Rao, Data Protection Officer")).toBeVisible();
    await expect(page.getByRole("link", { name: "dpo@newage.test" }).last()).toHaveAttribute("href", "mailto:dpo@newage.test");
    await expect(page.getByRole("link", { name: "Privacy notice" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Accessibility statement" })).toBeVisible();
  }
});

test("the privacy page shows the current notice in the page language, with its version", async ({ page }) => {
  await page.goto("/privacy", { waitUntil: "networkidle" });
  await expect(page.getByText("Contact me about my enquiry")).toBeVisible();
  await expect(page.getByText("This is version 1 of the notice.")).toBeVisible();
  await page.goto("/privacy?lang=hi", { waitUntil: "networkidle" });
  await expect(page.getByText("मेरी पूछताछ के बारे में मुझसे संपर्क करें")).toBeVisible();
  await expect(page.locator("div[lang]").first()).toHaveAttribute("lang", "hi");
});
