import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { clearStages, expectAccessible, resetBackend, seedOverview, seedOverviewEmpty, signInAndEnrol } from "./support/helpers";
import { lookWhenShooting } from "./support/look";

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

// R2-M3: recovered drafts, with the numbers behind the share; a dash when nothing was left unfinished.
test("the director reads how many unfinished applications were sent later", async ({ page }, info) => {
  await seedOverview();
  await signInAndEnrol(page, "director@college.test");
  await page.goto("/staff/overview");
  await expect(page.locator('[data-figure="drafts"]')).toHaveText("38%");
  await expect(page.getByText("3 of 8", { exact: true })).toBeVisible();
  await expectAccessible(page);
  await lookWhenShooting(page, info, "overview-recovered-drafts");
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
  // The Kind box says what Qualified means for the Overview.
  await expect(page.getByText("A stage of kind Qualified is what the Overview counts as Qualified.").first()).toBeVisible();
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

// The pilot report: with no baseline it says so and counts nothing as met; the administrator records one, and it can be removed again. The seven profiles of
// the fake list: two called after 10 and 20 minutes, five still waiting, counted at their wait so far (60 to 180 hours), so the middle one of the seven is the
// enquiry made 90 hours ago: a median of about 5,400 minutes. An enquiry nobody has called is not left out of it.
test("the pilot report says 'no baseline yet' until the administrator records one, and a waiting enquiry counts at its wait so far", async ({ page }) => {
  await seedOverview();
  await signInAndEnrol(page);
  await page.goto("/staff/overview/pilot");
  await expect(page.getByRole("heading", { level: 1, name: "Pilot targets" })).toBeVisible();
  await expect(page.locator('[data-status="first-response"]')).toHaveText("No baseline yet");
  await expect(page.locator('[data-figure="no-baseline"]')).toHaveText(
    "No baseline yet. The college times its current process for two weeks, outside this product, and the figure is recorded here. Until then the target, half the baseline, has no number, and nothing is counted as met.",
  );
  await expect(page.locator('[data-figure="median-minutes"]')).toHaveText(/^540\d(\.\d)? min$/);
  await expect(page.getByText(/^Half of the enquiries waited 540\d(\.\d)? minutes or less for a first call or message\. 2 answered, 5 still waiting, counted at their wait so far\.$/)).toBeVisible();
  // With no baseline there is no target, so no "-50%" in the margin either.
  await expect(page.getByText("-50%")).toHaveCount(0);
  // A disclosure keeps its marker: it is a list item, not a flex box.
  await expect(page.locator("summary", { hasText: "Record the baseline" })).toHaveCSS("display", "list-item");
  await expect(page.locator("summary", { hasText: "Show each working day" })).toHaveCSS("display", "list-item");
  await expectAccessible(page);

  // A window of under two weeks is refused, and nothing is recorded.
  await page.getByLabel("Median minutes to first response").fill("60");
  await page.getByLabel("Measured from").fill(isoDay(-10));
  await page.getByLabel("Measured to").fill(isoDay(-2));
  await page.getByRole("button", { name: "Save the baseline" }).click();
  await expect(page.getByRole("status")).toHaveText("The period must be at least two weeks.");
  await expect(page.locator('[data-status="first-response"]')).toHaveText("No baseline yet");

  // Two weeks: recorded, the target is half of it, 30 minutes. The five enquiries still waiting make the median days long, so the target is NOT met: it is
  // never met by leaving the unanswered out.
  await page.getByLabel("Median minutes to first response").fill("60");
  await page.getByLabel("Measured from").fill(isoDay(-20));
  await page.getByLabel("Measured to").fill(isoDay(-4));
  await page.getByLabel("Note: where the figure came from").fill("front desk register");
  await page.getByRole("button", { name: "Save the baseline" }).click();
  await expect(page.getByRole("status")).toHaveText("Baseline recorded.");
  await expect(page.locator('[data-status="first-response"]')).toHaveText("Not met");
  await expect(page.locator('[data-figure="baseline"]')).toContainText("Baseline: 60 minutes");
  await expect(page.getByText("Target: 30 minutes or less.")).toHaveText(
    "Target: 30 minutes or less. Now slower than the baseline, so there is no cut yet.",
  );
  await expect(page.getByText("Note: front desk register")).toBeVisible();
  await expect(page.getByText("-50%")).toHaveCount(1);

  // With a baseline the form's disclosure says what it is for, and a baseline of 20,000 minutes makes the target 10,000, which about 5,400 meets.
  await expect(page.locator("summary", { hasText: "Change or remove the baseline" })).toHaveCSS("display", "list-item");
  await expect(page.locator("summary", { hasText: "Record the baseline" })).toHaveCount(0);
  await page.getByText("Change or remove the baseline").click();
  await page.getByLabel("Median minutes to first response").fill("20000");
  await page.getByRole("button", { name: "Save the baseline" }).click();
  await expect(page.getByRole("status")).toHaveText("Baseline recorded.");
  await expect(page.locator('[data-status="first-response"]')).toHaveText("Met");
  await expect(page.getByText("Target: 10000 minutes or less. Now a cut of 73%.")).toBeVisible();

  await page.getByText("Change or remove the baseline").click();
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
  // Names and counts in words, no audit codes on the screen.
  await expect(page.getByText("Refused three times or more: Tc (4 times)")).toBeVisible();
  await expect(page.getByText("By kind")).toHaveCount(0);
  await expect(page.getByText("By reason")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("not_permitted");
  await expect(page.locator("main")).not.toContainText("mfa_required");
});

// A period with no enquiry in it: the Overview says so in one line, and the pilot report says nothing was made.
test("a period with no enquiries says so, on the Overview and on the pilot report", async ({ page }) => {
  await seedOverviewEmpty();
  await signInAndEnrol(page, "director@college.test");
  await page.goto("/staff/overview");
  await expect(page.locator('[data-figure="leads"]')).toHaveText("0");
  await expect(page.getByText("No enquiries in this period.")).toBeVisible();
  await expect(page.getByText(/% of enquiries/)).toHaveCount(0);
  await expect(page.locator('[data-figure="drafts"]')).toHaveText("-");
  await expect(page.getByText("no drafts left behind")).toBeVisible();
  await lookWhenShooting(page, test.info(), "overview-no-drafts");
  await expectAccessible(page);
  await page.goto("/staff/overview/pilot");
  await expect(page.locator('[data-status="first-response"]')).toHaveText("No baseline yet");
  await expect(page.locator('[data-figure="median-minutes"]')).toHaveCount(0);
  await expect(page.getByText("No enquiries were made in this period.")).toBeVisible();
  await expectAccessible(page);
});

// rbac.yaml gives the director the Overview on a phone. (The leadership viewer, whose whole page it is, already had it.)
test("on a phone the director's bottom bar holds the Overview", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile-390", "the bottom bar is a phone control");
  await signInAndEnrol(page, "director@college.test");
  await page.goto("/staff/leads");
  await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Overview" })).toBeVisible();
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
      await expect(page.getByRole("heading", { level: 2, name: lang === "hi" ? "ध्यान दें" : "Needs a look" })).toBeVisible();
      await expect(page.getByText(lang === "hi" ? "बराबर" : "same", { exact: true }).first()).toBeVisible();
      await shot(page, info.project.name, `overview-${variant}`);
      await page.locator('[data-figure="stuck-new"]').click();
      await expect(page.getByRole("heading", { level: 1, name: lang === "hi" ? "'नई' में लक्ष्य से ज़्यादा समय से" : "Past the target in New" })).toBeVisible();
      await expectAccessible(page);
      await shot(page, info.project.name, `stuck-list-${variant}`);
      await page.goto(`/staff/overview/list?kind=waiting&stage=new&days=30&lang=${lang}`);
      await expect(page.getByRole("heading", { level: 1, name: lang === "hi" ? "'नई' में इंतज़ार में" : "Waiting in New" })).toBeVisible();
      await page.goto(`/staff/overview/pilot?lang=${lang}`);
      await expectAccessible(page);
      await shot(page, info.project.name, `pilot-no-baseline-${variant}`);
      await page.locator("summary").first().click();
      await shot(page, info.project.name, `pilot-days-open-${variant}`);
      await page.locator('input[name="minutes"]').fill("60");
      await page.locator('input[name="from"]').fill(isoDay(-20));
      await page.locator('input[name="to"]').fill(isoDay(-4));
      await page.locator('form[action="/staff/overview/pilot/action"] button[type="submit"]').first().click();
      await expectAccessible(page);
      await shot(page, info.project.name, `pilot-with-baseline-${variant}`);
      await page.locator("summary").last().click();
      await shot(page, info.project.name, `pilot-baseline-open-${variant}`);
      await page.goto(`/staff/setup/stages?lang=${lang}`);
      await page.locator("summary", { hasText: lang === "hi" ? "चरण जोड़ें" : "Add a stage" }).click();
      await expect(page.getByText(lang === "hi" ? "'योग्य' प्रकार का चरण ही ओवरव्यू में योग्य गिना जाता है।" : "A stage of kind Qualified is what the Overview counts as Qualified.").last()).toBeVisible();
      await shot(page, info.project.name, `stages-kind-hint-${variant}`);
      await clearStages();
      await page.goto(`/staff/overview?lang=${lang}`);
      await expectAccessible(page);
      await shot(page, info.project.name, `overview-no-stages-${variant}`);
    });
  }
}

