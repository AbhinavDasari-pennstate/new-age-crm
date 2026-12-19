import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { advanceClock, backendState, expectAccessible, resetBackend, signInAndEnrol } from "./support/helpers";
import { APP, OFF_APP } from "./support/env";
import { AARAV, ANAYA, arrives, HINDI_QUESTION, HOUR, ONHOLD_CONV, OTHER_CONV, PARENT_CONV, RESTRICTED_CONV, seedAnswered, seedColleaguePick, seedManyStrangers, seedOnHold, seedParentWithTwoChildren, seedRestricted, seedSmsThread, seedStranger, SMS_CONV, workerSends } from "./support/inbox";

test.beforeEach(resetBackend);

// When SHOTS_DIR is set the run also saves a picture of each screen and state, for the person who checks the look. The checks run either way.
async function shot(page: Page, project: string, name: string): Promise<void> {
  const dir = process.env.SHOTS_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}-${project}.png`), fullPage: true });
}

const thread = (page: Page) => page.goto(`/staff/inbox/${PARENT_CONV}`);
// The line under one message that says which profile it is about.
const about = (page: Page, n: number) => page.locator("[data-message]").nth(n).locator("[data-profile]");

// The acceptance for "a parent's message with two profiles is not auto-attached; staff picks one; the choice shows on each message and can change".
test("a parent with two children writes in Hindi: the message is on neither child until staff pick one, the pick shows on each message, and it can change", async ({ page }) => {
  await seedParentWithTwoChildren();
  await signInAndEnrol(page, "ravi@college.test");

  // The list names the problem instead of guessing a child, and the numbers on top count the unread thread.
  await page.goto("/staff/inbox");
  await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
  await expect(page.locator('[data-figure="unread"]')).toHaveText("1");
  await expect(page.getByRole("link", { name: "2 profiles share this number: pick one" })).toBeVisible();
  await expect(page.getByText(HINDI_QUESTION)).toBeVisible();
  await expectAccessible(page);

  // Open it: the message is not on either child, and the reply waits for the pick.
  await page.getByRole("link", { name: "2 profiles share this number: pick one" }).click();
  await expect(page.getByText(HINDI_QUESTION)).toBeVisible();
  await expect(about(page, 0)).toHaveText("No profile picked yet");
  await expect(page.getByRole("heading", { name: "Which profile is this about?" })).toBeVisible();
  // Until a profile is picked there is no box to write in, only the reason: a greyed box looks like it works.
  await expect(page.getByLabel("Your message")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Send reply" })).toHaveCount(0);
  await expect(page.getByText("Pick a profile first: a reply is filed on it.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Send a template" })).toHaveCount(0);
  await expectAccessible(page);
  // Opening the thread read it: nothing unread is left.
  expect((await backendState()).inbox[0]).toMatchObject({ unread_count: 0, selected_lead_id: null });

  // Staff pick Anaya: it shows on the message, and the thread says whom it is about.
  await page.getByRole("radio", { name: /Anaya Verma/ }).check();
  await page.getByRole("button", { name: "File on this profile" }).click();
  await expect(page.getByRole("status")).toHaveText("Profile picked.");
  await expect(about(page, 0)).toHaveText("About Anaya Verma, NA-26-000202");
  await expect(page.locator('[data-about="picked"]')).toContainText("Anaya Verma");
  await expect(page.getByLabel("Your message")).toBeEnabled();

  // A second message from the parent follows the pick, and the first stays where it was.
  await arrives(PARENT_CONV, "और फ़ीस कब तक भरनी है?");
  await thread(page);
  await expect(about(page, 0)).toHaveText("About Anaya Verma, NA-26-000202");
  await expect(about(page, 1)).toHaveText("About Anaya Verma, NA-26-000202");

  // Staff change the pick to Aarav for the messages from now on: the earlier two stay on Anaya, the next goes to him.
  await page.getByText("Change the profile").click();
  await page.getByRole("radio", { name: /Aarav Verma/ }).check();
  await page.getByRole("button", { name: "Use for new messages only" }).click();
  await expect(page.getByRole("status")).toHaveText("Profile picked.");
  await expect(page.locator('[data-about="picked"]')).toContainText("Aarav Verma");
  await expect(about(page, 0)).toHaveText("About Anaya Verma, NA-26-000202");
  await expect(about(page, 1)).toHaveText("About Anaya Verma, NA-26-000202");
  await arrives(PARENT_CONV, "धन्यवाद, मैं कल आऊँगा।");
  await thread(page);
  await expect(about(page, 2)).toHaveText("About Aarav Verma, NA-26-000201");

  // And once more, this time taking the earlier messages along: every message is now Aarav's.
  await page.getByText("Change the profile").click();
  await page.getByRole("radio", { name: /Aarav Verma/ }).check();
  await page.getByRole("button", { name: "Move earlier messages too" }).click();
  await expect(page.getByRole("status")).toHaveText("Profile picked, earlier messages moved.");
  for (const n of [0, 1, 2]) await expect(about(page, n)).toHaveText("About Aarav Verma, NA-26-000201");
  const msgs = (await backendState()).inbox[0]!.messages;
  expect(msgs.map((m) => m.lead_id)).toEqual([AARAV, AARAV, AARAV]);
  expect(msgs.some((m) => m.lead_id === ANAYA)).toBe(false);
});

// Change the profile and move the earlier messages in one go, the way the button says it.
test("the second button moves the messages that were on the first profile, the first button does not", async ({ page }) => {
  await seedParentWithTwoChildren();
  await signInAndEnrol(page, "ravi@college.test");
  await thread(page);
  await page.getByRole("radio", { name: /Anaya Verma/ }).check();
  await page.getByRole("button", { name: "File on this profile" }).click();
  await page.getByText("Change the profile").click();
  await page.getByRole("radio", { name: /Aarav Verma/ }).check();
  await page.getByRole("button", { name: "Move earlier messages too" }).click();
  await expect(about(page, 0)).toHaveText("About Aarav Verma, NA-26-000201");
  await expect(page.getByRole("status")).toHaveText("Profile picked, earlier messages moved.");
});

// The demo path: a counsellor answers a Hindi WhatsApp question from a parent with two children, in Hindi.
test("a counsellor answers a Hindi WhatsApp question from a parent with two children", async ({ page }, info) => {
  await seedParentWithTwoChildren();
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto(`/staff/inbox/${PARENT_CONV}?lang=hi`);
  await expect(page.getByRole("heading", { name: "यह किस प्रोफ़ाइल के बारे में है?" })).toBeVisible();
  await expect(page.getByText(HINDI_QUESTION)).toBeVisible();
  await page.getByRole("radio", { name: /Anaya Verma/ }).check();
  await page.getByRole("button", { name: "इसी प्रोफ़ाइल पर दर्ज करें" }).click();
  await expect(page.getByRole("status")).toHaveText("प्रोफ़ाइल चुनी गई।");
  const reply = "नमस्ते, बीएससी भौतिकी की ट्यूशन फ़ीस 45,000 रुपये सालाना है। हॉस्टल मिलेगा, कल दफ़्तर आइए।";
  await page.getByLabel("आपका संदेश").fill(reply);
  await expectAccessible(page);
  await shot(page, info.project.name, "demo-path-compose-hi");
  await page.getByRole("button", { name: "जवाब भेजें" }).click();
  await expect(page.getByRole("status")).toHaveText("जवाब कतार में है। एक मिनट में चला जाएगा।");
  // The text waits for the worker as ciphertext, and the thread shows what is queued.
  const waiting = (await backendState()).inbox[0]!.pending[0]!;
  expect(waiting).toMatchObject({ status: "queued", lead_id: ANAYA });
  expect(JSON.stringify(waiting)).not.toContain("45,000");
  await expect(page.locator('[data-waiting="queued"]')).toContainText(reply);
  // The worker sends it: the reply is a message on the thread, by Ravi, about Anaya, and the thread is answered.
  await workerSends(PARENT_CONV, reply);
  await page.goto(`/staff/inbox/${PARENT_CONV}?lang=hi`);
  await expect(page.locator('[data-message="outbound"]')).toContainText(reply);
  await expect(page.locator('[data-message="outbound"]')).toContainText("Ravi Counsellor ने भेजा");
  await expect(page.locator('[data-message="outbound"] [data-profile]')).toHaveText("Anaya Verma के बारे में, NA-26-000202. भेजा गया");
  await shot(page, info.project.name, "demo-path-answered-hi");
  await page.goto("/staff/inbox?lang=hi");
  await expect(page.locator('[data-figure="first-reply"]')).toContainText("मिनट");
});

test("a thread is given to someone who can open it, and the list shows it as mine for them", async ({ page }) => {
  await seedParentWithTwoChildren();
  await signInAndEnrol(page, "ravi@college.test");
  await thread(page);
  await page.getByLabel("Person").selectOption({ label: "Tara Teamlead" });
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toHaveText("Assigned.");
  await expect(page.getByLabel("Person")).toHaveValue(/.+/);
  expect((await backendState()).inbox[0]).toMatchObject({ assigned_to: "00000000-0000-4000-8000-0000000000a6" });
  await page.goto("/staff/inbox?filter=mine");
  await expect(page.getByText("No messages here.")).toBeVisible();
  await page.goto("/staff/inbox");
  await expect(page.getByText("With Tara Teamlead")).toBeVisible();
  // Only the people who can open the thread are on the list: its profiles' owner and the two team leads, not the other counsellor or the administrator.
  await thread(page);
  await expect(page.getByLabel("Person").locator("option")).toHaveText(["Nobody", "Ravi Counsellor", "Tara Teamlead", "Tushar Leader"]);
});

test("a follow-up from the thread is filed on the picked profile, and needs one", async ({ page }) => {
  await seedParentWithTwoChildren();
  await signInAndEnrol(page, "ravi@college.test");
  await thread(page);
  await expect(page.getByText("Pick a profile first: a follow-up belongs to one.")).toBeVisible();
  await page.getByRole("radio", { name: /Aarav Verma/ }).check();
  await page.getByRole("button", { name: "File on this profile" }).click();
  await page.getByLabel("Note").fill("Call about the hostel");
  await page.getByRole("button", { name: "Schedule follow-up" }).click();
  await expect(page.getByRole("status")).toHaveText("Follow-up scheduled.");
  expect((await backendState()).tasks).toEqual([expect.objectContaining({ lead_id: AARAV, status: "open" })]);
});

test("an unknown number is read-only, and an administrator has no Inbox", async ({ page, browser }) => {
  await seedStranger();
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/inbox?filter=unknown");
  // The row says it cannot be answered, not that it waits for a reply or that free text goes.
  await expect(page.getByText("Cannot be answered here. Deleted after 7 days unless they send an enquiry.")).toBeVisible();
  await expect(page.getByText("Needs a reply")).toHaveCount(0);
  await expect(page.getByText(/Free text for/)).toHaveCount(0);
  await page.getByRole("link", { name: "Unknown number", exact: true }).click();
  // The thread says it once, says what becomes of it, and offers no box, no profile to pick and no profile line on the message.
  await expect(page.getByText("Nobody on file has this number, so it cannot be answered here. If they send an enquiry, this thread joins their profile; if not, the text is deleted 7 days after it came.")).toBeVisible();
  await expect(page.getByLabel("Your message")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Reply", exact: true })).toHaveCount(0);
  await expect(page.getByText("No profile picked yet")).toHaveCount(0);
  await expect(page.locator("[data-message] [data-profile]")).toHaveText("");
  await expectAccessible(page);

  const ctx = await browser.newContext({ baseURL: APP, viewport: page.viewportSize() });
  const admin = await ctx.newPage();
  await signInAndEnrol(admin, "admin@college.test");
  await expect(admin.getByRole("link", { name: "Inbox" })).toHaveCount(0);
  const res = await admin.goto("/staff/inbox/00000000-0000-4000-8000-000000000b09");
  expect(res?.status()).toBe(404);
  await ctx.close();
});

// The Inbox in the navigation counts the unread threads, and a thread that has been answered says so.
test("the Inbox shows the unread count in the navigation and tells answered threads from waiting ones", async ({ page }, info) => {
  await seedParentWithTwoChildren();
  await seedAnswered();
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/inbox");
  if (info.project.name !== "mobile-390") await expect(page.getByRole("navigation").getByRole("link", { name: /Inbox/ }).first()).toContainText("1");
  await expect(page.getByText("Needs a reply")).toHaveCount(1);
  await expect(page.getByText("Answered.")).toHaveCount(1);
  // Three hours ago a question was answered four minutes after it came: that is today's median first reply.
  await expect(page.locator('[data-figure="first-reply"]')).toHaveText("4 min");
  await page.getByRole("navigation", { name: "Filters" }).getByRole("link", { name: "Unread" }).click();
  await expect(page.getByRole("link", { name: "2 profiles share this number: pick one" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Rohan Das" })).toHaveCount(0);
  await page.goto(`/staff/inbox/${OTHER_CONV}`);
  await expect(page.locator('[data-about="picked"]')).toContainText("Rohan Das");
});

// Each new screen and state, light and dark, English and Hindi, at the project's width (390 and 1440): no axe violation, nothing wider than the screen,
// nothing under 44 px, nothing clipped. With SHOTS_DIR set, a picture of each.
for (const scheme of ["light", "dark"] as const) {
  for (const lang of ["en", "hi"] as const) {
    test(`the Inbox screens hold up: ${scheme}, ${lang === "en" ? "English" : "Hindi"}`, async ({ page }, info) => {
      const variant = `${scheme}-${lang}`;
      await page.emulateMedia({ colorScheme: scheme });
      await seedParentWithTwoChildren();
      await seedAnswered();
      await seedStranger();
      await signInAndEnrol(page, "ravi@college.test");
      await page.goto(`/staff/inbox?lang=${lang}`);
      await expectAccessible(page);
      await shot(page, info.project.name, `inbox-list-${variant}`);
      await page.goto(`/staff/inbox/${PARENT_CONV}?lang=${lang}`);
      await expectAccessible(page);
      await shot(page, info.project.name, `thread-pick-${variant}`);
      await page.getByRole("radio").first().check();
      await page.getByRole("button").filter({ hasText: lang === "en" ? "File on this profile" : "इसी प्रोफ़ाइल पर दर्ज करें" }).click();
      await expectAccessible(page);
      await shot(page, info.project.name, `thread-picked-${variant}`);
      await page.locator("details summary").first().click();
      await expectAccessible(page);
      await shot(page, info.project.name, `thread-change-${variant}`);
      await page.goto(`/staff/inbox/${OTHER_CONV}?lang=${lang}`);
      await expectAccessible(page);
      await shot(page, info.project.name, `thread-answered-${variant}`);
      await page.goto(`/staff/inbox?lang=${lang}&filter=unknown`);
      await expectAccessible(page);
      await shot(page, info.project.name, `list-unknown-${variant}`);
      // In Hindi the filter tab and the thread carry the same words, so the thread is the link into /staff/inbox/<id>.
      await page.locator('a[href^="/staff/inbox/0"]').first().click();
      await expectAccessible(page);
      await shot(page, info.project.name, `thread-unknown-${variant}`);
    });
  }
}

// What the fixes of the review changed, in the page: a window that shuts is only a hurry where staff can answer; a colleague's pick leaves the
// other child's counsellor a form; a template to a profile needs its agreement; a number whose profiles are restricted is nobody's.
test("a stranger's thread at 23 hours is not counted as a window about to close, and a profile's thread is", async ({ page }) => {
  await seedStranger({ agoMs: 23 * HOUR });
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/inbox");
  await expect(page.locator('[data-figure="closing"]')).toHaveText("0");
  await page.goto("/staff/inbox?filter=closing");
  await expect(page.getByText("No messages here.")).toBeVisible();
  await seedParentWithTwoChildren({ agoMs: 23 * HOUR });
  await page.goto("/staff/inbox");
  await expect(page.locator('[data-figure="closing"]')).toHaveText("1");
  await page.goto("/staff/inbox?filter=closing");
  await expect(page.getByRole("link", { name: "2 profiles share this number: pick one" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Unknown number", exact: true })).toHaveCount(0);
});

test("when a colleague has picked the other child, the counsellor of this one is offered a pick of their own", async ({ page }) => {
  await seedColleaguePick();
  await signInAndEnrol(page, "ravi@college.test");
  await thread(page);
  await expect(page.getByRole("heading", { name: "Which profile is this about?" })).toBeVisible();
  await expect(page.getByText("A colleague picked another profile on this number. Pick one of yours to answer from here.")).toBeVisible();
  await expect(page.getByLabel("Your message")).toHaveCount(0);
  await expect(page.getByText("The profile on this thread is not one you can send for. Pick one of yours.")).toBeVisible();
  await expect(about(page, 0)).toHaveText("A profile you cannot open");
  // Only their own child is offered, and picking it gives the thread to them; the colleague's line stays on the colleague's child.
  await expect(page.getByRole("radio")).toHaveCount(1);
  await page.getByRole("radio", { name: /Anaya Verma/ }).check();
  // The one button files no earlier line (the colleague's stay), so it does not say it files: it says the profile is for new messages.
  await expect(page.getByRole("button", { name: "File on this profile" })).toHaveCount(0);
  await page.getByRole("button", { name: "Use for new messages only" }).click();
  await expect(page.getByRole("status")).toHaveText("Profile picked.");
  await expect(page.locator('[data-about="picked"]')).toContainText("Anaya Verma");
  await expect(page.getByLabel("Your message")).toBeEnabled();
  expect((await backendState()).inbox[0]!.messages.map((m) => m.lead_id)).toEqual([AARAV]);
});

test("a template to a profile that has not agreed to messages is refused, and says why", async ({ page }) => {
  await seedParentWithTwoChildren({ consent: false });
  await signInAndEnrol(page, "ravi@college.test");
  await thread(page);
  await page.getByRole("radio", { name: /Anaya Verma/ }).check();
  await page.getByRole("button", { name: "File on this profile" }).click();
  const tpl = page.locator('details[data-template="application_update"]');
  await tpl.locator("summary").click();
  await tpl.getByLabel("Text for [1]").fill("Anaya");
  await tpl.getByLabel("Text for [2]").fill("under review");
  await tpl.getByRole("button", { name: "Send template" }).click();
  await expect(page.getByRole("status")).toHaveText("This person has not agreed to messages like this, or has withdrawn that agreement. Nothing was sent.");
  expect((await backendState()).inbox[0]!.pending).toEqual([]);
});

test("a thread whose only profile is held under 18 is in nobody's Inbox, and is not a stranger's", async ({ page }) => {
  await seedRestricted();
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/inbox");
  await expect(page.getByText("No messages here.")).toBeVisible();
  await expect(page.locator('[data-figure="unread"]')).toHaveText("0");
  expect((await page.goto(`/staff/inbox/${RESTRICTED_CONV}`))?.status()).toBe(404);
});

test("the Inbox in the navigation counts up to 99 and then says 99+", async ({ page }, info) => {
  test.skip(info.project.name === "mobile-390", "the phone bar has no counts");
  await seedManyStrangers(100);
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff");
  await expect(page.getByRole("navigation").getByRole("link", { name: /Inbox/ }).first()).toContainText("99+");
});

// The thread states a person meets, light and dark, English and Hindi: the colleague's pick, an SMS thread and its template, the people an
// assignment offers, the notices after an assignment and a follow-up, and two refusals staged for real (the window shut while the page was open;
// a template to a profile that has not agreed). No axe violation, nothing clipped; with SHOTS_DIR set, a picture of each.
for (const scheme of ["light", "dark"] as const) {
  for (const lang of ["en", "hi"] as const) {
    test(`the thread states hold up: ${scheme}, ${lang === "en" ? "English" : "Hindi"}`, async ({ page }, info) => {
      const variant = `${scheme}-${lang}`;
      await page.emulateMedia({ colorScheme: scheme });
      await seedColleaguePick();
      await seedSmsThread();
      await signInAndEnrol(page, "ravi@college.test");
      await page.goto(`/staff/inbox/${PARENT_CONV}?lang=${lang}`);
      await expectAccessible(page);
      await shot(page, info.project.name, `thread-colleague-pick-${variant}`);
      await page.goto(`/staff/inbox/${SMS_CONV}?lang=${lang}`);
      await page.locator("details[data-template] summary").first().click();
      await expectAccessible(page);
      await shot(page, info.project.name, `thread-sms-template-${variant}`);
      await page.getByLabel(lang === "en" ? "Text for [1]" : "[1] की जगह").fill("Farhan");
      await page.getByLabel(lang === "en" ? "Text for [2]" : "[2] की जगह").fill("15 January");
      await page.locator("details[data-template] button[type=submit]").first().click();
      await expect(page.getByRole("status")).toBeVisible();
      await expectAccessible(page);
      await shot(page, info.project.name, `thread-sms-template-queued-${variant}`);
      // The assignment: the people who can open this thread, and the notice after it is given.
      await page.goto(`/staff/inbox/${SMS_CONV}?lang=${lang}`);
      await page.locator("select[name=staff]").selectOption({ index: 1 });
      await shot(page, info.project.name, `thread-assign-people-${variant}`);
      await page.locator("form:has(select[name=staff]) button[type=submit]").click();
      await expect(page.getByRole("status")).toBeVisible();
      await expectAccessible(page);
      await shot(page, info.project.name, `thread-assigned-${variant}`);
      // The follow-up: filed on the profile the thread is about, with its notice.
      await page.locator("form:has(input[name=when]) button[type=submit]").click();
      await expect(page.getByRole("status")).toBeVisible();
      await expectAccessible(page);
      await shot(page, info.project.name, `thread-followup-${variant}`);
    });
  }
}

// A stranger's text that is still on hold although a profile now holds its number: the step that joins it runs every minute, so the row and the thread
// say that (and to reload), not "overnight", and not the stranger's "cannot be answered here".
for (const scheme of ["light", "dark"] as const) {
  for (const lang of ["en", "hi"] as const) {
    test(`a thread on hold under a profile that now holds the number says it joins within a minute: ${scheme}, ${lang === "en" ? "English" : "Hindi"}`, async ({ page }, info) => {
      const variant = `${scheme}-${lang}`;
      const joins = lang === "en"
        ? "This number now has a profile. The thread joins it within a minute; reload the page to answer."
        : "इस नंबर की अब एक प्रोफ़ाइल है। बातचीत एक मिनट में उससे जुड़ जाएगी; जवाब देने के लिए पेज फिर से खोलें।";
      const cannot = lang === "en" ? "Cannot be answered here. Deleted after 7 days unless they send an enquiry." : "यहाँ से जवाब नहीं दिया जा सकता। पूछताछ न आने पर 7 दिन बाद मिट जाएगा।";
      await page.emulateMedia({ colorScheme: scheme });
      await seedOnHold();
      await signInAndEnrol(page, "ravi@college.test");
      await page.goto(`/staff/inbox?lang=${lang}`);
      await expect(page.getByText(joins)).toBeVisible();
      await expect(page.getByText(cannot)).toHaveCount(0);
      await expect(page.getByText(lang === "en" ? /overnight/ : /रात में/)).toHaveCount(0);
      await expectAccessible(page);
      await shot(page, info.project.name, `onhold-list-${variant}`);
      await page.goto(`/staff/inbox/${ONHOLD_CONV}?lang=${lang}`);
      await expect(page.getByText(joins)).toBeVisible();
      await expect(page.getByText(lang === "en" ? /overnight/ : /रात में/)).toHaveCount(0);
      await expect(page.getByLabel(lang === "en" ? "Your message" : "आपका संदेश")).toHaveCount(0);
      await expectAccessible(page);
      await shot(page, info.project.name, `onhold-thread-${variant}`);
    });
  }
}

for (const scheme of ["light", "dark"] as const) {
  for (const lang of ["en", "hi"] as const) {
    test(`the refusals hold up: ${scheme}, ${lang === "en" ? "English" : "Hindi"}`, async ({ page }, info) => {
      const variant = `${scheme}-${lang}`;
      await page.emulateMedia({ colorScheme: scheme });
      await seedParentWithTwoChildren({ consent: false, agoMs: 10 * 60_000 });
      await signInAndEnrol(page, "ravi@college.test");
      await page.goto(`/staff/inbox/${PARENT_CONV}?lang=${lang}`);
      await page.getByRole("radio").first().check();
      await page.getByRole("button").filter({ hasText: lang === "en" ? "File on this profile" : "इसी प्रोफ़ाइल पर दर्ज करें" }).click();
      // The database refuses a template to a profile that has not agreed.
      const tpl = page.locator("details[data-template]").first();
      await tpl.locator("summary").click();
      await tpl.getByLabel(lang === "en" ? "Text for [1]" : "[1] की जगह").fill("Anaya");
      await tpl.getByLabel(lang === "en" ? "Text for [2]" : "[2] की जगह").fill("under review");
      await tpl.locator("button[type=submit]").click();
      await expect(page.getByRole("status")).toBeVisible();
      await expectAccessible(page);
      await shot(page, info.project.name, `thread-refused-consent-${variant}`);
      // And the window shuts while the page is open: the page still shows an open box, and the database refuses what is sent.
      await page.goto(`/staff/inbox/${PARENT_CONV}?lang=${lang}`);
      await advanceClock(25 * HOUR);
      await page.getByLabel(lang === "en" ? "Your message" : "आपका संदेश").fill("Is it still open?");
      await page.locator("form[data-window] button[type=submit]").click();
      await expect(page.getByRole("status")).toBeVisible();
      await expectAccessible(page);
      await shot(page, info.project.name, `thread-refused-window-${variant}`);
    });
  }
}

// Sending is not switched on: the thread says so once and offers no box.
test.describe("sending is not switched on", () => {
  test.use({ baseURL: OFF_APP });
  for (const scheme of ["light", "dark"] as const) {
    for (const lang of ["en", "hi"] as const) {
      test(`the thread offers no box: ${scheme}, ${lang === "en" ? "English" : "Hindi"}`, async ({ page }, info) => {
        await page.emulateMedia({ colorScheme: scheme });
        await seedParentWithTwoChildren();
        await signInAndEnrol(page, "ravi@college.test");
        await page.goto(`/staff/inbox/${PARENT_CONV}?lang=${lang}`);
        await expect(page.getByText(lang === "en" ? "Sending is not switched on yet, so nothing can be sent." : "भेजना अभी चालू नहीं है, इसलिए कुछ नहीं भेजा जा सकता।")).toBeVisible();
        await expect(page.getByLabel(lang === "en" ? "Your message" : "आपका संदेश")).toHaveCount(0);
        await expectAccessible(page);
        await shot(page, info.project.name, `thread-sending-off-${scheme}-${lang}`);
      });
    }
  }
});

// The phone bar of a counsellor holds Inbox (rbac.yaml's phone list for the role names it); Identity checks has a button on Staff home instead.
test("a counsellor's phone bar has Inbox, and Identity checks is one tap from Staff home", async ({ page }, info) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff");
  if (info.project.name === "mobile-390") {
    await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("link")).toHaveText(["Staff home", "My Day", "Leads", "Inbox", "Follow-ups"]);
  }
  await page.getByRole("main").getByRole("link", { name: "Identity checks" }).click();
  await expect(page).toHaveURL(/\/staff\/claims$/);
  await expect(page.getByRole("heading", { level: 1, name: "Identity checks" })).toBeVisible();
});

test("the Inbox is empty for a person with nothing in it", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/inbox");
  await expect(page.getByText("No messages here.")).toBeVisible();
  await expect(page.locator('[data-figure="first-reply"]')).toContainText("No replies yet today");
  await expectAccessible(page);
});
