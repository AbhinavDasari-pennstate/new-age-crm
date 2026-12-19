import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { FAKE } from "./support/env";
import { confirmWithCode, passAgeGate, sendDetails } from "./support/enquiry";
import { backendState, expectAccessible, resetBackend, seedMyDay, signInAndEnrol } from "./support/helpers";

test.beforeEach(resetBackend);

// R1 gate (plan/followups.md, "From R1-M12 build", item 11): a person who takes back "Contact me about my enquiry" is not called. The staff Call and
// Reveal actions refuse, and the screens show one plain line in place of the buttons, with the date. A fresh consent given later turns them back on.
// The database behind the pages is the fake of e2e/support (it mirrors what supabase/tests/database/counselling_withdrawal.test.sql proves).

const COUNSELLING = "Contact me about my enquiry";
const ASHA = "00000000-0000-4000-8000-000000000001"; // Ravi's, overdue by 3 hours
const VIKRAM = "00000000-0000-4000-8000-000000000002"; // Ravi's, overdue by 30 hours: the top of his My Day
const AT = "2026-12-18T10:00:00.000Z";

const date = (iso: string, lang: "en" | "hi"): string => new Intl.DateTimeFormat(lang === "hi" ? "hi-IN" : "en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
const line = (iso: string, lang: "en" | "hi" = "en"): string =>
  lang === "hi" ? `उन्होंने ${date(iso, lang)} को 'मेरी पूछताछ के बारे में मुझसे संपर्क करें' वापस ले लिया। कॉल बंद हैं।` : `They withdrew 'Contact me about my enquiry' on ${date(iso, lang)}. Calls are off.`;
const REFUSAL = "They withdrew 'Contact me about my enquiry'. Calls are off.";

// A row on the consent ledger of a profile, as the person's page or a front desk would write it.
async function ledger(lead: string, kind: "withdrawn" | "given", at?: string, purpose = "counselling_contact"): Promise<void> {
  await fetch(`${FAKE}/__test/consent?lead=${lead}&kind=${kind}&purpose=${purpose}${at ? `&at=${encodeURIComponent(at)}` : ""}`);
}

// The adult enquiry, ending on the person's page. Returns the profile it made.
async function enquire(page: Page): Promise<string> {
  await page.goto("/programmes/bsc-physics");
  await page.getByRole("link", { name: "Enquire about this programme" }).click();
  await passAgeGate(page);
  await sendDetails(page, { first: "Priya", last: "Nair", contact: "98765 43210", ticks: [COUNSELLING, "Send me updates on WhatsApp"] });
  await expect(page).toHaveURL(/\/enquire\/verify$/);
  await confirmWithCode(page);
  await expect(page).toHaveURL(/\/account\?done=1$/);
  return (await backendState()).enquiries.at(-1)?.leadId ?? "";
}

// What a person with the right to call sees of Call and Reveal on a lead record.
const buttons = (page: Page) => page.getByRole("button", { name: /^(Reveal and call|WhatsApp|Email)$/ });

// When E2E_SHOTS_DIR is set the run also saves a picture of each screen and state, for the person who judges the look. The checks run either way.
async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
  const dir = process.env.E2E_SHOTS_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}-${info.project.name}.png`), fullPage: true });
}

// Verdana is wider than the faces a phone falls back to until the web font has arrived, so a line or a button that fits here fits there.
async function expectFits(page: Page): Promise<void> {
  const wide = await page.addStyleTag({ content: 'html { --font-sans: Verdana, "DejaVu Sans", sans-serif !important; }' });
  await expectAccessible(page);
  await wide.evaluate((el) => (el as Element).remove());
}

// The line on a lead record, in the same wide font: whole inside the screen, not clipped, tall enough to tap past, wrapping where it must. The rest of the
// lead record is checked as it is (its follow-up panel spills in this font on a phone when a follow-up is overdue; that is not this task's to change).
async function expectLineFits(page: Page): Promise<void> {
  const wide = await page.addStyleTag({ content: 'html { --font-sans: Verdana, "DejaVu Sans", sans-serif !important; }' });
  const box = await page.getByTestId("calls-off").evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, height: r.height, spill: el.scrollWidth - el.clientWidth, screen: window.innerWidth };
  });
  expect(box.left).toBeGreaterThanOrEqual(0);
  expect(box.right).toBeLessThanOrEqual(box.screen);
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.spill).toBeLessThanOrEqual(0);
  await wide.evaluate((el) => (el as Element).remove());
}

test("a person takes back the counselling contact on their own page, and the staff record has a line with the date and no Call, WhatsApp or Email", async ({ page, context }, info) => {
  test.setTimeout(180_000);
  const lead = await enquire(page);
  await page.getByRole("link", { name: "Privacy and consent" }).click();
  await expect(page).toHaveURL(/\/account\/privacy$/);
  // The row says what taking it back stops, once, and the sentence above the rows promises the stop and the record.
  await expect(page.getByText("Our counsellors stop calling you about your enquiry.")).toHaveCount(1);
  await expect(page.getByText("Take back any of these in one tap. We stop, and keep a record that you did.")).toBeVisible();
  await page.getByRole("button", { name: `Withdraw consent for ${COUNSELLING}` }).click();
  await expect(page).toHaveURL(/\/account\/privacy\?withdraw=done$/);
  expect((await backendState()).consents.filter((c) => c.purpose === "counselling_contact").map((c) => `${c.kind}:${c.channel === "portal" ? "portal" : "enquiry"}`)).toEqual(["given:enquiry", "withdrawn:portal"]);
  // Taken back: the stop line goes with the button.
  await expect(page.getByText("Our counsellors stop calling you about your enquiry.")).toHaveCount(0);

  // The director opens the profile: a line, the date, and none of the buttons that reach the number or the address. The forms for the record stay.
  await context.clearCookies();
  await signInAndEnrol(page, "director@college.test");
  await page.goto(`/staff/leads/${lead}`);
  await expect(page.getByTestId("calls-off")).toHaveText(line(new Date().toISOString()));
  await expect(buttons(page)).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Call / })).toHaveCount(0);
  await expect(page.getByText("Every time you reveal a number, it is written to the audit log.")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Log a call" })).toBeVisible();
  await expectAccessible(page);
  await expectLineFits(page);
  await shot(page, info, "staff-lead-withdrawn-en");
});

test("a press on a page that was open before the person withdrew is refused in plain words; a fresh consent turns Call and Reveal back on", async ({ page, context }) => {
  test.setTimeout(180_000);
  const lead = await enquire(page);
  await context.clearCookies();
  await signInAndEnrol(page, "director@college.test");
  await page.goto(`/staff/leads/${lead}`);
  // Before: the buttons are there and work, so their absence below means something.
  await expect(page.getByTestId("calls-off")).toHaveCount(0);
  await page.getByRole("button", { name: "Reveal and call" }).click();
  await expect(page.getByTestId("revealed")).toHaveAttribute("href", "tel:+919876543210");
  await page.getByRole("button", { name: "Hide" }).click();

  // The person takes it back while this page is open. The next press is refused by the database and the page says why; nothing is shown.
  await ledger(lead, "withdrawn", AT);
  await page.getByRole("button", { name: "Reveal and call" }).click();
  await expect(page.getByText(REFUSAL)).toBeVisible();
  await expect(page.getByTestId("revealed")).toHaveCount(0);
  const refused = await backendState();
  expect(refused.audit).toContainEqual({ action: "access_denied", table: "lead_contact", row_id: lead, detail: { kind: "contact_read", code: "contact_withdrawn" } });
  expect(refused.audit.filter((a) => a.action === "privileged_read")).toHaveLength(1);

  // A fresh load has the line with the date, and none of the buttons.
  await page.reload();
  await expect(page.getByTestId("calls-off")).toHaveText(line(AT));
  await expect(buttons(page)).toHaveCount(0);

  // A newer row on the ledger, the person agreeing again: the buttons are back and work. Another purpose withdrawn later changes nothing.
  await ledger(lead, "given");
  await ledger(lead, "withdrawn", undefined, "marketing_whatsapp");
  await page.reload();
  await expect(page.getByTestId("calls-off")).toHaveCount(0);
  await page.getByRole("button", { name: "Reveal and call" }).click();
  await expect(page.getByTestId("revealed")).toHaveAttribute("href", "tel:+919876543210");
});

test("on My Day and the lead record, a person who withdrew has a line where Call now and Reveal were, and nobody else loses them", async ({ page }) => {
  await seedMyDay();
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/my-day");
  await expect(page.getByRole("link", { name: "Call now" })).toBeVisible();
  await expect(page.getByTestId("calls-off")).toHaveCount(0);

  // Vikram (the top row) took back the counselling contact; Asha took back only a marketing purpose.
  await ledger(VIKRAM, "withdrawn", AT);
  await ledger(ASHA, "withdrawn", AT, "marketing_sms");
  await page.goto("/staff/my-day");
  await expect(page.getByTestId("calls-off")).toHaveText(line(AT));
  await expect(page.getByRole("link", { name: "Call now" })).toHaveCount(0);
  // The rest of the row stays, and its sentence no longer tells anyone to call.
  await expect(page.getByRole("link", { name: "Log outcome" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Vikram Shah.*Open the lead and decide what is next\./ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Vikram Shah.*Call/ })).toHaveCount(0);
  await page.getByRole("button", { name: /Asha Rao/ }).click();
  await expect(page.getByRole("link", { name: "Call now" })).toBeVisible();
  await expect(page.getByTestId("calls-off")).toHaveCount(0);

  // The lead records: Vikram has the line and no buttons, Asha keeps hers.
  await page.goto(`/staff/leads/${VIKRAM}`);
  await expect(page.getByTestId("calls-off")).toHaveText(line(AT));
  await expect(buttons(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Log a call" })).toBeVisible();
  await page.goto(`/staff/leads/${ASHA}`);
  await expect(page.getByTestId("calls-off")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reveal and call" })).toBeVisible();
});

// Each new screen and state, light and dark, English and Hindi, at the project's width (390 and 1440): no axe violation, nothing wider than the screen,
// nothing under 44 px, nothing clipped (My Day and the person's page in the widest fallback font too; on the lead record that font is checked on the line itself). With E2E_SHOTS_DIR set, a picture of each.
for (const scheme of ["light", "dark"] as const) {
  for (const lang of ["en", "hi"] as const) {
    test(`the staff screens for a person who withdrew hold up: ${scheme}, ${lang === "en" ? "English" : "Hindi"}`, async ({ page }, info) => {
      await page.emulateMedia({ colorScheme: scheme });
      await seedMyDay();
      await signInAndEnrol(page, "ravi@college.test");
      await ledger(VIKRAM, "withdrawn", AT);
      await page.goto(`/staff/my-day?lang=${lang}`);
      await expect(page.getByTestId("calls-off")).toHaveText(line(AT, lang));
      await expectFits(page);
      await shot(page, info, `staff-my-day-withdrawn-${scheme}-${lang}`);
      await page.goto(`/staff/leads/${VIKRAM}?lang=${lang}`);
      await expect(page.getByTestId("calls-off")).toHaveText(line(AT, lang));
      await expectAccessible(page);
      await expectLineFits(page);
      await shot(page, info, `staff-lead-withdrawn-${scheme}-${lang}`);
    });
  }
}

test("the counselling row of the person's page, light and dark, English and Hindi, fits and says what stops", async ({ page }, info) => {
  test.setTimeout(240_000);
  await enquire(page);
  for (const scheme of ["light", "dark"] as const) {
    // Hindi first, so the language the page is left in (it is remembered) is English.
    for (const lang of ["hi", "en"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(`/account/privacy?lang=${lang}`, { waitUntil: "networkidle" });
      await expect(page.getByText(lang === "en" ? "Our counsellors stop calling you about your enquiry." : "हमारे काउंसलर आपकी पूछताछ के बारे में आपको कॉल करना बंद कर देते हैं।")).toHaveCount(1);
      await expect(page.getByText(lang === "en" ? "Take back any of these in one tap. We stop, and keep a record that you did." : "इनमें से कोई भी एक टैप में वापस लें। हम रुक जाते हैं, और इसका रिकॉर्ड रखते हैं।")).toBeVisible();
      await expectFits(page);
      await shot(page, info, `portal-counselling-row-${scheme}-${lang}`);
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
});
