import { readFile } from "node:fs/promises";
import { verhoeffCheckDigit } from "@newage/core/aadhaar";
import { expect, test, type Page } from "@playwright/test";
import { confirmWithCode, passAgeGate, sendDetails } from "./support/enquiry";
import { resetBackend, signInAndEnrol } from "./support/helpers";
import { expectFits, lookEverywhere, lookWhenShooting, shot } from "./support/look";

test.beforeEach(resetBackend);

// R1-M13: the Breach Register. The DPO opens an incident, watches the five clocks (the college 2 hours, CERT-In 6, the Board's first intimation and the people affected
// "without delay", the Board's report 72), writes the five things a notice says, picks the people affected, sends the bulk notice and downloads the incident pack.
// The database behind the pages is the fake of e2e/support (it mirrors what the pgTAP files prove); the rules themselves are proven there.
const istInput = (hoursAgo: number): string => new Date(Date.now() + 330 * 60_000 - hoursAgo * 3_600_000).toISOString().slice(0, 16);

async function openBreach(page: Page, o: { hoursAgo?: number; nature?: string; drill?: boolean } = {}): Promise<void> {
  await page.goto("/staff/breach");
  await page.getByLabel("When it was noticed (India time)").fill(istInput(o.hoursAgo ?? 0));
  await page.locator('textarea[name="nature"]').fill(o.nature ?? "A laptop holding an export of enquiries was lost.");
  await page.getByLabel("Contact details").check();
  await page.getByLabel("Names and identifiers").check();
  await page.getByLabel("People affected (best estimate)").fill("120");
  await page.getByLabel("Of them, under 18").fill("14");
  await page.getByLabel("What has been done to contain it").fill("Access for the laptop was revoked.");
  if (o.drill) await page.getByLabel("This is a drill").check();
  await page.getByRole("button", { name: "Open the breach" }).click();
  await expect(page).toHaveURL(/\/staff\/breach\/[0-9a-f-]{36}\?done=opened$/);
}

const clock = (page: Page, name: string) => page.getByTestId("clock").filter({ hasText: name });
const ITEMS = { what_happened: "A mailbox with enquiry details was exposed.", consequences: "Your name and phone may have been seen.", what_we_did: "We closed the mailbox and reset access.", what_to_do: "Be careful with calls from unknown numbers.", contact: "dpo@newage.test" };

