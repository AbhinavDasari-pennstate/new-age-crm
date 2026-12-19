import { expect, test } from "@playwright/test";
import { recordRequests } from "./support/enquiry";
import { resetBackend } from "./support/helpers";

test.beforeEach(resetBackend);

async function ask(page: import("@playwright/test").Page, day: string, month: string, year: string): Promise<void> {
  await page.getByLabel("Day").fill(day);
  await page.getByLabel("Month").fill(month);
  await page.getByLabel("Year").fill(year);
  await page.getByRole("button", { name: "Continue" }).click();
}

const THIS_YEAR = new Date().getUTCFullYear();

test("a person under 18 sends no request carrying the date, and the share link holds only a random id and the programme", async ({ page }) => {
  await page.goto("/enquire?programme=bsc-physics", { waitUntil: "networkidle" });
  const seen = recordRequests(page);
  await ask(page, "14", "3", String(THIS_YEAR - 15));
  await expect(page.getByRole("heading", { name: "A parent or guardian needs to start this for you" })).toBeVisible();
  const link = await page.getByLabel("The link").inputValue();
  expect(link).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/parent\/start\?r=[0-9a-f]{16}&p=bsc-physics$/);
  expect(seen, "the page sent a request after the date was typed").toEqual([]);
  expect(JSON.stringify(await page.context().cookies())).not.toMatch(/dob|birth/i);

  // The three ways to forward it carry the link and nothing else.
  const wa = decodeURIComponent((await page.getByRole("link", { name: "WhatsApp" }).getAttribute("href")) ?? "");
  expect(wa).toBe(`https://wa.me/?text=Please start an admission enquiry for me: ${link}`);
  const sms = decodeURIComponent((await page.getByRole("link", { name: "SMS" }).getAttribute("href")) ?? "");
  expect(sms).toBe(`sms:?body=Please start an admission enquiry for me: ${link}`);
  expect(`${wa} ${sms}`).not.toMatch(/\b(14|2010|2011|2012|2013)\b|dob|birth/i);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => undefined);
  await page.getByRole("button", { name: "Copy the link" }).click();
  await expect(page.getByRole("status")).toContainText("Link copied.");
  expect(seen).toEqual([]);

  // Each visit builds a new random id.
  await page.reload({ waitUntil: "networkidle" });
  await ask(page, "14", "3", String(THIS_YEAR - 15));
  expect(await page.getByLabel("The link").inputValue()).not.toBe(link);
});

test("a blank date gives the same screen and also sends nothing", async ({ page }) => {
  await page.goto("/enquire?lang=hi", { waitUntil: "networkidle" });
  const seen = recordRequests(page);
  await page.getByRole("button", { name: "आगे बढ़ें" }).click();
  await expect(page.getByRole("heading", { name: "आपके माता-पिता या अभिभावक को यह शुरू करना होगा" })).toBeVisible();
  expect(await page.getByLabel("लिंक", { exact: true }).inputValue()).toMatch(/\/parent\/start\?r=[0-9a-f]{16}&lang=hi$/);
  expect(seen).toEqual([]);
});

test("a date that is not a date is reported and nothing is sent", async ({ page }) => {
  await page.goto("/enquire", { waitUntil: "networkidle" });
  const seen = recordRequests(page);
  const bad: [string, string, string][] = [["31", "2", "2000"], ["5", "13", "2000"], ["5", "5", "00"], ["5", "", "2000"], ["a", "5", "2000"], ["1", "1", String(THIS_YEAR + 1)]];
  for (const [d, m, y] of bad) {
    await ask(page, d, m, y);
    await expect(page.locator("p[role=alert]")).toContainText("Check the date.");
  }
  // Every box is marked, they are read with the message, and the person is put back on the first one.
  for (const name of ["Day", "Month", "Year"]) {
    const box = page.getByLabel(name, { exact: true });
    await expect(box).toHaveAttribute("aria-invalid", "true");
    await expect(box).toHaveAccessibleDescription(/Check the date\./);
  }
  await expect(page.getByLabel("Day", { exact: true })).toBeFocused();
  expect(seen).toEqual([]);
  await page.getByLabel("Day").fill("5");
  await page.getByLabel("Month").fill("5");
  await page.getByLabel("Year").fill("2000");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByLabel("First name")).toBeVisible();
});

