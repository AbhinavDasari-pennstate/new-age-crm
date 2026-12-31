import { expect, test, type Page } from "@playwright/test";
import { adultAccount, listening, openApplications, saved, startApplication } from "./support/apply";
import { FAKE } from "./support/env";
import { backendState, resetBackend } from "./support/helpers";

// R2-M3: the link a reminder carries. Signed in it opens the draft at the section and field it was left at; signed out it goes
// through sign-in first. It never says whose an application is.

test.beforeEach(async () => {
  await resetBackend();
  await openApplications();
});

const NOBODY = "0f6f3b9a-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
const CONTACT = "98765 43210";

/** An adult with a draft left at the name field. */
async function draft(page: Page): Promise<string> {
  await adultAccount(page, CONTACT);
  const id = await startApplication(page);
  await listening(page);
  await page.getByLabel("Full name as on your certificates").fill("Asha Verma");
  await page.getByLabel("Full name as on your certificates").blur();
  await saved(page);
  return id;
}
const there = (page: Page, id: string) => expect(page).toHaveURL(new RegExp(`/account/application/${id}\\?s=[^#]+#f-legal_name$`));

test("signed in, the link opens the section and field; a sent one, or one that is not yours, opens the account page", async ({ page, browser, baseURL }) => {
  test.setTimeout(150_000);
  const id = await draft(page);
  await page.goto(`/account/resume/${id}`);
  await there(page, id);
  await page.goto(`/account/resume/${id}?lang=hi`);
  await expect(page).toHaveURL(new RegExp(`/account/application/${id}\\?s=[^#&]+&lang=hi#f-legal_name$`));

  for (const other of [NOBODY, "not-an-id", "%2F%2Fevil.test"]) {
    await page.goto(`/account/resume/${other}?lang=en`);
    await expect(page).toHaveURL(/\/account$/);
  }
  const stranger = await (await browser.newContext({ baseURL })).newPage();
  await adultAccount(stranger, "91234 56780");
  await stranger.goto(`/account/resume/${id}`);
  await expect(stranger).toHaveURL(/\/account$/);

  await fetch(`${FAKE}/__test/application-set`, { method: "POST", body: JSON.stringify({ status: "submitted", number: "NA-A27-000001" }) });
  await page.goto(`/account/resume/${id}`);
  await expect(page).toHaveURL(/\/account$/);
});

for (const lang of ["en", "hi"] as const) {
  test(`signed out, the link goes through sign-in and lands on the field, in ${lang}`, async ({ page }) => {
    test.setTimeout(150_000);
    const id = await draft(page);
    await page.context().clearCookies();
    await page.goto(`/account/resume/${id}${lang === "hi" ? "?lang=hi" : ""}`);
    await expect(page).toHaveURL(lang === "hi" ? /\/sign-in\?lang=hi$/ : /\/sign-in$/);
    const kept = (await page.context().cookies()).find((c) => c.name === "na_resume");
    expect(kept?.value).not.toContain(id);
    // The gate waits before it sends a second code to the same number.
    await fetch(`${FAKE}/__test/advance?ms=120000`);
    await page.locator('input[name="identifier"]').fill(CONTACT);
    await expect(page.locator('input[name="cf-turnstile-response"]')).toBeAttached();
    await page.locator('form[action="/api/v1/auth/otp/request"] button[type="submit"]').click();
    await page.locator('input[name="code"]').fill((await backendState()).outbox.at(-1)?.code ?? "");
    await page.locator('form[action="/api/v1/auth/otp/verify"] button[type="submit"]').click();
    await there(page, id);
    if (lang === "hi") await expect(page).toHaveURL(/lang=hi/);
    expect((await page.context().cookies()).some((c) => c.name === "na_resume" && c.value !== "")).toBe(false);
  });
}