test("the DPO opens a breach and the five clocks run from the moment it was noticed", async ({ page }, info) => {
  await signInAndEnrol(page, "dpo@college.test");
  await page.goto("/staff/breach");
  await expect(page.getByText("No incidents. Open one if a breach is suspected, or run a drill.")).toBeVisible();
  await expectFits(page);
  await shot(page, info, "breach-empty");

  await openBreach(page, { drill: true });
  await expect(page.getByText(/^Noticed /)).toBeVisible();
  await expect(page.getByText("Drill", { exact: true })).toBeVisible();
  await expect(page.getByText("The incident is open and the clocks are running.")).toBeVisible();
  await expect(page.getByTestId("clock")).toHaveCount(5);
  await expect(clock(page, "New Age tells the college")).toContainText("Within 2 hours, from the signed agreement");
  // What is next, at a glance, under the title: the nearest deadline with its time and span, then the duties that have no number.
  await expect(page.getByTestId("breach-next")).toHaveText(/^Next: New Age tells the college, due .*, (1 h \d+ min|2 h) left\. Also owed without delay: Data Protection Board, first intimation, The people affected\.$/);
  // A drill's notice goes for real, so it takes a list of test enquiries and never every live profile.
  await expect(page.getByText("Drill: the notice goes for real to every enquiry listed here. List test enquiries only.")).toBeVisible();
  await expect(page.getByLabel("Every live profile instead of a list")).toHaveCount(0);
  // The notice written, so the Send button and the drill's warning above it are in the picture.
  for (const [k, v] of Object.entries(ITEMS)) await page.locator(`textarea[name="en_${k}"]`).fill(v);
  await page.getByRole("button", { name: "Save the notice" }).click();
  await expect(page.getByText("The notice is saved.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send to everyone not yet told" })).toBeVisible();
  await lookWhenShooting(page, info, "breach-drill");
  await expect(clock(page, "CERT-In")).toContainText("Within 6 hours");
  await expect(clock(page, "Data Protection Board, detailed report")).toContainText("Within 72 hours");
  for (const name of ["Data Protection Board, first intimation", "The people affected"]) {
    await expect(clock(page, name)).toContainText("Without delay. The Rules give no number.");
    await expect(clock(page, name)).toContainText("Not yet sent");
    await expect(clock(page, name).getByText("Without delay", { exact: true })).toBeVisible();
  }
  await expect(clock(page, "New Age tells the college")).toContainText(/Open\. 1 h \d+ min left|Open\. 2 h left/);

  // The college is told by phone, and its clock stops in time.
  const college = clock(page, "New Age tells the college");
  await college.getByText("Record that it was sent").click();
  await college.getByLabel("How").selectOption("phone");
  await college.getByRole("button", { name: "Record: New Age tells the college" }).click();
  await expect(page.getByText("Recorded.")).toBeVisible();
  await expect(clock(page, "New Age tells the college")).toContainText("Sent in time");
  await expect(clock(page, "New Age tells the college")).toContainText(/Sent .*, \d+ min after it was noticed/);
  await expect(page.getByTestId("notice-log")).toContainText("New Age tells the college, Phone");
  await expect(page.getByTestId("notice-log")).not.toContainText("people");
  // The college is done: the line moves on to CERT-In.
  await expect(page.getByTestId("breach-next")).toContainText("Next: CERT-In, due");
  await expectFits(page);
  await shot(page, info, "breach-clocks");
});

test("a breach noticed eight hours ago shows the college and CERT-In overdue, in words, with the page not turned red", async ({ page }, info) => {
  await signInAndEnrol(page, "dpo@college.test");
  await openBreach(page, { hoursAgo: 8 });
  await expect(clock(page, "New Age tells the college")).toContainText("Overdue");
  await expect(clock(page, "CERT-In")).toContainText("Overdue");
  const late = /^Late: New Age tells the college, 6 h( \d+ min)? over; CERT-In, 2 h( \d+ min)? over\. Also owed without delay: /;
  await expect(page.getByTestId("breach-next")).toContainText(late);
  await expect(clock(page, "Data Protection Board, detailed report")).toContainText("Open");
  await expect(clock(page, "CERT-In")).toContainText("late");
  await shot(page, info, "breach-overdue");
  // The list says the nearest thing that needs doing.
  await page.goto("/staff/breach");
  await expect(page.getByRole("link", { name: /BR-\d{2}-0001/ })).toBeVisible();
  await expect(page.getByTestId("breach-next")).toContainText(late);
  await expect(page.getByText("120 people affected, 14 under 18")).toBeVisible();
  await expectFits(page);
  await shot(page, info, "breach-list");
});

