// R3-M4: Campaigns. The executive drafts from a saved view and sees the count fall; the manager tests, sends, schedules and stops.
// No campaign page holds a name, a number or an enquiry reference of a person.
import { expect, test, type Page } from "@playwright/test";
import { campaignsState, seedCampaigns } from "./support/campaigns";
import { APP, OFF_APP } from "./support/env";
import { backendState, expectAccessible, resetBackend, signInAndEnrol } from "./support/helpers";
import { expectFits, lookWhenShooting } from "./support/look";
import { addMessageLine, addSend } from "./support/messaging";

test.beforeEach(resetBackend);

const LIST = "/staff/campaigns";
const ASHA = "00000000-0000-4000-8000-000000000001";
const DAY = 86_400_000;
const phone = (page: Page) => (page.viewportSize()?.width ?? 0) < 1024;

const as = async (page: Page, who: string): Promise<void> => {
  await page.context().clearCookies();
  await signInAndEnrol(page, `${who}@college.test`);
};
const open = async (page: Page, name: string): Promise<void> => {
  await page.goto(LIST);
  await page.getByRole("link", { name }).click();
  await expect(page).toHaveURL(new RegExp(`${LIST}/[0-9a-f-]{36}$`));
};
const table = (page: Page) => page.locator("main table tbody tr").evaluateAll((rows) => rows.map((r) => [...r.children].map((c) => (c.textContent ?? "").trim())));
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 2, name, exact: true });
const draft = async (page: Page, name: string): Promise<string> => {
  await page.goto(`${LIST}/new`);
  await page.getByLabel("Campaign name").fill(name);
  await page.getByLabel("Saved view").selectOption({ label: "Kerala enquiries" });
  await page.getByLabel("Message", { exact: true }).selectOption({ label: "Open day news, SMS, English" });
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("status")).toHaveText("Draft saved.");
  return new URL(page.url()).pathname.split("/").pop()!;
};
// An India date, days from the instant given, with the time typed. The clock is read once by the caller.
const istDay = (from: number, days: number): string => new Date(from + days * DAY + 330 * 60_000).toISOString().slice(0, 10);

// A closed choice box shows its option on one line: the words must fit between its padding and the arrow.
async function expectChoicesFit(page: Page): Promise<void> {
  const cut = await page.locator("main select").evaluateAll((all) =>
    all.flatMap((el) => {
      const s = el as HTMLSelectElement;
      const cs = getComputedStyle(s);
      const ctx = document.createElement("canvas").getContext("2d")!;
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const room = s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 24;
      return [...s.options].map((o) => o.text).filter((text) => ctx.measureText(text).width > room);
    }),
  );
  expect(cut, "choices cut off").toEqual([]);
}

const dayMonth = (at: Date): string => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }).format(at);

// Nothing of a person is anywhere on the page: no name, number or enquiry reference of the fake leads.
async function holdsNobody(page: Page, where: string): Promise<void> {
  const { leads } = await backendState();
  const html = await page.content();
  const shown = (await page.locator("main").textContent()) ?? "";
  for (const l of leads) {
    for (const secret of [l.enquiry_ref, l.phone_masked, `${l.first_name} ${l.last_name ?? ""}`.trim()]) expect(html, `${where}: ${secret}`).not.toContain(secret);
    for (const word of [l.first_name, l.last_name]) if (word) expect(shown, `${where}: ${word}`).not.toMatch(new RegExp(`(?<![A-Za-z])${word}(?![A-Za-z])`));
  }
}

