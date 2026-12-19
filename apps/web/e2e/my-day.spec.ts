import { expect, test, type Page } from "@playwright/test";
import { backendState, expectAccessible, resetBackend, seedMyDay, signInAndEnrol } from "./support/helpers";

test.beforeEach(async () => {
  await resetBackend();
  await seedMyDay();
});

// The groups and rows of the page, top to bottom: a group heading, then the names under it.
async function queue(page: Page): Promise<string[]> {
  return page.evaluate(() => [...document.querySelectorAll("main section[aria-label]")].flatMap((s) => [`# ${s.getAttribute("aria-label")}`, ...[...s.querySelectorAll("h3 button > span:first-child")].map((n) => n.textContent ?? "")]));
}

// R1-M9 acceptance: overdue first, then due today, then no contact in 3 days, each ordered by follow-up due time and then enquiry age.
test("My Day lists overdue, then due today, then no contact in 3 days, each by due time then enquiry age", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.getByRole("link", { name: "My Day" }).first().click();
  await expect(page).toHaveURL(/\/staff\/my-day$/);
  await expect(page.getByText("Start with Vikram Shah.")).toBeVisible();

  expect(await queue(page)).toEqual([
    "# Overdue", "Vikram Shah", "Asha Rao", // 30 hours late, then 3 hours late
    "# Due today", "Imran Khan",
    "# No contact in 3 days", "Neha Iyer", "Divya Menon", // no follow-up: the older enquiry first
  ]);
  // Karan Patel's enquiry is 60 hours old and he has no follow-up: not in anyone's queue yet.
  await expect(page.getByText("Karan Patel")).toHaveCount(0);
  // The top row is open, with the one suggestion for it, and the actions.
  await expect(page.getByText("The follow-up is overdue. Call, or log what happened.").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Call now" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Log outcome" })).toBeVisible();
  // The figures over the page, in the serif figures allowed there.
  await expect(page.getByRole("heading", { name: "In brief" })).toBeVisible();
  await expect(page.getByText("Overdue follow-ups")).toBeVisible();
  await expectAccessible(page);
});

test("a dismissal stores the reason, moves on to the next rule, and the lead leaves the page once nothing applies", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/my-day");
  await page.getByRole("button", { name: /Divya Menon/ }).click();
  await expect(page.getByRole("button", { name: /Divya Menon.*Verified \d+ hours ago and not contacted yet\. Call now\./ })).toBeVisible();

  await page.locator("summary", { hasText: "Not now" }).locator("visible=true").click();
  await expect(page.getByText("Why set this aside?").locator("visible=true")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Not relevant" }).click();
  await expect(page.getByRole("status").filter({ hasText: "The suggestion was set aside." })).toBeVisible();

  let state = await backendState();
  expect(state.myday.dismissals).toEqual([expect.objectContaining({ staff_id: "00000000-0000-4000-8000-0000000000a3", rule: "call_new", reason: "not_relevant", version: 0 })]);
  expect(state.audit).toContainEqual(expect.objectContaining({ action: "insert", table: "nba_dismissals" }));
  // The next rule in the order still fits her: she stays, with that line.
  await expect(page.getByRole("button", { name: /Divya Menon.*No contact for \d+ days\. Follow up\./ })).toBeVisible();
  await page.getByRole("button", { name: /Divya Menon/ }).click();

  await page.locator("summary", { hasText: "Not now" }).locator("visible=true").click();
  await page.getByRole("button", { name: "Already done" }).click();
  state = await backendState();
  expect(state.myday.dismissals.map((d) => `${d.rule}:${d.reason}`)).toEqual(["call_new:not_relevant", "quiet:already_done"]);
  await expect(page.getByText("Divya Menon")).toHaveCount(0);
  expect(await queue(page)).toEqual(["# Overdue", "Vikram Shah", "Asha Rao", "# Due today", "Imran Khan", "# No contact in 3 days", "Neha Iyer"]);
});

test("snoozing a follow-up moves it a day on", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/my-day");
  await page.getByRole("button", { name: /Imran Khan/ }).click();
  const before = Date.now();
  await page.getByRole("button", { name: "Snooze a day" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Snoozed until tomorrow." })).toBeVisible();
  const task = (await backendState()).tasks.find((t) => String(t.lead_id).endsWith("0005"));
  expect(Date.parse(String(task?.due_at)) - before).toBeGreaterThan(23.9 * 3600_000);
  // With the follow-up a day away he is no longer due today; his enquiry is days old with no contact, so he moves to the last group.
  await expect(page.getByRole("button", { name: /Imran Khan/ })).toBeVisible();
  expect(await queue(page)).toEqual(["# Overdue", "Vikram Shah", "Asha Rao", "# No contact in 3 days", "Imran Khan", "Neha Iyer", "Divya Menon"]);
});

test("a team leader sees the team strip, and an administrator has no My Day", async ({ page }) => {
  await signInAndEnrol(page, "tl@college.test");
  await page.goto("/staff/my-day");
  await expect(page.getByRole("heading", { name: "Your team" })).toBeVisible();
  await expect(page.getByText("Ravi Counsellor")).toBeVisible();
  await expect(page.getByText("2 overdue")).toBeVisible();
  await expectAccessible(page);
});

test("an administrator has no My Day in the menu", async ({ page }) => {
  await signInAndEnrol(page, "admin@college.test");
  await expect(page.getByRole("link", { name: "My Day" })).toHaveCount(0);
});
