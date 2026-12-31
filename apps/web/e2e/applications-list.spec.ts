import { expect, test, type Page } from "@playwright/test";
import { expectAccessible, resetBackend, seedApplications, signInAndEnrol, signInAsStaff } from "./support/helpers";
import { TOTP_CODE } from "./support/env";
import { lookWhenShooting } from "./support/look";

// R2-M2: the staff list of applications and the accessibility line on a lead record, against the fake backend
// (support/fake-applications.ts answers as the SQL does; supabase/tests/database/applications_list.test.sql proves the real one).
test.beforeEach(async () => {
  await resetBackend();
  await seedApplications();
});

const main = (page: Page) => page.getByRole("main");

// On a phone the filters sit under "Filters"; it is already open when one is set.
async function openFilters(page: Page) {
  if (!(await page.getByLabel("Quota").isVisible())) await page.locator("summary", { hasText: "Filters" }).click();
}
async function filter(page: Page, label: string, option: string) {
  await openFilters(page);
  await page.getByLabel(label).selectOption({ label: option });
  await page.getByRole("button", { name: "Apply filters" }).click();
}

test("the director lists, counts and filters every application", async ({ page }, info) => {
  await signInAndEnrol(page, "director@college.test");
  await page.getByRole("link", { name: "Applications", exact: true }).first().click();
  await expect(page).toHaveURL(/\/staff\/applications$/);
  await expect(main(page)).toContainText("3 applications");
  const counts = page.getByRole("navigation", { name: "Applications by status" });
  await expect(counts.getByRole("link")).toHaveText(["All", "Drafts1", "Submitted, awaiting fee1", "Under scrutiny1"]);
  for (const name of ["Asha Rao", "Vikram Shah", "Neha Iyer"]) await expect(main(page).getByRole("link", { name: new RegExp(name) })).toBeVisible();
  await expectAccessible(page);
  await lookWhenShooting(page, info, "applications-director");

  await counts.getByRole("link", { name: /Drafts/ }).click();
  await expect(main(page)).toContainText("Vikram Shah");
  await expect(main(page)).not.toContainText("Asha Rao");

  await page.goto("/staff/applications");
  await filter(page, "Quota", "NRI");
  await expect(page).toHaveURL(/quota=nri/);
  await expect(main(page)).toContainText("Neha Iyer");
  await expect(main(page)).not.toContainText("Vikram Shah");

  await page.goto("/staff/applications");
  await filter(page, "Under 18", "Yes");
  await expect(main(page)).toContainText("1 application");
  await expect(main(page)).toContainText("Under 18");

  await page.goto("/staff/applications");
  await filter(page, "Category", "SC");
  await expect(page).toHaveURL(/category=sc/);
  await expect(main(page)).toContainText("Asha Rao");
  await expect(main(page)).not.toContainText("Neha Iyer");
  await lookWhenShooting(page, info, "applications-filtered");

  // A number typed into the search box stays out of the address.
  await page.goto("/staff/applications");
  await page.getByLabel("Application number or enquiry reference").fill("NA-A27-000003");
  await main(page).getByRole("button", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL(/\/staff\/applications\?searched=1$/);
  await expect(main(page)).toContainText("Neha Iyer");
  await expect(main(page)).not.toContainText("Asha Rao");
  await page.getByLabel("Application number or enquiry reference").fill("NA-A27-999999");
  await main(page).getByRole("button", { name: "Search", exact: true }).click();
  await expect(main(page)).toContainText("No application has this number or reference.");
  await lookWhenShooting(page, info, "applications-none-found");
  await main(page).getByRole("link", { name: "Clear" }).last().click();
  await expect(page).toHaveURL(/\/staff\/applications$/);
});

test("the director's lead record says when a person needs accessibility support, in Hindi too", async ({ page }, info) => {
  await signInAndEnrol(page, "director@college.test");
  await page.goto("/staff/applications");
  await main(page).getByRole("link", { name: /Asha Rao/ }).click();
  await expect(main(page)).toContainText("Needs accessibility support");
  await lookWhenShooting(page, info, "lead-record-support");
  await page.goto(`${new URL(page.url()).pathname}?lang=hi`);
  await expect(main(page)).toContainText("सुगम्यता सहायता चाहिए");
  await page.goto("/staff/applications");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("आवेदन");
  await expectAccessible(page);
});

test("a counsellor sees their own applications and no category anywhere", async ({ page }, info) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/applications");
  await expect(main(page)).toContainText("2 applications");
  await expect(main(page)).not.toContainText("Neha Iyer");
  await openFilters(page);
  await expect(page.getByLabel("Quota")).toBeVisible();
  await expect(page.getByLabel("Category")).toHaveCount(0);
  await lookWhenShooting(page, info, "applications-counsellor");

  await main(page).getByRole("link", { name: /Asha Rao/ }).click();
  await expect(main(page)).toContainText("Needs accessibility support");
  await page.goto("/staff/applications");
  await main(page).getByRole("link", { name: /Vikram Shah/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Vikram Shah");
  await expect(main(page)).not.toContainText("accessibility");

  // A filter typed into the address by hand is refused.
  await page.goto("/staff/applications?category=sc");
  await expect(main(page)).toContainText("You cannot filter by category.");
  await expect(main(page)).not.toContainText("Asha Rao");
});

test("a scrutiny officer lands on scrutiny after signing in, sees their queue on the list and opens the scrutiny page, never a lead", async ({ page }, info) => {
  await signInAsStaff(page, "scrutiny@college.test");
  await expect(page).toHaveURL(/\/staff\/mfa$/);
  await page.getByLabel("6 digit code").fill(TOTP_CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/staff\/scrutiny$/);
  await page.goto("/staff/applications");
  await expect(main(page)).toContainText("Neha Iyer");
  await expect(main(page)).not.toContainText("Asha Rao");
  // Neha's application waits for scrutiny, so her row opens that page; an officer reads no lead.
  await expect(main(page).getByRole("link", { name: /Neha Iyer/ })).toHaveAttribute("href", "/staff/scrutiny/abababab-abab-4bab-8bab-000000000003");
  await expect(main(page).locator('a[href^="/staff/leads"]')).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Staff home" })).toHaveCount(0);
  await openFilters(page);
  await expect(page.getByLabel("Category")).toBeVisible();
  await expectAccessible(page);
  await lookWhenShooting(page, info, "applications-scrutiny");
});