// The director's states: no stage marked Qualified (the administrator is named, there is no link to a page the director cannot open), and a period in which
// nobody enquired. Same grid as above.
for (const scheme of ["light", "dark"] as const) {
  for (const lang of ["en", "hi"] as const) {
    test(`the director's Overview states hold up: ${scheme}, ${lang === "en" ? "English" : "Hindi"}`, async ({ page }, info) => {
      const variant = `${scheme}-${lang}`;
      await page.emulateMedia({ colorScheme: scheme });
      await seedOverview();
      await clearStages();
      await signInAndEnrol(page, "director@college.test");
      await page.goto(`/staff/overview?lang=${lang}`);
      await expect(page.getByText(lang === "hi" ? "प्रशासक इसे चरण और नियम में चिह्नित करता है।" : "The administrator marks it in Stages and Rules.")).toBeVisible();
      await expect(page.locator('a[href="/staff/setup/stages"]')).toHaveCount(0);
      await expectAccessible(page);
      await shot(page, info.project.name, `overview-director-no-qualified-${variant}`);
      await seedOverviewEmpty();
      await page.goto(`/staff/overview?lang=${lang}`);
      await expect(page.getByText(lang === "hi" ? "इस अवधि में कोई पूछताछ नहीं।" : "No enquiries in this period.")).toBeVisible();
      await expectAccessible(page);
      await shot(page, info.project.name, `overview-empty-period-${variant}`);
      await page.goto(`/staff/overview/pilot?lang=${lang}`);
      await expect(page.getByText(lang === "hi" ? "इस अवधि में कोई पूछताछ नहीं आई।" : "No enquiries were made in this period.")).toBeVisible();
      await expectAccessible(page);
      await shot(page, info.project.name, `pilot-empty-period-${variant}`);
    });
  }
}
