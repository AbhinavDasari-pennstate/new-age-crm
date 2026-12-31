import { expect, test, type Page } from "@playwright/test";
import { FAKE } from "./support/env";
import { backendState, expectAccessible, resetBackend, seedMyDay, signInAndEnrol } from "./support/helpers";
import { lookWhenShooting } from "./support/look";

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
  // Both go to the lead page, to the part that does the thing.
  await expect(page.getByRole("link", { name: "Call now" })).toHaveAttribute("href", /\/staff\/leads\/[0-9a-f-]+#contact$/);
  await expect(page.getByRole("link", { name: "Log outcome" })).toHaveAttribute("href", /\/staff\/leads\/[0-9a-f-]+#outcome$/);
  // The figures over the page, in the serif figures allowed there.
  await expect(page.getByRole("heading", { name: "In brief" })).toBeVisible();
  await expect(page.getByText("Overdue follow-ups")).toBeVisible();
  await expectAccessible(page);
});

test("a dismissal stores the reason, moves on to the next rule, and the lead leaves the page once nothing applies", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/my-day");
  await page.getByRole("button", { name: /Divya Menon/ }).click();
  await expect(page.getByRole("button", { name: /Divya Menon.*Verified \d+ (hours|days) ago and not contacted yet\. Call now\./ })).toBeVisible();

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

// R2-M3: an application left unfinished and an admission fee due are a group of their own, and the reminder job's follow-up says what it is.
test("drafts and fees are their own group, and the job's follow-up says what it is", async ({ page }, info) => {
  await fetch(`${FAKE}/__test/myday-drafts`);
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/my-day");
  expect(await queue(page)).toEqual(["# Overdue", "Vikram Shah", "Asha Rao", "# Due today", "Imran Khan", "# Drafts and fees", "Divya Menon", "Karan Patel", "# No contact in 3 days", "Neha Iyer"]);
  await expect(page.getByRole("button", { name: /Imran Khan.*Application draft left unfinished\. Follow-up due today/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Karan Patel.*Application not finished, not touched for 5 days\./ })).toBeVisible();
  await page.getByRole("button", { name: /Divya Menon/ }).click();
  await expect(page.getByText(/Admission fee not paid, due /).first()).toBeVisible();
  await expectAccessible(page);
  await lookWhenShooting(page, info, "my-day-drafts");

  await page.goto("/staff/follow-ups?view=today");
  await expect(page.getByText("Application draft left unfinished")).toBeVisible();
  await lookWhenShooting(page, info, "follow-ups-draft-task");
});

// Opening Not now leaves the four buttons where they are; the reasons open under the whole row, lined up with Call now.
test("Not now opens the reasons under the buttons and moves none of them", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/my-day");
  const box = async (name: string, role: "link" | "button" | "summary") => {
    const at = role === "summary" ? page.locator("summary", { hasText: name }).locator("visible=true") : page.getByRole(role, { name, exact: true }).locator("visible=true");
    const b = await at.boundingBox();
    if (!b) throw new Error(`${name} is not on the page`);
    return b;
  };
  const before = { call: await box("Call now", "link"), log: await box("Log outcome", "link"), snooze: await box("Snooze a day", "button"), notNow: await box("Not now", "summary") };
  await page.locator("summary", { hasText: "Not now" }).locator("visible=true").click();
  const heading = await page.getByText("Why set this aside?").locator("visible=true").boundingBox();
  const after = { call: await box("Call now", "link"), log: await box("Log outcome", "link"), snooze: await box("Snooze a day", "button"), notNow: await box("Not now", "summary") };
  expect(after).toEqual(before);
  if (!heading) throw new Error("the reasons did not open");
  // Under the whole row, and left-aligned with Call now (the phone's two columns, or the desktop's one line).
  expect(heading.y).toBeGreaterThanOrEqual(Math.max(...Object.values(after).map((b) => b.y + b.height)));
  expect(Math.abs(heading.x - after.call.x)).toBeLessThan(2);
  const reason = await page.getByRole("button", { name: "Not relevant" }).boundingBox();
  expect(Math.abs((reason?.x ?? -9) - after.call.x)).toBeLessThan(2);
  // On a phone the four buttons are two by two.
  if ((page.viewportSize()?.width ?? 0) < 768) {
    expect(after.call.y).toBe(after.log.y);
    expect(after.snooze.y).toBe(after.notNow.y);
    expect(after.snooze.y).toBeGreaterThan(after.call.y);
    expect(after.log.x).toBe(after.notNow.x);
  }
  await expectAccessible(page);
});

test("a lead with no follow-up has no Snooze, only Not now", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/my-day");
  await page.getByRole("button", { name: /Divya Menon/ }).click();
  await expect(page.locator("summary", { hasText: "Not now" }).locator("visible=true")).toBeVisible();
  await expect(page.getByRole("button", { name: "Snooze a day" })).toHaveCount(0);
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

test("a counsellor's staff home opens with My Day", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await expect(page.getByRole("main").getByRole("link", { name: "My Day" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("link").first()).toHaveText("My Day");
  await page.getByRole("main").getByRole("link", { name: "My Day" }).click();
  await expect(page).toHaveURL(/\/staff\/my-day$/);
});

test("an administrator's staff home has no My Day button, and Users and Roles leads instead", async ({ page }) => {
  await signInAndEnrol(page, "admin@college.test");
  await expect(page.getByRole("main").getByRole("link", { name: "Users and Roles" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "My Day" })).toHaveCount(0);
  await expect(page.getByRole("main").getByRole("link").first()).toHaveText("Users and Roles");
});
