import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { clearStages, expectAccessible, resetBackend, seedOverview, signInAndEnrol } from "./support/helpers";

test.beforeEach(resetBackend);

// When SHOTS_DIR is set the run also saves a picture of each screen and state, for the person who checks the look. The checks run either way.
async function shot(page: Page, project: string, name: string): Promise<void> {
  const dir = process.env.SHOTS_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}-${project}.png`), fullPage: true });
}
const isoDay = (offset: number): string => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

// The funnel: each figure equals the rows of the list it opens, and "qualified" is the college's own stage.
test("the director reads the funnel, and each figure opens a list of exactly that many people", async ({ page }) => {
  await seedOverview();
  await signInAndEnrol(page, "director@college.test");
  await page.goto("/staff/overview");
  const figures: Record<string, string> = { leads: "7", verified: "7", contacted: "2", qualified: "0" };
  for (const [key, n] of Object.entries(figures)) await expect(page.locator(`[data-figure="${key}"]`)).toHaveText(n);
  await expect(page.locator('[data-figure="untouched"]')).toHaveText("5");
  await expect(page.locator('[data-figure="unassigned"]')).toHaveText("4");
  for (const key of ["leads", "contacted", "untouched", "unassigned"]) {
    const n = (await page.locator(`[data-figure="${key}"]`).innerText()).trim();
    await page.locator(`[data-figure="${key}"]`).click();
    await expect(page.locator("[data-total]")).toHaveAttribute("data-total", n);
    await expect(page.locator("li[data-ref]")).toHaveCount(Number(n));
    await page.goBack();
  }
});

// The leadership viewer and the DPO read figures and no row. The DPO signs in here because it holds the same grants.
test("a role that sees figures but no rows gets numbers that do not open, and a list that says why", async ({ page }) => {
  await seedOverview();
  await signInAndEnrol(page, "dpo@college.test");
  await page.goto("/staff/overview");
  await expect(page.locator('[data-figure="leads"]')).toHaveText("7");
  await expect(page.locator('a[data-figure="leads"]')).toHaveCount(0);
  await expect(page.locator('a[data-figure="stuck-new"]')).toHaveCount(0);
  await page.goto("/staff/overview/list?kind=leads&days=30");
  await expect(page.getByText("Your role sees the figures but not the people behind them.")).toBeVisible();
  await expect(page.locator("li[data-ref]")).toHaveCount(0);
});

// "Qualified" is whatever the college marks in Stages and Rules; with no stage the page says so, and the administrator sets a target there.
test("with no stages the Overview says so, and a target set in Stages and Rules shows on it", async ({ page }) => {
  await seedOverview();
  await signInAndEnrol(page);
  await clearStages();
  await page.goto("/staff/overview");
  await expect(page.locator('[data-figure="no-stages"]')).toHaveText("No stages are set up yet.");
  await expect(page.locator('[data-figure="qualified"]')).toHaveText("No stage is marked Qualified yet, so this cannot be counted.");
  await expect(page.getByRole("link", { name: "Mark one in Stages and Rules" })).toBeVisible();
  await expectAccessible(page);

  // Seed the default stages, give New a target of one day, and the bottleneck shows it.
  await page.goto("/staff/setup/stages");
  await page.getByRole("button", { name: "Add the four default stages" }).click();
  await page.locator("details").filter({ hasText: "New" }).first().locator("summary").click();
  await page.getByLabel("Target days in this stage (optional)").first().fill("1");
  await page.getByRole("button", { name: "Save stage" }).first().click();
  await expect(page.getByRole("status")).toHaveText("Saved.");
  await page.goto("/staff/overview");
  await expect(page.locator('[data-figure="stuck-new"]')).toHaveText("6 past the 1 day target");
  await expect(page.locator('[data-figure="no-target-contacted"]')).toHaveText("No target set");
  await expect(page.locator('[data-figure="qualified"]')).toHaveText("0");
  // A target that is not a whole number of days is refused before anything is written.
  await page.goto("/staff/setup/stages");
  await page.locator("details").filter({ hasText: "New" }).first().locator("summary").click();
  const box = page.getByLabel("Target days in this stage (optional)").first();
  await box.fill("400");
  // The browser would stop 400 at the box's own max; take that away so the check that matters, the server's, is the one that answers.
  await box.evaluate((el) => el.removeAttribute("max"));
  await page.getByRole("button", { name: "Save stage" }).first().click();
  await expect(page.getByRole("status")).toHaveText("Target days must be a whole number from 1 to 365.");
});

// The pilot report: with no baseline it says so and counts nothing as met; the administrator records one, and it can be removed again.
test("the pilot report says 'no baseline yet' until the administrator records one", async ({ page }) => {
  await seedOverview();
  await signInAndEnrol(page);
  await page.goto("/staff/overview/pilot");
  await expect(page.getByRole("heading", { level: 1, name: "Pilot targets" })).toBeVisible();
  await expect(page.locator('[data-status="first-response"]')).toHaveText("No baseline yet");
  await expect(page.locator('[data-figure="no-baseline"]')).toContainText("No baseline yet.");
  await expect(page.locator('[data-figure="median-minutes"]')).toHaveText("15 min");
  await expectAccessible(page);

  // A window of under two weeks is refused, and nothing is recorded.
  await page.getByLabel("Median minutes to first response").fill("60");
  await page.getByLabel("Measured from").fill(isoDay(-10));
  await page.getByLabel("Measured to").fill(isoDay(-2));
  await page.getByRole("button", { name: "Save the baseline" }).click();
  await expect(page.getByRole("status")).toHaveText("The period must be at least two weeks.");
  await expect(page.locator('[data-status="first-response"]')).toHaveText("No baseline yet");

  // Two weeks: recorded, the target is half of it, and the median of 15 minutes meets 30.
  await page.getByLabel("Median minutes to first response").fill("60");
  await page.getByLabel("Measured from").fill(isoDay(-20));
  await page.getByLabel("Measured to").fill(isoDay(-4));
  await page.getByLabel("Note: where the figure came from").fill("front desk register");
  await page.getByRole("button", { name: "Save the baseline" }).click();
  await expect(page.getByRole("status")).toHaveText("Baseline recorded.");
  await expect(page.locator('[data-status="first-response"]')).toHaveText("Met");
  await expect(page.locator('[data-figure="baseline"]')).toContainText("Baseline: 60 minutes");
  await expect(page.getByText("Target: 30 minutes or less. Now a cut of 75%.")).toBeVisible();
  await expect(page.getByText("Note: front desk register")).toBeVisible();

  await page.getByText("Record the baseline").click();
  await page.getByRole("button", { name: "Remove the baseline" }).click();
  await expect(page.getByRole("status")).toHaveText("Baseline removed.");
  await expect(page.locator('[data-status="first-response"]')).toHaveText("No baseline yet");
});

test("a director reads the pilot report but cannot record the baseline, and sees the access review", async ({ page }) => {
  await seedOverview();
  await signInAndEnrol(page, "director@college.test");
  await page.goto("/staff/overview/pilot");
  await expect(page.locator('[data-status="first-response"]')).toHaveText("No baseline yet");
  await expect(page.getByText("The administrator records it in this page.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save the baseline" })).toHaveCount(0);
  await expect(page.locator('[data-figure="denied-total"]')).toHaveText("Refused requests: 7");
  await expect(page.locator('[data-figure="privileged-total"]')).toHaveText("Privileged reads: 2, of which break-glass: 1");
  await expect(page.getByText("Tc 4")).toBeVisible();
});

// Each screen and state, light and dark, English and Hindi, at the project's width (390 and 1440): no axe violation, nothing wider than the screen, nothing
// under 44 px, nothing clipped. With SHOTS_DIR set, a picture of each.
for (const scheme of ["light", "dark"] as const) {
  for (const lang of ["en", "hi"] as const) {
    test(`the Overview screens hold up: ${scheme}, ${lang === "en" ? "English" : "Hindi"}`, async ({ page }, info) => {
      const variant = `${scheme}-${lang}`;
      await page.emulateMedia({ colorScheme: scheme });
      await seedOverview();
      await signInAndEnrol(page);
      await page.goto(`/staff/overview?lang=${lang}`);
      await expectAccessible(page);
      await shot(page, info.project.name, `overview-${variant}`);
      await page.locator('[data-figure="stuck-new"]').click();
      await expectAccessible(page);
      await shot(page, info.project.name, `stuck-list-${variant}`);
      await page.goto(`/staff/overview/pilot?lang=${lang}`);
      await expectAccessible(page);
      await shot(page, info.project.name, `pilot-no-baseline-${variant}`);
      await page.locator('input[name="minutes"]').fill("60");
      await page.locator('input[name="from"]').fill(isoDay(-20));
      await page.locator('input[name="to"]').fill(isoDay(-4));
      await page.locator('form[action="/staff/overview/pilot/action"] button[type="submit"]').first().click();
      await expectAccessible(page);
      await shot(page, info.project.name, `pilot-with-baseline-${variant}`);
      await clearStages();
      await page.goto(`/staff/overview?lang=${lang}`);
      await expectAccessible(page);
      await shot(page, info.project.name, `overview-no-stages-${variant}`);
    });
  }
}