test("a parent who follows the link is given the admissions office to call or write to, not a dead end", async ({ page }) => {
  await page.goto("/parent/start?r=0123456789abcdef&p=bsc-physics");
  await expect(page.getByText("You can't enquire for your child online yet. Call the admissions office on +91 98765 11111 or write to admissions@newage.test and they will help you.")).toBeVisible();
  const call = page.getByRole("link", { name: "+91 98765 11111" });
  const write = page.getByRole("link", { name: "admissions@newage.test" });
  await expect(call).toHaveAttribute("href", "tel:+919876511111");
  await expect(write).toHaveAttribute("href", "mailto:admissions@newage.test");
  for (const l of [call, write]) expect((await l.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await expect(page.getByRole("link", { name: "See the programmes" })).toBeVisible();
  await page.goto("/parent/start?lang=hi");
  await expect(page.getByText("प्रवेश कार्यालय को +91 98765 11111 पर फ़ोन करें या admissions@newage.test पर लिखें, वे आपकी मदद करेंगे।")).toBeVisible();
});

test("the admissions number in the sentence is never split across two lines", async ({ page }) => {
  for (const url of ["/parent/start?r=0123456789abcdef", "/parent/start?lang=hi"]) {
    await page.goto(url);
    const rows = await page.evaluate(() => {
      const p = [...document.querySelectorAll("p")].find((e) => e.textContent?.includes("98765"));
      const node = [...(p?.childNodes ?? [])].find((n) => n.nodeType === 3 && n.textContent?.includes("98765"));
      const text = node?.textContent ?? "";
      const at = text.indexOf("+91");
      const range = document.createRange();
      range.setStart(node as Node, at);
      range.setEnd(node as Node, at + "+91 98765 11111".length);
      return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
    });
    expect(rows, `${url}: the number is on ${rows} lines`).toBe(1);
  }
});

test("someone who turns 18 today is an adult, someone a day short is not", async ({ page }) => {
  await page.goto("/enquire", { waitUntil: "networkidle" });
  const now = new Date();
  const dob = (shiftDays: number) => {
    const d = new Date(Date.UTC(now.getUTCFullYear() - 18, now.getUTCMonth(), now.getUTCDate() + shiftDays));
    return [String(d.getUTCDate()), String(d.getUTCMonth() + 1), String(d.getUTCFullYear())] as const;
  };
  await ask(page, ...dob(1));
  await expect(page.getByRole("heading", { name: "A parent or guardian needs to start this for you" })).toBeVisible();
  await page.getByRole("button", { name: "Change my date of birth" }).click();
  await ask(page, ...dob(0));
  await expect(page.getByLabel("First name")).toBeVisible();
});

test("an adult sees the notice and the form, and the date travels only inside that form", async ({ page }) => {
  await page.goto("/enquire", { waitUntil: "networkidle" });
  const seen = recordRequests(page);
  await ask(page, "5", "5", "2000");
  await expect(page.getByRole("heading", { level: 1, name: "Enquire about admission" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "How New Age uses your details" })).toBeVisible();
  // Nothing is ticked for the person, and the counselling box is needed before the form goes.
  for (const box of await page.getByRole("checkbox").all()) await expect(box).not.toBeChecked();
  await expect(page.getByLabel("Contact me about my enquiry")).toHaveAttribute("required", "");
  await expect(page.getByLabel("Send me updates by email")).not.toHaveAttribute("required", "");
  expect(seen.filter((r) => r.method !== "GET" || r.body)).toEqual([]);
  expect(await page.locator('input[name="dob"]').inputValue()).toBe("2000-05-05");
  expect(await page.locator("form#enquiry-form").getAttribute("method")).toBe("post");
});