test("the executive drafts from a saved view, sees the count fall, and has no way to send", async ({ page }, info) => {
  await seedCampaigns("base");
  await as(page, "executive");
  if (phone(page)) {
    const bar = page.getByRole("navigation", { name: "Sections" });
    await expect(bar.getByRole("link")).toHaveText(["Messages", "Leads", "Campaigns", "Templates", "Imports"]);
    for (const label of await bar.locator("a span.truncate").all()) expect(await label.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await bar.getByRole("link", { name: "Campaigns" }).click();
  } else {
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Campaigns" }).click();
  }
  await expect(page).toHaveURL(new RegExp(`${LIST}$`));
  await expect(page.getByText("No campaign yet.")).toBeVisible();
  await expectFits(page);
  await lookWhenShooting(page, info, "campaigns-empty");

  await page.goto(`${LIST}/new`);
  await expectFits(page);
  await lookWhenShooting(page, info, "campaigns-new");
  const id = await draft(page, "Open day for Kerala");
  expect(await table(page)).toEqual([
    ["In the saved view", "", "7"],
    ["Under 18, or no date of birth", "1", "6"],
    ["No consent for SMS marketing", "1", "5"],
    ["Same number or address as one already counted", "1", "4"],
    ["Audience", "", "4"],
  ]);
  await expect(page.getByText("Saved view: Kerala enquiries")).toBeVisible();
  await expect(page.locator("[data-filters]")).toHaveText("State: Kerala");
  await expect(page.getByText("Numbers on the do-not-disturb register are checked as each message leaves, so fewer may go.")).toBeVisible();
  await expect(page.getByText("Open day news at the college. Ref [reference] Stop: [withdraw link]")).toBeVisible();
  await expect(page.getByText("A marketing manager sends it.")).toBeVisible();
  for (const name of ["Send a test", "Send"]) await expect(heading(page, name)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Send|Stop/ })).toHaveCount(0);
  await expect(page.getByLabel("Enquiry reference")).toHaveCount(0);
  await expectFits(page);
  await holdsNobody(page, "executive draft");
  await lookWhenShooting(page, info, "campaigns-draft-executive");

  for (const lang of ["hi", "en"]) {
    await page.goto(`${LIST}/${id}?lang=${lang}`);
    await expectChoicesFit(page);
  }

  // A post made by hand is refused by the database and written to the audit log.
  const seen = await page.locator('input[name="seen"]').first().inputValue();
  for (const form of [{ intent: "send", id, seen, confirm: "1" }, { intent: "test", id, seen, ref: "NA-26-000001" }, { intent: "stop", id }] as Record<string, string>[]) {
    const res = await page.request.post(`${LIST}/action`, { form, headers: { origin: APP }, maxRedirects: 0 });
    expect(res.headers()["location"], form.intent).toBe(`${APP}${LIST}/${id}?error=cannot_send`);
  }
  await page.goto(`${LIST}/${id}?error=cannot_send`);
  await expect(page.getByRole("status")).toHaveText("Only a marketing manager sends, tests or stops a campaign.");
  expect((await campaignsState())[0]).toMatchObject({ state: "draft" });
  expect((await backendState()).audit.filter((a) => a.table === "campaigns" && a.action === "access_denied")).toHaveLength(3);

  // The change form keeps the copy of the view unless another is picked.
  await expect(page.getByLabel("Saved view")).toHaveValue("");
  await page.getByLabel("Campaign name").fill("Open day in Kerala");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Draft saved.");
  await expect(page.getByRole("heading", { level: 1 }).first()).toContainText("Open day in Kerala");
  expect((await campaignsState())[0]).toMatchObject({ view_name: "Kerala enquiries", filters: { state: "Kerala" } });
});

