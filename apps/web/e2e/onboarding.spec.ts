import { expect, test } from "@playwright/test";
import { resetBackend, signInAndEnrol } from "./support/helpers";
import { expectFits, lookEverywhere, shot } from "./support/look";

test.beforeEach(resetBackend);

// R1-M13: the onboarding checklist. Five things the college confirms before it goes live, and the Finish button stays off until the signed processing agreement
// (and the other four) are in. The refusal that backs this when the button is bypassed is proven in supabase/tests/database/onboarding_gate.test.sql.
const row = (page: import("@playwright/test").Page, title: string) => page.getByTestId("onboarding-item").filter({ hasText: title });

test("the administrator works down the checklist, and Finish opens only when all five are done", async ({ page }, info) => {
  await signInAndEnrol(page, "admin@college.test");
  await page.goto("/staff/setup");
  await page.getByRole("link", { name: "Onboarding checklist" }).click();
  await expect(page).toHaveURL(/\/staff\/setup\/onboarding$/);
  await expect(page.getByTestId("onboarding-item")).toHaveCount(5);
  await expect(page.getByTestId("onboarding-item").filter({ hasText: "Not done" })).toHaveCount(5);
  await expect(page.getByRole("button", { name: "Finish onboarding" })).toBeDisabled();
  // Why it is off is on the page, beside the button, and each state is said once (in the margin), not again in the column.
  await expect(page.getByTestId("onboarding-missing")).toHaveText("Still missing: the signed agreement, the DLT registration, billing in INR, the CERT-In contact, the sub-processor register");
  await expect(page.getByTestId("onboarding-item").first().getByText("Not done")).toHaveCount(1);
  await expectFits(page);
  await shot(page, info, "onboarding-blocked");

  // The signed agreement: the wording is the lawyer's, so this only records that a signed copy exists and where it is filed.
  const agreement = row(page, "Signed processing agreement");
  await agreement.getByLabel("Version").fill("2027-01");
  await agreement.getByLabel("Signed on").fill("2026-12-01");
  await agreement.getByLabel("Signed for the college by").fill("The Registrar");
  await agreement.getByLabel("Signed for New Age by").fill("A Director");
  await agreement.getByLabel("Where the signed copy is filed").fill("agreements/stjohns-2027-01.pdf");
  await agreement.getByRole("button", { name: "Record the agreement" }).click();
  await expect(page.getByText("The agreement is recorded.")).toBeVisible();
  await expect(row(page, "Signed processing agreement")).toContainText("Version 2027-01");
  await expect(row(page, "Signed processing agreement")).toContainText("within 2 hours");
  await expect(page.getByRole("button", { name: "Finish onboarding" })).toBeDisabled();
  await expect(page.getByTestId("onboarding-missing")).toHaveText("Still missing: the DLT registration, billing in INR, the CERT-In contact, the sub-processor register");

  await row(page, "DLT registration for SMS").getByLabel("DLT registration for SMS").fill("1101234567890123456");
  await row(page, "DLT registration for SMS").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();

  await row(page, "WhatsApp Business account").getByLabel("Yes, confirmed").check();
  await row(page, "WhatsApp Business account").getByRole("button", { name: "Save" }).click();
  await row(page, "CERT-In point of contact").getByLabel("CERT-In point of contact").selectOption({ label: "Ravi Counsellor" });
  await row(page, "CERT-In point of contact").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(page.getByTestId("onboarding-item").filter({ hasText: "Not done" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Finish onboarding" })).toBeDisabled();
  await expect(page.getByTestId("onboarding-missing")).toHaveText("Still missing: the sub-processor register");
  await shot(page, info, "onboarding-one-left");

  await row(page, "Sub-processor register read").getByLabel("Yes, confirmed").check();
  await row(page, "Sub-processor register read").getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("onboarding-item").filter({ hasText: "Not done" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Finish onboarding" })).toBeEnabled();
  await page.getByRole("button", { name: "Finish onboarding" }).click();
  // One line says it is finished, with the date; the flash that said the same is gone.
  await expect(page.getByText(/^Onboarding finished /)).toBeVisible();
  await expect(page.getByText("Onboarding is finished.")).toHaveCount(0);
  await expect(page.getByTestId("onboarding-missing")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Finish onboarding" })).toBeDisabled();
  await expectFits(page);
  await shot(page, info, "onboarding-done");
});

test("the agreement's hours decide the college's clock on the Breach Register", async ({ page, browser }, info) => {
  await signInAndEnrol(page, "admin@college.test");
  await page.goto("/staff/setup/onboarding");
  const agreement = row(page, "Signed processing agreement");
  await agreement.getByLabel("Version").fill("2027-01");
  await agreement.getByLabel("Signed on").fill("2026-12-01");
  await agreement.getByLabel("Signed for the college by").fill("The Registrar");
  await agreement.getByLabel("Signed for New Age by").fill("A Director");
  await agreement.getByLabel("Hours to tell the college of a breach (1 or 2)").fill("1");
  await agreement.getByLabel("Where the signed copy is filed").fill("agreements/x.pdf");
  await agreement.getByRole("button", { name: "Record the agreement" }).click();
  await expect(page.getByText("The agreement is recorded.")).toBeVisible();

  const other = await browser.newContext({ baseURL: info.project.use.baseURL, viewport: info.project.use.viewport ?? undefined });
  const dpo = await other.newPage();
  await signInAndEnrol(dpo, "dpo@college.test");
  await dpo.goto("/staff/breach");
  await dpo.locator('textarea[name="nature"]').fill("A shared drive was opened to the wrong group.");
  await dpo.getByLabel("Contact details").check();
  await dpo.getByLabel("People affected (best estimate)").fill("30");
  await dpo.getByRole("button", { name: "Open the breach" }).click();
  await expect(dpo.getByTestId("clock").filter({ hasText: "New Age tells the college" })).toContainText(/Open\. (5\d|\d) min left|Open\. 1 h left/);
  await other.close();
});

test("a counsellor is told the page is not theirs", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/setup/onboarding");
  await expect(page.getByText("Your role does not allow this.")).toBeVisible();
  await expect(page.getByTestId("onboarding-item")).toHaveCount(0);
});

test("it reads in light and dark, English and Hindi", async ({ page }, info) => {
  await signInAndEnrol(page, "admin@college.test");
  await page.goto("/staff/setup/onboarding");
  await lookEverywhere(page, info, "onboarding");
});
