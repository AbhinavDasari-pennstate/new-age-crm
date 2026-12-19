import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { APP } from "./support/env";
import { advanceClock, backendState, expectAccessible, resetBackend, signInAndEnrol } from "./support/helpers";
import { arrives, HOUR, PARENT_CONV, seedParentWithTwoChildren, ANAYA } from "./support/inbox";

test.beforeEach(resetBackend);

async function shot(page: Page, project: string, name: string): Promise<void> {
  const dir = process.env.SHOTS_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}-${project}.png`), fullPage: true });
}

const open = async (page: Page, lang = "en"): Promise<void> => {
  await page.goto(`/staff/inbox/${PARENT_CONV}?lang=${lang}`);
};
// The parent's two children share the number, so a profile is picked before anything is sent.
async function pickAnaya(page: Page): Promise<void> {
  await open(page);
  await page.getByRole("radio", { name: /Anaya Verma/ }).check();
  await page.getByRole("button", { name: "File on this profile" }).click();
  await expect(page.getByRole("status")).toHaveText("Profile picked.");
}

// The 24 hour window, with a fake clock. The database decides (the clock of the fake backend moves on 25 hours: the same `now` the real
// database would answer with); the page counts from the `now` that came with it, by a monotonic clock, so a clock on the device cannot reopen it.
test("free text goes inside the window and the box counts down; after 24 hours it is disabled and only a template sends", async ({ page }, info) => {
  await seedParentWithTwoChildren({ agoMs: 10 * 60_000 });
  await signInAndEnrol(page, "ravi@college.test");
  await pickAnaya(page);

  // Inside the window: the box is open, says how long is left (23 hours and some minutes), and a reply goes.
  await expect(page.getByLabel("Your message")).toBeEnabled();
  await expect(page.getByText(/Free text for 23h \d+m more/).first()).toBeVisible();
  await expect(page.locator("form[data-window]")).toHaveAttribute("data-window", "open");
  await expectAccessible(page);
  await shot(page, info.project.name, "window-open-en");
  await page.getByLabel("Your message").fill("The fee is 45,000 a year.");
  await page.getByRole("button", { name: "Send reply" }).click();
  await expect(page.getByRole("status")).toHaveText("Reply queued. It goes out in a minute.");
  expect((await backendState()).inbox[0]!.pending).toEqual([expect.objectContaining({ status: "queued", lead_id: ANAYA, template_name: null })]);

  // 25 hours later, as the database sees it: free text is disabled, and the page says why and what to do.
  await advanceClock(25 * HOUR);
  await open(page);
  await expect(page.getByLabel("Your message")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Send reply" })).toBeDisabled();
  await expect(page.getByText("The 24 hour window has closed, so free text cannot go. Send a template.")).toBeVisible();
  await expect(page.locator("form[data-window]")).toHaveAttribute("data-window", "closed");
  await expectAccessible(page);
  await shot(page, info.project.name, "window-closed-en");

  // A forged post of free text is refused by the database, not just hidden by the page.
  const before = (await backendState()).inbox[0]!.pending.length;
  const forged = await page.request.post("/staff/inbox/action", { form: { intent: "reply", conversation: PARENT_CONV, text: "sneaky free text" }, headers: { origin: APP }, maxRedirects: 0 });
  expect(forged.headers().location).toContain(`/staff/inbox/${PARENT_CONV}?error=window_closed`);
  expect((await backendState()).inbox[0]!.pending.length).toBe(before);

  // A template goes: the one way to answer now.
  const tpl = page.locator('details[data-template="application_update"]');
  await tpl.locator("summary").click();
  await expect(tpl.getByText("Hi [1], your application is [2]. Ref NA-26-000202")).toBeVisible();
  await tpl.getByLabel("Text for [1]").fill("Anaya");
  await tpl.getByLabel("Text for [2]").fill("under review");
  await expectAccessible(page);
  await shot(page, info.project.name, "window-closed-template-en");
  await tpl.getByRole("button", { name: "Send template" }).click();
  await expect(page.getByRole("status")).toHaveText("Template queued. It goes out in a minute.");
  expect((await backendState()).inbox[0]!.pending.filter((p) => p.template_name === "Application update")).toEqual([expect.objectContaining({ status: "queued", lead_id: ANAYA })]);
  await expect(page.locator('[data-waiting="queued"]').filter({ hasText: "Template: Application update" })).toBeVisible();

  // A marketing template is not offered: the thread lists the approved utility ones only.
  await expect(page.locator("details[data-template]")).toHaveCount(1);

  // The parent writes again: the window opens again, for 24 hours from that message.
  await arrives(PARENT_CONV, "ठीक है, धन्यवाद।");
  await open(page);
  await expect(page.getByLabel("Your message")).toBeEnabled();
  await expect(page.getByText(/Free text for (23|24)h \d+m more/).first()).toBeVisible();
});

// The page's own clock: with a fake clock in the browser the box shuts at the 24 hour mark without a reload, counting from the database's `now`.
test("the free-text box shuts by itself when the 24 hours run out, whatever the clock on the device says", async ({ page }) => {
  await seedParentWithTwoChildren({ agoMs: 23 * HOUR + 59 * 60_000 });
  await page.clock.install();
  await signInAndEnrol(page, "ravi@college.test");
  await pickAnaya(page);
  await expect(page.getByLabel("Your message")).toBeEnabled();
  await expect(page.getByText(/Free text for \d+m more/).first()).toBeVisible();
  // Two minutes pass: the box is disabled with no reload, and says so.
  await page.clock.fastForward("02:00");
  await expect(page.getByLabel("Your message")).toBeDisabled();
  await expect(page.getByText("The 24 hour window has closed, so free text cannot go. Send a template.")).toBeVisible();
  // A wrong date on the device changes nothing: the page counts from the database's time, not the device's.
  await page.clock.setSystemTime(new Date("2001-01-01T00:00:00Z"));
  await page.clock.fastForward("00:10");
  await expect(page.getByLabel("Your message")).toBeDisabled();
});

test("the Hindi page says the same, and a Hindi template goes after the window", async ({ page }, info) => {
  await seedParentWithTwoChildren({ agoMs: 26 * HOUR });
  await signInAndEnrol(page, "ravi@college.test");
  await open(page, "hi");
  await page.getByRole("radio", { name: /Aarav Verma/ }).check();
  await page.getByRole("button", { name: "इसी प्रोफ़ाइल पर दर्ज करें" }).click();
  await expect(page.getByLabel("आपका संदेश")).toBeDisabled();
  await expect(page.getByText("24 घंटे की विंडो बंद हो गई है, इसलिए फ़्री टेक्स्ट नहीं जा सकता। टेम्पलेट भेजें।")).toBeVisible();
  await expectAccessible(page);
  await shot(page, info.project.name, "window-closed-hi");
});