test("the manager tests, schedules, stops, and sends now", async ({ page }, info) => {
  const now = Date.now();
  await seedCampaigns("base");
  await as(page, "marketing");
  const id = await draft(page, "Open day for Kerala");
  await expect(page.getByRole("button", { name: "Send to 4 people" })).toBeVisible();
  await expect(page.getByText("Messages leave between 9 am and 9 pm India time, after all other messages.")).toBeVisible();
  await expect(page.getByText("A marketing manager sends it.")).toHaveCount(0);
  await expectFits(page);
  await lookWhenShooting(page, info, "campaigns-draft-manager");

  const ref = page.getByLabel("Enquiry reference");
  const sendTest = page.getByRole("button", { name: "Send a test" });
  await expect(ref).toHaveAccessibleDescription("The test goes to the person of this enquiry.");
  await ref.fill("NA-26-999999");
  await sendTest.click();
  await expect(page.getByRole("status")).toHaveText("No enquiry has that reference.");
  await expect(ref).toHaveAttribute("aria-invalid", "true");
  await expect(ref).toHaveAccessibleDescription("No enquiry has that reference.");
  await expect(ref).toHaveValue("NA-26-999999");
  await expectFits(page);
  await lookWhenShooting(page, info, "campaigns-refusal");
  await ref.fill("NA-26-000006");
  await sendTest.click();
  await expect(page.getByRole("status")).toHaveText("Not sent to that enquiry: no consent on record.");
  await expect(ref).toHaveValue("");
  await holdsNobody(page, "refused test");
  await ref.fill("na-26-000001");
  await sendTest.click();
  await expect(page.getByRole("status")).toHaveText("The test is waiting to leave.");
  await expect(page.locator("[data-tests]")).toHaveText("Tests: 1 waiting, 0 sent");
  await ref.fill("NA-26-000001");
  await sendTest.click();
  await expect(page.getByRole("status")).toHaveText("A test to this enquiry is already waiting to leave.");
  await holdsNobody(page, "waiting test");

  // A time that has passed is refused and kept in its box.
  const send = page.getByRole("button", { name: "Send to 4 people" });
  await page.getByLabel("I have read the message and the audience").check();
  await page.getByLabel("Start time (optional, India time)").fill(`${istDay(now, -2)}T10:30`);
  await send.click();
  await expect(page.getByRole("status")).toHaveText("Pick a start time between now and 90 days from now.");
  await expect(page.getByLabel("Start time (optional, India time)")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("Start time (optional, India time)")).toHaveValue(`${istDay(now, -2)}T10:30`);
  await lookWhenShooting(page, info, "campaigns-bad-time");
  // The box is not ticked for the person.
  await expect(page.getByLabel("I have read the message and the audience")).not.toBeChecked();
  await send.click();
  await expect(page).toHaveURL(new RegExp("error=bad_time"));

  const day = istDay(now, 2);
  await page.getByLabel("Start time (optional, India time)").fill(`${day}T10:30`);
  await page.getByLabel("I have read the message and the audience").check();
  await send.click();
  await expect(page.getByRole("status")).toHaveText("The campaign is scheduled.");
  const shownDay = dayMonth(new Date(`${day}T10:30:00+05:30`));
  await expect(page.locator("[data-state]")).toHaveText(`Scheduled for ${shownDay}, 10:30 am`);
  expect((await campaignsState())[0]).toMatchObject({ state: "sent", scheduled_at: new Date(`${day}T10:30:00+05:30`).toISOString() });
  const scheduledBy = page.getByText(new RegExp(`^Scheduled by Mira Marketing on .+, to start on ${shownDay}, 10:30\\sam\\.$`));
  await expect(scheduledBy).toBeVisible();
  await expect(page.getByText(/^Sent by /)).toHaveCount(0);
  // It has not started, so nothing says when messages leave.
  await expect(page.getByText(/^Messages leave between/)).toHaveCount(0);
  await expect(page.getByText("Messages that have not left will not be sent. What has gone cannot be called back. A stopped campaign cannot be started again.")).toBeVisible();
  await expect(page.getByText("Not measured yet")).toHaveCount(2);
  await expect(page.getByText("The enquiry form does not record the campaign a person came from, and clicks are not measured.")).toBeVisible();
  await expectFits(page);
  await holdsNobody(page, "scheduled");
  await lookWhenShooting(page, info, "campaigns-scheduled");

  await page.getByRole("button", { name: "Stop this campaign" }).click();
  await expect(page.getByRole("status")).toHaveText("The campaign is stopped.");
  await expect(page.locator("[data-state]")).toHaveText("Stopped");
  await expect(page.getByText(/^Stopped by Mira Marketing on .+\.$/)).toBeVisible();
  await expect(scheduledBy).toBeVisible();
  await expect(page.locator('[data-why="not_sent"] li')).toHaveText(["The campaign was stopped: 4"]);
  await expect(page.locator('[data-why="failed"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Stop this campaign" })).toHaveCount(0);
  // Stopping it again is refused with a sentence.
  const again = await page.request.post(`${LIST}/action`, { form: { intent: "stop", id }, headers: { origin: APP }, maxRedirects: 0 });
  expect(again.headers()["location"]).toBe(`${APP}${LIST}/${id}?error=bad_state`);

  await draft(page, "Open day again");
  await page.getByLabel("I have read the message and the audience").check();
  await page.getByRole("button", { name: "Send to 4 people" }).click();
  await expect(page.getByRole("status")).toHaveText("The campaign is waiting to leave.");
  await expect(page.locator("[data-state]")).toHaveText("4 waiting to leave");
  await expect(page.getByText("Messages leave between 9 am and 9 pm India time, after all other messages.")).toBeVisible();
  await expect(page.getByText(/^Sent by Mira Marketing on /)).toBeVisible();
  await expect(page.getByText(/^Scheduled by /)).toHaveCount(0);
  await page.goto(LIST);
  await expect(page.locator("main li").first()).toContainText("4 waiting to leave");
  await expect(page.locator("main li").first()).toContainText("Audience 4");
  await expect(page.locator("main li").nth(1)).toContainText("Stopped");
  await expectFits(page);
});

test("every state is shown, and no campaign page holds a person's name, number or reference", async ({ page }, info) => {
  const now = new Date();
  await seedCampaigns("states", now.toISOString());
  await as(page, "marketing");
  await page.goto(LIST);
  const rows = page.locator("main li");
  await expect(rows).toHaveCount(11);
  for (const [name, state] of [["Open day for Kerala", "Draft"], ["Scholarship news", "Finished"], ["No register yet", "Finished"], ["One person", "Finished"], ["Counselling week", "120 waiting to leave"], ["Hostel visit day", "Scheduled for "], ["Fee waiver", "Stopped"]]) {
    await expect(rows.filter({ hasText: name! })).toContainText(state!);
  }
  await expect(rows.filter({ hasText: "Scholarship news" })).toContainText("Delivered 460");
  // A sent one shows the day it was sent and who sent it; a draft, the day it was drafted and who drafted it.
  const hoursAgo = (h: number) => dayMonth(new Date(now.getTime() - h * 3600_000));
  await expect(rows.filter({ hasText: "Scholarship news" })).toContainText(`${hoursAgo(50)}Mira Marketing`);
  await expect(rows.filter({ hasText: "Open day for Kerala" })).toContainText(`${hoursAgo(1)}Esha Executive`);
  await expectFits(page);
  await holdsNobody(page, "list");
  await lookWhenShooting(page, info, "campaigns-list");

  await open(page, "Open day for Kerala");
  expect((await table(page)).at(-1)).toEqual(["Audience", "", "495"]);
  expect((await table(page))[1]).toEqual(["Under 18, or no date of birth", "210", "1,030"]);
  await expect(page.getByRole("button", { name: "Send to 495 people" })).toBeVisible();
  await expect(page.getByText(/do-not-disturb/)).toBeVisible();
  await holdsNobody(page, "big draft");
  await lookWhenShooting(page, info, "campaigns-draft-counts");

  await open(page, "Nobody to send to");
  await expect(page.getByText("Nobody in this view can be sent this message.")).toBeVisible();
  await expect(page.getByText(/do-not-disturb/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Send to/ })).toHaveCount(0);
  await expectFits(page);
  await holdsNobody(page, "nobody");
  await lookWhenShooting(page, info, "campaigns-draft-nobody");

  await open(page, "The whole college");
  await expect(page.getByText("This view holds too many people to count. Choose a narrower view.")).toBeVisible();
  await expect(page.locator("main table")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Send to/ })).toHaveCount(0);
  await expectFits(page);
  await holdsNobody(page, "too many");
  await lookWhenShooting(page, info, "campaigns-draft-toomany");

  await open(page, "Last year offer");
  await expect(page.getByRole("status")).toHaveText("The message is switched off or gone. Choose another.");
  await expect(page.locator("main table")).toHaveCount(0);
  for (const name of ["Send a test", "Send"]) await expect(heading(page, name)).toHaveCount(0);
  await expect(heading(page, "Change this draft")).toBeVisible();
  await expectFits(page);
  await holdsNobody(page, "unusable text");
  await lookWhenShooting(page, info, "campaigns-draft-unusable");

  await open(page, "Scholarship news");
  await expect(page.locator("[data-state]")).toHaveText("Finished");
  const main = page.locator("main");
  await expect(main).toContainText("96% of sent");
  // Two lists, each adding up to its own figure: the 15 of the 495 that did not go, and the 12 that failed.
  await expect(page.locator('[data-why="not_sent"] li')).toHaveText(["The number is on the do-not-disturb register: 9", "No consent on record: 6"]);
  await expect(page.locator('[data-why="failed"] li')).toHaveText(["The operator refused the text: 8", "It was not confirmed as sent: 4"]);
  await expect(heading(page, "Why messages failed")).toBeVisible();
  const total = async (which: string) => (await page.locator(`[data-why="${which}"] li`).allTextContents()).reduce((sum, line) => sum + Number(line.split(": ").pop()), 0);
  expect(await total("not_sent")).toBe(495 - 480);
  expect(await total("failed")).toBe(12);
  // The labels of the figures line up, also where the same font is drawn wider: on Linux "Not measured yet" is 4 px wider than on Windows.
  const edges = () => page.locator("main dl dt").evaluateAll((all) => [...new Set(all.map((el) => Math.round(el.getBoundingClientRect().x)))]);
  expect(await edges()).toHaveLength(1);
  const values = (spacing: string) => page.locator("main dl dd").evaluateAll((all, px) => all.forEach((el) => ((el as HTMLElement).style.letterSpacing = px)), spacing);
  await values("1px");
  expect(await edges(), "with wider text").toHaveLength(1);
  await values("");
  await expect(page.getByText(/^Sent by Mira Marketing on /)).toBeVisible();
  await expect(page.getByText(/^Messages leave between/)).toHaveCount(0);
  await expect(heading(page, "Left out of the audience")).toBeVisible();
  expect((await table(page))[0]).toEqual(["In the saved view", "", "1,240"]);
  await expect(page.getByRole("button", { name: "Stop this campaign" })).toHaveCount(0);
  await expect(main).not.toContainText(/dlt_rejected|lease_expired|no_opt_in/);
  await expectFits(page);
  await holdsNobody(page, "sent");
  await lookWhenShooting(page, info, "campaigns-sent");

  for (const [name, shot] of [["Counselling week", "campaigns-leaving"], ["Fee waiver", "campaigns-stopped"]] as const) {
    await open(page, name);
    await expectFits(page);
    await holdsNobody(page, name);
    await lookWhenShooting(page, info, shot);
  }
  // How many had left is the Sent figure, never a sentence about the past: the figure goes down when somebody is erased.
  await expect(page.getByText(/^Stopped by Mira Marketing on .+\.$/)).toBeVisible();
  await expect(page.locator("main")).not.toContainText("had left");
  await expect(page.locator("main dl").first()).toContainText("200");
  // Pressed for later: one line says so, before the start and after it.
  for (const name of ["Hostel visit day", "Early reminder"]) {
    await open(page, name);
    await expect(page.getByText(/^Scheduled by Mira Marketing on .+, to start on .+\.$/), name).toBeVisible();
    await expect(page.getByText(/^Sent by /), name).toHaveCount(0);
  }
  await expect(page.locator("[data-state]")).toHaveText("Finished");
  // No count of sent messages is no proof that nothing was sent: the page does not say so, and shows the reasons where there are any.
  for (const [name, why] of [["No register yet", 1], ["One person", 0]] as const) {
    await open(page, name);
    await expect(page.locator("[data-state]"), name).toHaveText("Finished");
    await expect(page.locator("main"), name).not.toContainText("Nothing sent");
    await expect(page.locator('[data-why="not_sent"] li'), name).toHaveCount(why);
  }

  // The executive sees the same figures and no way to stop.
  await as(page, "executive");
  await open(page, "Counselling week");
  await expect(page.getByRole("button", { name: "Stop this campaign" })).toHaveCount(0);
  await expectAccessible(page);

  // Hindi: the same answers in the person's language, never English words or a code.
  await open(page, "Open day for Kerala");
  await page.goto(`${page.url()}?lang=hi`);
  await expect(page.getByRole("heading", { level: 2, name: "पाने वाले" })).toBeVisible();
  expect((await table(page))[0]![0]).toBe("सहेजे हुए व्यू में");
  await expect(page.locator("main")).not.toContainText("Under 18");
  await holdsNobody(page, "Hindi draft");
});

