import { expect, test, type Page } from "@playwright/test";
import { expectAccessible, noMessages, resetBackend, seedOverview, signInAndEnrol } from "./support/helpers";
import { lookWhenShooting } from "./support/look";

test.beforeEach(resetBackend);

const PAGE = "/staff/communications";
const cell = (page: Page, key: string) => page.locator(`[data-figure="${key}"]`);
const phone = (page: Page) => (page.viewportSize()?.width ?? 0) < 1024;
const isoDay = (offset: number): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(Date.now() + offset * 86_400_000);

// The manager lands here: whether messages arrive and get answers, with nothing claimed that is not measured.
test("the marketing manager lands on Communications and reads what arrived and what was answered", async ({ page }, info) => {
  await seedOverview();
  await signInAndEnrol(page, "marketing@college.test");
  await expect(page.getByRole("heading", { level: 1 }).filter({ visible: true })).toHaveText(phone(page) ? "Messages" : "Communications");
  await expect(cell(page, "sent-whatsapp")).toContainText("1,250");
  await expect(cell(page, "sent-whatsapp")).toContainText("before: 990");
  await expect(cell(page, "delivered-whatsapp")).toContainText("92% of sent");
  await expect(cell(page, "read-whatsapp")).toContainText("53% of delivered");
  await expect(cell(page, "no-report-whatsapp")).toContainText("50");
  await expect(cell(page, "replied-whatsapp")).toContainText("34");
  await expect(cell(page, "replied-whatsapp")).not.toContainText("%");
  await expect(cell(page, "failed-sms")).toContainText("6% of sent");
  await expect(cell(page, "template-refused-sms")).toContainText("4");
  await expect(cell(page, "delivered-email")).toContainText("Nothing sent");
  await expect(cell(page, "delivered-email")).not.toContainText("%");
  for (const key of ["read-sms", "read-email", "replied-email"]) {
    await expect(cell(page, key)).toHaveText("Not measured yet");
  }
  await expect(page.locator('[data-why="whatsapp"] li')).toHaveText(["It was not confirmed as sent: 30", "The system could not send it: 15", "Other reasons: 5"]);
  await expect(page.locator('[data-why="sms"] li')).toHaveText(["The operator refused the text: 4", "The contact changed or is missing: 2", "Other reasons: 6"]);
  // The SMS reasons add up to its Failed figure.
  const reasons = (await page.locator('[data-why="sms"] li').allInnerTexts()).map((line) => Number(/: (\d+)$/.exec(line)![1]));
  await expect(cell(page, "failed-sms")).toContainText(String(reasons.reduce((a, b) => a + b, 0)));
  await expect(page.locator("main")).not.toContainText(/lease_expired|send_error|dlt_rejected|131026/);
  await expect(cell(page, "reply-time")).toHaveText("1 h 35 min");
  await expect(cell(page, "waits")).toHaveText("31 answered, 3 still waiting");
  await expect(page.getByText("Counted round the clock, nights and holidays included.")).toBeVisible();
  await expect(page.getByText("Compared with the 30 days before.")).toBeVisible();
  await expectAccessible(page);

  // The menu: first under Messages on a desk, first on the bar on a phone, which has no Staff home.
  if (phone(page)) {
    const bar = page.getByRole("navigation", { name: "Sections" });
    await expect(bar.getByRole("link")).toHaveText(["Messages", "Leads", "Campaigns", "Templates", "Imports"]);
    // No label is cut off.
    for (const label of await bar.locator("a span.truncate").all()) expect(await label.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  } else {
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("list", { name: "Messages" }).getByRole("link")).toHaveText(["Communications", "Campaigns", "Templates"]);
  }
  await lookWhenShooting(page, info, "communications");

  // The manager opens the Overview from the menu; a phone's bar has no room, so this page links it there.
  await page.getByRole("link", { name: phone(page) ? "Open the Overview" : "Overview", exact: true }).click();
  await expect(page).toHaveURL(/\/staff\/overview$/);
  await expect(page.locator('[data-figure="leads"]')).toHaveText("7");
  await expect(page.locator('a[data-figure="leads"]')).toHaveCount(0);
});

for (const who of ["executive", "admin", "director"]) {
  test(`the ${who} reads the figures`, async ({ page }) => {
    await signInAndEnrol(page, `${who}@college.test`);
    await page.goto(PAGE);
    await expect(cell(page, "sent-whatsapp")).toContainText("1,250");
    if (!phone(page)) await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Communications" })).toHaveAttribute("aria-current", "page");
    await expectAccessible(page);
  });
}

test("a counsellor has no menu item and is refused by the address", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await expect(page.getByRole("link", { name: "Communications" })).toHaveCount(0);
  await page.goto(PAGE);
  await expect(page.getByRole("status")).toHaveText("Your role does not see the message figures.");
  await expect(page.locator("table")).toHaveCount(0);
});

test("a period with no message says so in one sentence, with the range links", async ({ page }, info) => {
  await noMessages();
  await signInAndEnrol(page, "marketing@college.test");
  await expect(cell(page, "nothing")).toHaveText("No message was sent or answered in this period.");
  await expect(page.locator("table")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Period" }).getByRole("link", { name: "7 days" })).toBeVisible();
  await expectAccessible(page);
  await lookWhenShooting(page, info, "communications-empty");
});

test("the links and two dates of one's own set the period, and a wrong range gets one sentence", async ({ page }) => {
  await signInAndEnrol(page, "marketing@college.test");
  await page.getByRole("navigation", { name: "Period" }).getByRole("link", { name: "7 days" }).click();
  await expect(page).toHaveURL(/\?days=7$/);
  await expect(page.getByRole("link", { name: "7 days" })).toHaveAttribute("aria-current", "true");
  await expect(page.getByText("Compared with the 7 days before.")).toBeVisible();
  await page.getByRole("link", { name: "Today" }).click();
  await expect(page.getByText("Compared with the day before.")).toBeVisible();

  await page.getByLabel("From").fill(isoDay(-19));
  await page.getByLabel("To").fill(isoDay(-10));
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page).toHaveURL(new RegExp(`\\?from=${isoDay(-19)}&to=${isoDay(-10)}$`));
  await expect(page.getByText("Compared with the 10 days before.")).toBeVisible();
  await expect(page.getByLabel("From")).toHaveValue(isoDay(-19));

  const wrong = "Give two dates, the first not after the second, at most one year apart.";
  for (const q of [`from=${isoDay(-1)}&to=${isoDay(-9)}`, `from=${isoDay(-400)}&to=${isoDay(0)}`, "from=2026-02-30&to=2026-03-02"]) {
    await page.goto(`${PAGE}?${q}`);
    await expect(page.getByRole("status"), q).toHaveText(wrong);
    await expect(page.locator("table"), q).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Show" })).toBeVisible();
  }
  await expectAccessible(page);
});

test("the page reads in Hindi", async ({ page }) => {
  await signInAndEnrol(page, "marketing@college.test");
  await page.goto(`${PAGE}?lang=hi`);
  await expect(page.getByRole("heading", { level: 1 }).filter({ visible: true })).toHaveText(phone(page) ? "संदेश" : "संचार");
  await expect(cell(page, "read-email")).toHaveText("अभी मापा नहीं जाता");
  await expect(cell(page, "reply-time")).toHaveText("1 घंटा 35 मिनट");
  await expect(page.locator('[data-why="sms"] li').first()).toHaveText("ऑपरेटर ने पाठ स्वीकार नहीं किया: 4");
  await expectAccessible(page);
});
