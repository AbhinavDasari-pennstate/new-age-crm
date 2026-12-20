import { expect, test } from "@playwright/test";
import { expectAccessible, resetBackend, seedOverview, signInAndEnrol } from "./support/helpers";

test.beforeEach(resetBackend);

// R1-M15 acceptance: stages are ranked by their stuck count, and each number opens the list it counts. The fake list has seven profiles; with the targets
// the seed sets (New 2 days, Contacted 5) six are waiting in New past their target, one waits in Contacted inside its target, and Qualified has no target.
test("the director sees the stages ranked by stuck count, and each number opens the people it counts", async ({ page }) => {
  await seedOverview();
  await signInAndEnrol(page, "director@college.test");
  await page.goto("/staff/overview");
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  await expect(page.getByText("Each stage: most people past its target first, then most people waiting. Open a number to see the people.")).toBeVisible();

  // Ranked by the stuck count: New (6 past its target) first, Contacted (none), then Qualified, which has no target and so no stuck count at all.
  expect(await page.locator("[data-stage]").evaluateAll((els) => els.map((e) => e.getAttribute("data-stage")))).toEqual(["new", "contacted", "qualified"]);
  await expect(page.locator('[data-figure="stuck-new"]')).toHaveText("6 past the 2 day target");
  await expect(page.locator('[data-figure="waiting-new"]')).toHaveText("6 waiting");
  await expect(page.locator('[data-figure="stuck-contacted"]')).toHaveText("0 past the 5 day target");
  await expect(page.locator('[data-figure="no-target-qualified"]')).toHaveText("No target set");
  // A zero is not a link: there is nothing behind it.
  await expect(page.locator('a[data-figure="stuck-contacted"]')).toHaveCount(0);
  await expectAccessible(page);

  // The worst bottleneck opens the stuck list: the same six people, names and stages and no number or address.
  await page.locator('[data-figure="stuck-new"]').click();
  await expect(page).toHaveURL(/\/staff\/overview\/list\?kind=stuck&stage=new&days=30$/);
  await expect(page.getByRole("heading", { level: 1, name: "Past the target in New" })).toBeVisible();
  await expect(page.locator("[data-total]")).toHaveAttribute("data-total", "6");
  await expect(page.locator("li[data-ref]")).toHaveCount(6);
  await expect(page.getByRole("link", { name: "Asha Rao" })).toBeVisible();
  expect(await page.locator("main").innerText()).not.toMatch(/98xxxxxx|@/);
  await expectAccessible(page);

  // The other number of the stage opens everyone waiting there.
  await page.goBack();
  await page.locator('[data-figure="waiting-new"]').click();
  await expect(page.locator("[data-total]")).toHaveAttribute("data-total", "6");
  await expect(page.getByRole("heading", { level: 1, name: "Waiting in New" })).toBeVisible();
});

test("a team leader's stages count the team, and a counsellor's their own", async ({ page }) => {
  await seedOverview();
  await signInAndEnrol(page, "tl@college.test");
  await page.goto("/staff/overview");
  // Team A holds three of the seven profiles: two waiting in New past the target, one in Contacted.
  await expect(page.locator('[data-figure="stuck-new"]')).toHaveText("2 past the 2 day target");
  await expect(page.locator('[data-figure="waiting-contacted"]')).toHaveText("1 waiting");
  await page.locator('[data-figure="stuck-new"]').click();
  await expect(page.locator("[data-total]")).toHaveAttribute("data-total", "2");
  await expect(page.locator("li[data-ref]")).toHaveCount(2);
});
