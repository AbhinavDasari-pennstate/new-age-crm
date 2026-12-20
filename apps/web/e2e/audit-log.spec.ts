import { expect, test } from "@playwright/test";
import { resetBackend, signInAndEnrol } from "./support/helpers";
import { expectFits, lookEverywhere, shot } from "./support/look";

test.beforeEach(resetBackend);

// R1-M13 acceptance (d): the Audit Log page filters by an agent acting on behalf of a person, shows reveals by person, exports, break-glass sessions and refused access,
// and says who is allowed to see it. The log behind it is the fake of e2e/support (it mirrors what supabase/tests/database/audit_page.test.sql proves).
const rows = (page: import("@playwright/test").Page) => page.getByTestId("audit-row");

test("the DPO reads the figures of the day and filters the log by who, what and which kind", async ({ page }, info) => {
  await signInAndEnrol(page, "dpo@college.test");
  await page.goto("/staff/audit");
  await expect(page.getByRole("heading", { level: 1, name: "Audit Log" })).toBeVisible();

  // The figures: three reveals today, two of them by Ravi; one export; one refusal; one break-glass session.
  const figure = (label: string) => page.locator("dl > div", { hasText: label });
  await expect(figure("Reveals today").locator("dd")).toHaveText("3");
  await expect(figure("Reveals today")).toContainText("Ravi Counsellor: 2");
  await expect(figure("Exports this week").locator("dd")).toHaveText("1");
  await expect(figure("Refused today").locator("dd")).toHaveText("1");
  await expect(figure("Break-glass sessions this week").locator("dd")).toHaveText("1");
  await expectFits(page);
  await shot(page, info, "audit-all");

  // An agent, on behalf of a person.
  await page.goto("/staff/audit?who=agent");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("Intake assistant, on behalf of Asha Admin");
  await shot(page, info, "audit-agent");

  // Reveals, by person.
  await page.goto("/staff/audit?action=reveal");
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).filter({ hasText: "Ravi Counsellor" })).toHaveCount(2);
  await shot(page, info, "audit-reveals");

  // Exports, whatever kind.
  await page.goto("/staff/audit?kind=any_export");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("Dr Anita Verma");
  await shot(page, info, "audit-exports");

  // Break-glass sessions, with the reason that was given.
  await page.goto("/staff/audit?kind=break_glass");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("Reason: Production database unreachable, restoring from backup.");
  await shot(page, info, "audit-break-glass");

  // Refused access.
  await page.goto("/staff/audit?action=access_denied");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("Ravi Counsellor");
  await shot(page, info, "audit-refused");

  // A filter that matches nothing says so; a link that carries a value the page does not know filters nothing.
  await page.goto("/staff/audit?table=no_such_table");
  await expect(page.getByText("Nothing matches.")).toBeVisible();
  await page.goto("/staff/audit?who=robot&action=drop_table");
  await expect(rows(page)).toHaveCount(8);
});

test("the form sets the filters, and clear puts them back", async ({ page }) => {
  await signInAndEnrol(page, "dpo@college.test");
  await page.goto("/staff/audit");
  await page.getByLabel("What happened").selectOption("reveal");
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page).toHaveURL(/action=reveal/);
  await expect(rows(page)).toHaveCount(3);
  await page.getByRole("link", { name: "Clear" }).click();
  await expect(page).toHaveURL(/\/staff\/audit$/);
  await expect(rows(page)).toHaveCount(8);
  await page.getByLabel("From").fill("2020-01-01");
  await page.getByLabel("To").fill("2020-01-02");
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page.getByText("Nothing matches.")).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
});

test("a counsellor cannot open it, and the refusal is in the log the DPO reads", async ({ page, context }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/audit");
  await expect(page.getByText("Your role does not allow this.")).toBeVisible();
  await expect(page.getByText("Reveals today")).toHaveCount(0);
  await context.clearCookies();
  await signInAndEnrol(page, "dpo@college.test");
  await page.goto("/staff/audit?action=access_denied");
  await expect(rows(page)).toHaveCount(2);
});

test("it reads in light and dark, English and Hindi, and the DPO's phone bar holds it", async ({ page }, info) => {
  await signInAndEnrol(page, "dpo@college.test");
  await page.goto("/staff/audit");
  await lookEverywhere(page, info, "audit");
  if (info.project.name === "mobile-390") {
    const bar = page.getByRole("navigation", { name: "Sections" });
    await expect(bar.getByRole("link", { name: "Audit" })).toBeVisible();
    await expect(bar.getByRole("link", { name: "Breach" })).toBeVisible();
  }
});