test("the five items, the people affected, the bulk notice and the incident pack", async ({ page, browser }, info) => {
  await signInAndEnrol(page, "dpo@college.test");
  await openBreach(page);
  const pageUrl = page.url().replace(/\?.*$/, "");

  // The five items are written once, in English, and Hindi when there is one.
  for (const [k, v] of Object.entries(ITEMS)) await page.locator(`textarea[name="en_${k}"]`).fill(v);
  await page.locator('textarea[name="en_what_happened"]').fill("A mailbox\nwith enquiry details was exposed.");
  await page.getByRole("button", { name: "Save the notice" }).click();
  await expect(page).toHaveURL(/\?done=notice$/);
  await expect(page.getByText("The notice is saved.")).toBeVisible();
  await expect(page.locator('textarea[name="en_what_happened"]')).toHaveValue(ITEMS.what_happened);
  // Each of the ten fields is a box that holds a full 200 characters, not a one-line input that clips it.
  await expect(page.locator('textarea[name$="_what_happened"], textarea[name$="_consequences"], textarea[name$="_what_we_did"], textarea[name$="_what_to_do"], textarea[name$="_contact"]')).toHaveCount(10);
  await page.locator('textarea[name="en_consequences"]').fill("x".repeat(200));
  await expect(page.locator('textarea[name="en_consequences"]')).toHaveAttribute("maxlength", "200");
  await expect(page.getByText("The words around these five are a placeholder of ours, not yet confirmed by the college's lawyer. The administrator can change them in Setup, Templates.")).toBeVisible();
  await page.locator('textarea[name="en_consequences"]').fill(ITEMS.consequences);
  await shot(page, info, "breach-notice-items");
  // A full 200 characters, saved and read back, in the box a person edits it in.
  const long = "Your name, your phone number and the programme you asked about may have been seen by someone who should not have seen them, so watch for calls or messages that use them.";
  expect(long.length).toBeLessThanOrEqual(200);
  await page.locator('textarea[name="en_consequences"]').fill(long);
  // The whole text shows: the box is as tall as what is written in it, with nothing left behind a scroll.
  const box = page.locator('textarea[name="en_consequences"]');
  expect(await box.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  await page.getByRole("button", { name: "Save the notice" }).click();
  await expect(page.getByText("The notice is saved.")).toBeVisible();
  await expect(page.locator('textarea[name="en_consequences"]')).toHaveValue(long);
  await lookWhenShooting(page, info, "breach-notice-long");
  await page.locator('textarea[name="en_consequences"]').fill(ITEMS.consequences);
  await page.getByRole("button", { name: "Save the notice" }).click();
  await expect(page.getByText("The notice is saved.")).toBeVisible();

  // A text that holds an Aadhaar number is sent back; the product never keeps one.
  const number = "23456789012" + verhoeffCheckDigit("23456789012");
  await page.locator('textarea[name="en_contact"]').fill(`Call ${number.slice(0, 4)} ${number.slice(4, 8)} ${number.slice(8)}`);
  await page.getByRole("button", { name: "Save the notice" }).click();
  await expect(page).toHaveURL(/error=has_aadhaar/);
  await expect(page.getByText("That text holds an Aadhaar number. Take it out: the product never keeps one.")).toBeVisible();

  // The people affected, by enquiry reference.
  await page.goto(pageUrl);
  await page.getByLabel("Enquiry references, one a line").fill("NA-26-000001\nNA-26-000002");
  await page.getByRole("button", { name: "Add to the incident" }).click();
  await expect(page.getByText("The people are added.")).toBeVisible();
  await expect(page.getByText("Told 0, Waiting 2, Under 18 0")).toBeVisible();

  // The bulk notice: two people are told; neither has an email on the profile, so the banner carries it and the SMS text waits for its DLT registration.
  await page.getByRole("button", { name: "Send to everyone not yet told" }).click();
  await expect(page.getByText("The notice is queued.")).toBeVisible();
  await expect(page.getByText("2 told this time: 0 by email, 0 by SMS, 2 on their page only. 0 could not be told.")).toBeVisible();
  // The two texts that wait for the SMS registration are a line of their own, not a count of people who could not be told.
  await expect(page.getByText("2 text messages wait for the SMS registration.")).toBeVisible();
  await expect(page.getByText("Someone has already been told, so these can no longer be changed.")).toBeVisible();
  // Frozen, the five are read-only text, in full, not greyed-out boxes.
  await expect(page.locator('textarea[name="en_what_happened"]')).toHaveCount(0);
  await expect(page.getByTestId("notice-readonly").first()).toContainText(ITEMS.what_happened);
  await expect(page.getByTestId("notice-readonly").first()).toContainText(ITEMS.contact);
  await expect(page.getByTestId("notice-log")).toContainText("The people affected, Bulk notice, 2 people");
  await expect(clock(page, "The people affected")).toContainText("Sent");
  await expectFits(page);
  await shot(page, info, "breach-after-send");
  await lookWhenShooting(page, info, "breach-sent-frozen");

  // The pack is a text file that names no one, and its download is in the audit log.
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download the pack" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^incident-BR-\d{2}-0001\.txt$/);
  const text = await readFile((await file.path()) as string, "utf8");
  expect(text).toContain("A laptop holding an export of enquiries was lost.");
  expect(text).toContain("CERT-In");
  expect(text).not.toContain("NA-26-000001");
  await page.goto("/staff/audit?kind=breach_pack");
  await expect(page.getByTestId("audit-row")).toHaveCount(1);
  await expect(page.getByTestId("audit-row")).toContainText("Incident pack");

  // Nobody but the DPO may open it.
  const other = await browser.newContext({ baseURL: info.project.use.baseURL, viewport: info.project.use.viewport ?? undefined });
  const ravi = await other.newPage();
  await signInAndEnrol(ravi, "ravi@college.test");
  await ravi.goto("/staff/breach");
  await expect(ravi.getByText("Your role does not allow this.")).toBeVisible();
  await ravi.goto(pageUrl);
  await expect(ravi.getByText("Your role does not allow this.").or(ravi.getByText("Not found."))).toBeVisible();
  await other.close();
});

test("a person told about a breach sees the notice on their own page", async ({ page, browser, context }, info) => {
  await page.goto("/programmes/bsc-physics");
  await page.getByRole("link", { name: "Enquire about this programme" }).click();
  await passAgeGate(page);
  await sendDetails(page, { first: "Priya", last: "Nair", contact: "98765 43210", ticks: ["Contact me about my enquiry"] });
  await confirmWithCode(page);
  await expect(page).toHaveURL(/\/account\?done=1$/);
  const ref = ((await page.getByTestId("enquiry-ref").textContent()) ?? "").trim();
  expect(ref).toMatch(/^NA-\d{2}-\d{6}$/);
  await expect(page.getByTestId("breach-banner")).toHaveCount(0);

  const staff = await browser.newContext({ baseURL: info.project.use.baseURL, viewport: info.project.use.viewport ?? undefined });
  const dpo = await staff.newPage();
  await signInAndEnrol(dpo, "dpo@college.test");
  await openBreach(dpo);
  for (const [k, v] of Object.entries(ITEMS)) await dpo.locator(`textarea[name="en_${k}"]`).fill(v);
  await dpo.getByRole("button", { name: "Save the notice" }).click();
  await dpo.getByLabel("Enquiry references, one a line").fill(ref);
  await dpo.getByRole("button", { name: "Add to the incident" }).click();
  await dpo.getByRole("button", { name: "Send to everyone not yet told" }).click();
  await expect(dpo.getByText("1 told this time")).toBeVisible();
  await staff.close();

  await page.goto("/account");
  const banner = page.getByTestId("breach-banner");
  await expect(banner).toContainText("A notice about your information");
  await expect(banner).toContainText(ITEMS.what_happened);
  await expect(banner).toContainText(ITEMS.contact);
  // Written for the person, not for staff, and dated in the margin.
  for (const label of ["What happened", "What this may mean for you", "What we have done", "What you can do", "Who to contact"]) await expect(banner.getByText(label, { exact: true })).toBeVisible();
  await expect(banner).toContainText(/\d{1,2} [A-Z][a-z]{2}/);
  await expect(banner).toContainText("From the college.");
  await expect(banner).toContainText("About the enquiry for ");
  await expectFits(page);
  await shot(page, info, "portal-breach-banner");
  await lookWhenShooting(page, info, "portal-breach-banner");
  await context.clearCookies();
});

test("the breach register reads in light and dark, English and Hindi", async ({ page }, info) => {
  await signInAndEnrol(page, "dpo@college.test");
  await openBreach(page);
  await lookEverywhere(page, info, "breach-incident");
  await page.goto("/staff/breach");
  await lookEverywhere(page, info, "breach-list");
});
