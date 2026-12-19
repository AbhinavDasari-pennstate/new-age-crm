import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { backendState, expectAccessible, resetBackend, signInAndEnrol } from "./support/helpers";
import { APP } from "./support/env";
import { AARAV, ANAYA, arrives, HINDI_QUESTION, OTHER_CONV, PARENT_CONV, seedAnswered, seedParentWithTwoChildren, seedStranger, workerSends } from "./support/inbox";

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
  await expect(page.getByLabel("Your message")).toBeDisabled();
  await expect(page.getByText("Pick a profile first: a reply is filed on it.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Send a template" })).toHaveCount(0);
  await expectAccessible(page);
  // Opening the thread read it: nothing unread is left.
  expect((await backendState()).inbox[0]).toMatchObject({ unread_count: 0, selected_lead_id: null });

  // Staff pick Anaya: it shows on the message, and the thread says whom it is about.
  await page.getByRole("radio", { name: /Anaya Verma/ }).check();
  await page.getByRole("button", { name: "Use for new messages" }).click();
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
  await page.getByRole("button", { name: "Use for new messages" }).click();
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
  await page.getByRole("button", { name: "Use for earlier messages too" }).click();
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
  await page.getByRole("button", { name: "Use for new messages" }).click();
  await page.getByText("Change the profile").click();
  await page.getByRole("radio", { name: /Aarav Verma/ }).check();
  await page.getByRole("button", { name: "Use for earlier messages too" }).click();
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
  await page.getByRole("button", { name: "नए संदेशों के लिए यही" }).click();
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
  await page.getByRole("button", { name: "Use for new messages" }).click();
  await page.getByLabel("Note").fill("Call about the hostel");
  await page.getByRole("button", { name: "Schedule follow-up" }).click();
  await expect(page.getByRole("status")).toHaveText("Follow-up scheduled.");
  expect((await backendState()).tasks).toEqual([expect.objectContaining({ lead_id: AARAV, status: "open" })]);
});

test("an unknown number is read-only, and an administrator has no Inbox", async ({ page, browser }) => {
  await seedStranger();
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/inbox?filter=unknown");
  await page.getByRole("link", { name: "Unknown number", exact: true }).click();
  await expect(page.getByText("Nobody on file has this number. The message is kept for 7 days and cannot be answered here.").first()).toBeVisible();
  await expect(page.getByLabel("Your message")).toBeDisabled();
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
  await expect(page.getByText("Waiting for a reply")).toHaveCount(1);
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
      await page.getByRole("button").filter({ hasText: lang === "en" ? "Use for new messages" : "नए संदेशों के लिए यही" }).click();
      await expectAccessible(page);
      await shot(page, info.project.name, `thread-picked-${variant}`);
      await page.locator("details summary").first().click();
      await expectAccessible(page);
      await shot(page, info.project.name, `thread-change-${variant}`);
      await page.goto(`/staff/inbox/${OTHER_CONV}?lang=${lang}`);
      await expectAccessible(page);
      await shot(page, info.project.name, `thread-answered-${variant}`);
      await page.goto(`/staff/inbox/${PARENT_CONV}?lang=${lang}&error=window_closed`);
      await expectAccessible(page);
      await shot(page, info.project.name, `thread-refused-${variant}`);
      await page.goto(`/staff/inbox?lang=${lang}&filter=unknown`);
      await page.getByRole("link").filter({ hasText: lang === "en" ? "Unknown number" : "अनजान नंबर" }).first().click();
      await expectAccessible(page);
      await shot(page, info.project.name, `thread-unknown-${variant}`);
    });
  }
}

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
