import { expect, test, type Page } from "@playwright/test";
import { adultAccount, openApplications, startApplication } from "./support/apply";
import { FAKE } from "./support/env";
import { expectAccessible, resetBackend } from "./support/helpers";
import { lookWhenShooting } from "./support/look";

// R2-M3: what an applicant sees first after signing in: where each application stands, and the one thing to do next.

test.beforeEach(async () => {
  await resetBackend();
  await openApplications();
});

const set = async (patch: Record<string, unknown>): Promise<void> => {
  await fetch(`${FAKE}/__test/application-set`, { method: "POST", body: JSON.stringify(patch) });
};
const step = (page: Page, key: string) => page.locator(`li[data-step="${key}"]`);
const now = (page: Page) => page.locator('li[aria-current="step"]');
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test("a draft, then a sent application as the college moves it on", async ({ page }, info) => {
  test.setTimeout(180_000);
  await adultAccount(page);
  await startApplication(page);
  await page.goto("/account");
  await expect(now(page)).toHaveAttribute("data-step", "application");
  await expect(now(page)).toContainText("Finish the form and send it.");
  await expect(now(page).getByRole("link", { name: "Continue the application" })).toBeVisible();
  await expect(step(page, "fee_paid")).toHaveCount(0);
  await expectAccessible(page);
  await noSideways(page);
  await lookWhenShooting(page, info, "steps-draft");

  await set({ status: "submitted", feeCharged: true, number: "NA-A27-000001", submittedAt: "2026-12-18T05:00:00.000Z" });
  await page.goto("/account");
  await expect(now(page)).toHaveAttribute("data-step", "fee_paid");
  // Its own name, "Fee paid", would say it is done.
  await expect(now(page)).toContainText("Application fee");
  await expect(now(page)).toContainText("cannot be paid here yet");
  await expect(now(page).getByRole("link", { name: "+91 98765 11111" })).toBeVisible();
  await expect(now(page).getByRole("button")).toHaveCount(0);
  await expect(step(page, "application")).toContainText("18 Dec");
  await expect(page.getByTestId("application-number")).toHaveText("NA-A27-000001");
  await lookWhenShooting(page, info, "steps-fee-due");
  await now(page).getByRole("link", { name: "Read the application" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Application" })).toBeVisible();

  // A decision is not told by the status: shortlisted reads as review.
  await set({ status: "shortlisted" });
  await page.goto("/account");
  await expect(now(page)).toHaveAttribute("data-step", "review");
  await expect(page.locator("main")).not.toContainText(/shortlist/i);

  await set({ status: "offer_issued", dates: { offer_at: "2026-12-20T05:00:00.000Z", offer_expires_at: "2026-12-30T05:00:00.000Z" } });
  await page.goto("/account");
  await expect(now(page)).toHaveAttribute("data-step", "accepted");
  await expect(now(page)).toContainText("Your answer");
  await expect(now(page)).toContainText("Answer by 30 December 2026.");
  await lookWhenShooting(page, info, "steps-offer");

  await set({ status: "admission_confirmed", dates: { confirmed_at: "2026-12-22T05:00:00.000Z" } });
  await page.goto("/account");
  await expect(now(page)).toContainText("The admission is confirmed.");

  await set({ status: "withdrawn", dates: { withdrawn_at: "2026-12-22T05:00:00.000Z" } });
  await page.goto("/account");
  await expect(page.getByTestId("withdrawn")).toHaveText("This application was withdrawn on 22 December 2026.");
  await expect(page.locator("li[data-step]")).toHaveCount(0);
});

test("a draft whose consent was withdrawn, or whose intake has closed, says so and offers no dead button", async ({ page }, info) => {
  test.setTimeout(120_000);
  await adultAccount(page);
  const id = await startApplication(page);
  await page.goto("/account");
  await page.getByRole("button", { name: /^Withdraw this consent: .*application/i }).click();
  await expect(now(page)).toContainText("This application is on hold until you give your agreement.");
  // The way on is on this page, so the top does not send the person to the office.
  await expect(page.getByText("To go on with the application, read and agree again below.")).toBeVisible();
  await expect(page.getByText("They will help you start again.")).toHaveCount(0);
  await expect(now(page).getByRole("link", { name: "Continue the application" })).toHaveCount(0);
  await lookWhenShooting(page, info, "steps-agree-again");
  await now(page).getByRole("link", { name: "Read and agree" }).click();
  await expect(page).toHaveURL(new RegExp(`/account/application/${id}`));

  await fetch(`${FAKE}/__test/apply-close`);
  await page.goto("/account");
  await expect(now(page)).toContainText("Applications for this year are closed.");
  await page.goto("/account?withdraw=done");
  await expect(page.getByText("They will help you start again.")).toBeVisible();
  await expect(now(page).getByRole("link", { name: /Continue|Read and agree/ })).toHaveCount(0);
  await lookWhenShooting(page, info, "steps-closed");
});

test("a sent application whose agreement was taken back says so and leads to agreeing again, not to documents", async ({ page }, info) => {
  test.setTimeout(120_000);
  await adultAccount(page);
  const id = await startApplication(page);
  await set({ status: "submitted", number: "NA-A27-000002", submittedAt: "2026-12-18T05:00:00.000Z" });
  await page.goto("/account");
  await expect(now(page)).toHaveAttribute("data-step", "documents");
  await page.getByRole("button", { name: /^Withdraw this consent: .*application/i }).click();
  await expect(now(page)).toContainText("we need your agreement");
  await expect(now(page)).not.toContainText("The college checks the documents next");
  await expect(now(page).getByRole("link", { name: "Documents" })).toHaveCount(0);
  await noSideways(page);
  await lookWhenShooting(page, info, "steps-sent-agree-again");
  await now(page).getByRole("link", { name: "Read and agree" }).click();
  await expect(page).toHaveURL(new RegExp(`/account/application/${id}`));
  await expect(page.locator("form[action='/api/v1/application/consent']")).toBeVisible();

  // An offer and its last day are still told.
  await set({ status: "offer_issued", dates: { offer_at: "2026-12-20T05:00:00.000Z", offer_expires_at: "2026-12-30T05:00:00.000Z" } });
  await page.goto("/account");
  await expect(now(page)).toContainText("Answer by 30 December 2026.");
});
