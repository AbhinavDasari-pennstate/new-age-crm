import { expect, test } from "@playwright/test";
import { APP } from "./support/env";
import { lookWhenShooting } from "./support/look";
import { backendState, expectAccessible, resetBackend, seedMyDay, signInAndEnrol } from "./support/helpers";

test.beforeEach(async () => {
  await resetBackend();
  await seedMyDay();
});

// R1-M9: the order and the settings of the Next best action rules are the college's to set, versioned, with a note.
test("the administrator publishes a new order and the counsellor's page follows it", async ({ page, browser }) => {
  await signInAndEnrol(page, "admin@college.test");
  await page.goto("/staff/setup");
  await page.getByRole("link", { name: "Next best action" }).first().click();
  await expect(page).toHaveURL(/\/staff\/setup\/next-best-action$/);
  await expect(page.getByText("Built-in rules (nothing published yet)")).toBeVisible();
  await expectAccessible(page);
  await expect(page.getByLabel("Remind about an unfinished application after (days, 1 to 30)")).toHaveValue("3");
  await lookWhenShooting(page, test.info(), "nba-setup");

  // Put "no contact" first and switch "call a new lead" off.
  await page.getByLabel("Order").nth(5).selectOption("1");
  for (const [at, place] of [[0, "2"], [1, "3"], [2, "4"], [3, "5"], [4, "6"]] as const) await page.getByLabel("Order").nth(at).selectOption(place);
  await page.getByRole("checkbox", { name: "On" }).nth(4).uncheck();
  await page.getByLabel("Note for this version (optional)").fill("Chase quiet leads first");
  await page.getByRole("button", { name: "Publish as a new version" }).click();
  await expect(page.getByRole("status")).toContainText("The new version is in force.");
  const state = await backendState();
  expect(state.myday.nba).toEqual([expect.objectContaining({ version: 1, note: "Chase quiet leads first", rules: [{ code: "quiet", enabled: true }, { code: "follow_up_overdue", enabled: true }, { code: "follow_up_today", enabled: true }, { code: "chase_fee", enabled: true }, { code: "remind_draft", enabled: true }, { code: "call_new", enabled: false }] })]);
  await expect(page.getByText("Version 1").first()).toBeVisible();
  await expect(page.getByText("Chase quiet leads first")).toBeVisible();
  await expectAccessible(page);

  // The counsellor's suggestion for a long-quiet lead is now the "no contact" line, not "call now".
  const ctx = await browser.newContext({ baseURL: APP });
  const other = await ctx.newPage();
  await signInAndEnrol(other, "ravi@college.test");
  await other.goto("/staff/my-day");
  await other.getByRole("button", { name: /Divya Menon/ }).click();
  await expect(other.getByText(/No contact for \d+ days\. Follow up\./).first()).toBeVisible();
  await expect(other.getByText(/not contacted yet/)).toHaveCount(0);
  await ctx.close();
});

test("a counsellor may not publish rules", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await expect(page.getByRole("link", { name: "Next best action" })).toHaveCount(0);
  const res = await page.request.post("/staff/setup/next-best-action/action", { form: { place_follow_up_overdue: "1", place_follow_up_today: "2", place_chase_fee: "3", place_remind_draft: "4", place_call_new: "5", place_quiet: "6", on_quiet: "1", call_after_hours: "2", quiet_days: "3", dismiss_days: "3", remind_days: "3" }, maxRedirects: 0, headers: { origin: APP } });
  expect(res.headers().location).toContain("error=not_permitted");
  expect((await backendState()).myday.nba).toEqual([]);
});