test("a change made meanwhile is said, what was typed comes back, and an address that names nothing is not found", async ({ page }) => {
  await seedCampaigns("base");
  await as(page, "marketing");
  await page.goto(`${LIST}/new`);
  await page.getByLabel("Campaign name").fill("   ");
  await page.getByLabel("Saved view").selectOption({ label: "Kerala enquiries" });
  await page.getByLabel("Message", { exact: true }).selectOption({ label: "Open day news, SMS, English" });
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByLabel("Campaign name")).toHaveAccessibleDescription("Give a name of 1 to 80 characters.");
  await expect(page.getByLabel("Message", { exact: true }).locator("option:checked")).toHaveText("Open day news, SMS, English");

  const id = await draft(page, "Open day");
  const seen = await page.locator('input[name="seen"]').first().inputValue();
  const template = await page.getByLabel("Message", { exact: true }).inputValue();
  await page.request.post(`${LIST}/action`, { form: { intent: "save", id, seen, name: "Renamed elsewhere", view_id: "", template_id: template }, headers: { origin: APP }, maxRedirects: 0 });
  await page.getByLabel("I have read the message and the audience").check();
  await page.getByRole("button", { name: "Send to 4 people" }).click();
  await expect(page.getByRole("status")).toHaveText("Somebody changed the campaign or its message. Read it again, then try once more.");
  expect((await campaignsState())[0]).toMatchObject({ state: "draft", name: "Renamed elsewhere" });

  const missing = await page.goto(`${LIST}/00000000-0000-4000-8000-000000000999`);
  expect(missing!.status()).toBe(404);
});

// A campaign is sent only once: while nothing can leave, the page says so and offers no form, and a post made by hand queues nothing.
test.describe("sending is not switched on", () => {
  test.use({ baseURL: OFF_APP });
  test("a campaign can be drafted and not sent", async ({ page }, info) => {
    await seedCampaigns("base");
    await as(page, "marketing");
    const id = await draft(page, "Open day for Kerala");
    await expect(page.getByText("Sending is not switched on yet, so nothing can be sent.")).toBeVisible();
    expect((await table(page)).at(-1)).toEqual(["Audience", "", "4"]);
    await expect(heading(page, "Send a test")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Send/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save changes" })).toBeVisible();
    await expectFits(page);
    await expectAccessible(page);
    await lookWhenShooting(page, info, "campaigns-draft-off");
    const seen = await page.locator('input[name="seen"]').first().inputValue();
    for (const form of [{ intent: "send", id, seen, confirm: "1" }, { intent: "test", id, seen, ref: "NA-26-000001" }] as Record<string, string>[]) {
      const res = await page.request.post(`${OFF_APP}${LIST}/action`, { form, headers: { origin: OFF_APP }, maxRedirects: 0 });
      expect(res.headers()["location"], form.intent).toBe(`${OFF_APP}${LIST}/${id}?error=sending_off`);
    }
    await page.goto(`${LIST}/${id}?error=sending_off`);
    await expect(page.getByRole("status")).toHaveText("Sending is not switched on yet, so nothing was sent.");
    expect((await campaignsState())[0]).toMatchObject({ state: "draft" });
  });
});

test("a counsellor has no menu item and is refused by the address", async ({ page }) => {
  await seedCampaigns("states");
  const [first] = await campaignsState();
  await as(page, "ravi");
  await expect(page.getByRole("link", { name: "Campaigns" })).toHaveCount(0);
  for (const path of [LIST, `${LIST}/new`, `${LIST}/${first!.id}`]) {
    await page.goto(path);
    await expect(page.getByRole("status"), path).toHaveText("Your role does not see campaigns.");
    await expect(page.locator("main table, main li, main form input[name=intent]"), path).toHaveCount(0);
  }
});

test("a campaign message and a stopped one read well on the lead's page", async ({ page }) => {
  await seedCampaigns("base");
  await addMessageLine({ lead: ASHA, kind: "sms", direction: "outbound", text: "Open day news at the college.", status: "sent", template: "Open day news", actor: "system" });
  await addSend({ lead: ASHA, template: "Open day news", status: "cancelled", code: "campaign_stopped" });
  await as(page, "ravi");
  await page.goto(`/staff/leads/${ASHA}`);
  await expect(page.getByText("SMS sent, Open day news, Sent")).toBeVisible();
  await expect(page.getByText("the system").first()).toBeVisible();
  await expect(page.getByText(/the campaign was stopped/)).toBeVisible();
});
