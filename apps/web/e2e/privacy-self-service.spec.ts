import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { withdrawLink } from "@newage/core/privacy";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { APP, SESSION_SECRET } from "./support/env";
import { confirmWithCode, passAgeGate, sendDetails } from "./support/enquiry";
import { advanceClock, backendState, expectAccessible, resetBackend, retireConsents, signInAndEnrol } from "./support/helpers";

test.beforeEach(resetBackend);

// R1-M12 acceptance (roadmap): a person withdraws marketing in one tap, from their own page and from a link in a message footer, and the
// DPO's figure "withdrawals not yet applied" is not claimed as 0 while there is no messaging queue to check; the DPO takes an erasure that
// the Director approves, and the profile is in no list.
// The database behind the pages is the fake of e2e/support (it mirrors what the pgTAP files prove); the rules themselves are proven there.

const NAME = { first: "Priya", last: "Nair" };
const WHATSAPP = "Send me updates on WhatsApp";
const EMAIL = "Send me updates by email";

// The adult enquiry, ending on the person's page with their reference.
async function enquire(page: Page): Promise<string> {
  await page.goto("/programmes/bsc-physics");
  await page.getByRole("link", { name: "Enquire about this programme" }).click();
  await passAgeGate(page);
  await sendDetails(page, { ...NAME, contact: "98765 43210", ticks: ["Contact me about my enquiry", WHATSAPP, EMAIL] });
  await expect(page).toHaveURL(/\/enquire\/verify$/);
  await confirmWithCode(page);
  await expect(page).toHaveURL(/\/account\?done=1$/);
  const ref = (await page.getByTestId("enquiry-ref").textContent()) ?? "";
  expect(ref).toMatch(/^NA-\d{2}-\d{6}$/);
  return ref;
}

// A screenshot of a state, for whoever judges the look (the auditor, never the builder): written to E2E_SHOTS_DIR when it is set.
async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
  const dir = process.env.E2E_SHOTS_DIR;
  if (dir) await page.screenshot({ path: join(dir, `${info.project.name}-${name}.png`), fullPage: true });
}

// Verdana is wider than the faces a phone or a build machine falls back to until the web font has arrived, so a label, a button or a
// margin note that fits here fits there (the same device as adult-enquiry.spec.ts). Every screen in this file is checked in it.
async function expectFits(page: Page): Promise<void> {
  const wide = await page.addStyleTag({ content: 'html { --font-sans: Verdana, "DejaVu Sans", sans-serif !important; }' });
  await expectAccessible(page);
  // Taken off again, so a screenshot after the check shows the page in its own font.
  await wide.evaluate((el) => (el as Element).remove());
}

// One page in light and dark, English and Hindi: clean, fitting the widest fallback font, and photographed.
async function visitAll(page: Page, info: TestInfo, path: string, name: string): Promise<void> {
  for (const scheme of ["light", "dark"] as const) {
    // Hindi first, so the language the page is left in (it is remembered) is English.
    for (const lang of ["hi", "en"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(`${path}${path.includes("?") ? "&" : "?"}lang=${lang}`, { waitUntil: "networkidle" });
      await expectFits(page);
      await shot(page, info, `${name}-${scheme}-${lang}`);
    }
  }
  // Left as it was found: light, English.
  await page.emulateMedia({ colorScheme: "light" });
}

const figure = (page: Page, label: string) => page.locator("dl > div", { has: page.getByText(label) }).locator("dd");

test("a person withdraws WhatsApp marketing in one tap on their Privacy and Consent page, and the DPO's figure for withdrawals not yet applied is measured against the queue", async ({ page, context }, info) => {
  test.setTimeout(180_000);
  await enquire(page);

  // The enquiry page links to Privacy and consent; the page shows what is held, what was agreed to, and the DPO's contact.
  await page.getByRole("link", { name: "Privacy and consent" }).click();
  await expect(page).toHaveURL(/\/account\/privacy$/);
  await expect(page.getByRole("heading", { level: 1, name: "Privacy and consent" })).toBeVisible();
  await expect(page.getByText(WHATSAPP)).toBeVisible();
  // Each marketing row says what taking it back stops, and so does the row for contact about the enquiry (the staff screens read it: counselling-withdrawal.spec).
  await expect(page.getByText("Taking this back stops only these messages. Everything else you agreed to stays as it is.")).toHaveCount(2);
  await expect(page.getByText("Taking this back stops our counsellors calling you about your enquiry.")).toHaveCount(1);
  // The Data Protection Officer's contact is once on the page, in its footer; the page itself says who to write to for what.
  await expect(page.getByTestId("dpo-contact")).toHaveCount(1);
  await expect(page.getByTestId("dpo-contact")).toContainText("Dr Meera Rao");
  await expect(page.getByTestId("dpo-contact").getByRole("link", { name: "dpo@newage.test" })).toHaveAttribute("href", "mailto:dpo@newage.test");
  // The sentence above the rows promises the stop and the record: Call and Reveal on the staff side refuse a person who took back the contact.
  await expect(page.getByText("Take back any of these in one tap. We stop what it covers and keep a record that you did.")).toBeVisible();
  // The page says who to write to: the Data Protection Officer, named in the footer.
  await expect(page.getByText("Write to the Data Protection Officer, named at the foot of this page, for anything about your data, or if you are not happy with an answer.")).toBeVisible();
  await expectFits(page);
  await shot(page, info, "portal-consents");

  // One tap: the button names what it withdraws, and nothing else changes.
  await page.getByRole("button", { name: `Withdraw consent for ${WHATSAPP}` }).click();
  await expect(page).toHaveURL(/\/account\/privacy\?withdraw=done$/);
  await expect(page.getByTestId("withdraw-note")).toHaveText("Done. That consent is withdrawn.");
  await expect(page.getByRole("button", { name: `Withdraw consent for ${WHATSAPP}` })).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Withdraw consent for ${EMAIL}` })).toBeVisible();
  await expectFits(page);
  await shot(page, info, "portal-withdrawn");
  const after = await backendState();
  expect(after.consents.filter((c) => c.purpose === "marketing_whatsapp").map((c) => `${c.kind}:${c.channel}`)).toEqual(["given:web_enquiry", "withdrawn:portal"]);
  expect(after.consents.filter((c) => c.purpose === "marketing_email").map((c) => c.kind)).toEqual(["given"]);

  // The person can ask for the file of what is held: a download, in plain text, with their own data only.
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download my data" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^newage-data-NA-\d{2}-\d{6}\.json$/);
  const file = JSON.parse(await readFile((await download.path()) ?? "", "utf8")) as { format: string; consents: { purpose: string; kind: string }[]; profiles: { first_name: string }[] };
  expect(file.format).toBe("newage-personal-data-v1");
  expect(file.profiles.map((p) => p.first_name)).toEqual([NAME.first]);
  expect(file.consents.some((c) => c.purpose === "marketing_whatsapp" && c.kind === "withdrawn")).toBe(true);

  // The DPO's figures: the withdrawal is counted. Whether one is still waiting to be applied is read from the messaging queue (nothing is
  // queued here), so that figure is a real zero with its target. The parent starts and the frozen profiles are counts too, and the first
  // says what it counts.
  await context.clearCookies();
  await signInAndEnrol(page, "dpo@college.test");
  await page.goto("/staff/privacy");
  await expect(page.getByRole("heading", { level: 1, name: "Consent and requests" })).toBeVisible();
  await expect(figure(page, "Withdrawals not yet applied")).toHaveText("0");
  await expect(page.locator("dl > div", { has: page.getByText("Withdrawals not yet applied") })).toContainText("Target 0");
  await expect(page.locator("dl > div", { has: page.getByText("Withdrawals not yet applied") })).not.toContainText("Not yet available");
  await expect(figure(page, "Parent starts not completed")).toHaveText("0");
  await expect(page.locator("dl > div", { has: page.getByText("Parent starts not completed") })).toContainText("Opened more than 7 days ago and not finished.");
  await expect(figure(page, "Profiles frozen by verified date of birth")).toHaveText("0");
  await expect(page.getByText("Not yet available")).toHaveCount(0);
  await expect(page.getByText("WhatsApp messages from the college:")).toBeVisible();
  await expectFits(page);
  await shot(page, info, "dpo-desk");
  // In Hindi the figure for the median says what it is the median of.
  await page.goto("/staff/privacy?lang=hi");
  await expect(page.getByText("बंद करने में लगे दिनों की माध्यिका")).toBeVisible();
  await page.goto("/staff/privacy?lang=en");
});

test("the one-tap link in a message footer stops marketing with no sign-in, only for the purpose it names, and a changed link does nothing", async ({ page, context }, info) => {
  test.setTimeout(180_000);
  const ref = await enquire(page);
  await context.clearCookies();

  // A link as a message footer carries it. Opening it shows one question; it changes nothing until the button is pressed.
  const link = withdrawLink({ baseUrl: APP, secret: SESSION_SECRET, enquiryRef: ref, purpose: "marketing_email" });
  await page.goto(link);
  await expect(page.getByRole("heading", { level: 1, name: "Stop these messages" })).toBeVisible();
  await expect(page.getByText("You are about to withdraw your consent to marketing emails from the college. Only these stop; anything else you agreed to stays as it is. We keep a record that you asked.")).toBeVisible();
  await expect(page.getByText("You can change your mind from your page at any time.")).toHaveCount(0);
  await expect(page.getByTestId("dpo-contact")).toHaveCount(1);
  expect((await backendState()).consents.filter((c) => c.kind === "withdrawn")).toEqual([]);
  await expect(page.getByTestId("dpo-contact")).toContainText("Dr Meera Rao");
  await expectFits(page);
  await shot(page, info, "withdraw-link");

  await page.getByRole("button", { name: "Yes, stop them" }).click();
  await expect(page).toHaveURL(/\/privacy\/withdraw\?.*status=withdrawn/);
  await expect(page.getByTestId("withdraw-result")).toContainText("We have stopped marketing emails from the college.");
  await expectFits(page);
  await shot(page, info, "withdraw-link-done");
  const state = await backendState();
  expect(state.consents.filter((c) => c.kind === "withdrawn").map((c) => `${c.purpose}:${c.channel}`)).toEqual(["marketing_email:link"]);
  // The other consents are untouched, and the withdrawal is in the audit log.
  expect(state.consents.filter((c) => c.purpose === "marketing_whatsapp").map((c) => c.kind)).toEqual(["given"]);
  expect(state.audit).toContainEqual(expect.objectContaining({ action: "insert", table: "consents", detail: expect.objectContaining({ purpose: "marketing_email", channel: "link" }) }));

  // Again: nothing more to stop, said plainly. The page never says which profiles exist.
  await page.goto(link);
  await page.getByRole("button", { name: "Yes, stop them" }).click();
  await expect(page.getByTestId("withdraw-result")).toContainText("There is nothing to stop: you never agreed to this, or you have already stopped it.");

  // A link with another reference or purpose does not check. It shows no button, and a hand-made post is refused with a 403.
  const other = withdrawLink({ baseUrl: APP, secret: SESSION_SECRET, enquiryRef: ref, purpose: "marketing_sms" });
  const forged = new URL(other);
  forged.searchParams.set("purpose", "marketing_whatsapp");
  await page.goto(forged.toString());
  await expect(page.getByText("This link does not work.")).toBeVisible();
  await expect(page.getByText("Open the link again from the message, or stop these messages from your privacy and consent page.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Your privacy and consent page" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Yes, stop them" })).toHaveCount(0);
  await shot(page, info, "withdraw-link-bad");
  const post = await page.request.post("/privacy/withdraw/apply", { form: { ref, purpose: "marketing_whatsapp", t: forged.searchParams.get("t") ?? "" }, maxRedirects: 0, headers: { origin: APP } });
  expect(post.status()).toBe(403);
  expect((await backendState()).consents.filter((c) => c.purpose === "marketing_whatsapp").map((c) => c.kind)).toEqual(["given"]);
});

test("demo: a parent withdraws WhatsApp marketing, the DPO takes an erasure, the Director approves it, and the profile is in no list", async ({ page, context }, info) => {
  test.setTimeout(240_000);
  const ref = await enquire(page);
  await page.goto("/account/privacy");
  await page.getByRole("button", { name: `Withdraw consent for ${WHATSAPP}` }).click();
  await expect(page.getByTestId("withdraw-note")).toHaveText("Done. That consent is withdrawn.");
  await context.clearCookies();

  // The Director sees the profile in the list.
  await signInAndEnrol(page, "director@college.test");
  await page.goto("/staff/leads");
  await expect(page.getByRole("link", { name: /Priya Nair/ })).toBeVisible();

  // The DPO identifies the person: the reference, then a code sent to the contact already on the profile. A wrong code is refused and logged.
  await context.clearCookies();
  await signInAndEnrol(page, "dpo@college.test");
  await page.goto("/staff/privacy/new");
  await expect(page.getByRole("heading", { level: 1, name: "Take a request" })).toBeVisible();
  await shot(page, info, "dpo-new-1-reference");
  await page.getByLabel("Enquiry reference").fill(ref);
  // The person was sent a code a minute ago when they enquired; the same contact gets another one only after the cooldown, here and for the DPO alike.
  await advanceClock(60_000);
  await page.getByRole("button", { name: "Send the code" }).click();
  await expect(page.getByRole("status")).toHaveText("The code has been sent.");
  await expect(page.getByText(/98x{6}10/)).toBeVisible();
  expect(page.url()).not.toContain(ref);
  await expect(page.locator("body")).not.toContainText("9876543210");
  await expectFits(page);
  await shot(page, info, "dpo-new-2-code");

  await page.getByLabel("Code the person read out").fill("000000");
  await page.getByRole("button", { name: "Check the code" }).click();
  await expect(page.getByRole("status")).toContainText("That code does not match.");
  await shot(page, info, "dpo-new-wrong-code");
  expect((await backendState()).audit).toContainEqual(expect.objectContaining({ action: "access_denied", detail: expect.objectContaining({ kind: "privacy_identify", code: "wrong_pair" }) }));
  expect(JSON.stringify((await backendState()).audit)).not.toContain(ref);

  const code = (await backendState()).outbox.at(-1)?.code ?? "";
  expect(code).toMatch(/^\d{6}$/);
  await page.getByLabel("Code the person read out").fill(code);
  await page.getByRole("button", { name: "Check the code" }).click();
  await expect(page.getByRole("status")).toHaveText("The person is identified.");
  await expect(page.getByText(`Identified: reference ${ref}.`)).toBeVisible();
  await shot(page, info, "dpo-new-3-request");

  // The request is recorded; the words the person said are sealed before they leave the server and opened for the DPO.
  await page.getByLabel("What the person asks for").selectOption({ label: "Erasure" });
  await page.getByLabel("What they said").fill("Please erase everything, I will not join.");
  await page.getByRole("button", { name: "Record the request" }).click();
  await expect(page).toHaveURL(/\/staff\/privacy\/[0-9a-f-]{36}\?done=created$/);
  await expect(page.getByRole("status")).toHaveText("The request is recorded.");
  await expect(page.getByTestId("request-text")).toHaveText("Please erase everything, I will not join.");
  const stored = (await backendState()).privacy.requests[0];
  expect(stored?.details_enc).toMatch(/^\\x[0-9a-f]+$/);
  expect(JSON.stringify(stored)).not.toContain("erase everything");
  await expectFits(page);
  await shot(page, info, "dpo-request-erasure");
  const requestUrl = page.url().split("?")[0] ?? "";
  const requestId = requestUrl.split("/").at(-1) ?? "";

  // The DPO sends it for the second approval. It has not been done: the profile is still there.
  await page.getByRole("button", { name: "Send for the director's approval" }).click();
  await expect(page.getByRole("status")).toHaveText("Sent for the director's approval.");
  await expect(page.getByText("Waiting for the director. It has not been done yet.")).toBeVisible();
  expect((await backendState()).leads.find((l) => l.enquiry_ref === ref)?.restricted).toBeUndefined();

  // The DPO cannot approve their own request: the page is not theirs, and a hand-made post is refused by the database and logged.
  await page.goto("/staff/privacy/approvals");
  await expect(page.getByRole("status")).toHaveText("You are not allowed to do that.");
  const hand = await page.request.post("/staff/privacy/action", { form: { intent: "decide", request: requestId, decision: "approve" }, maxRedirects: 0, headers: { origin: APP } });
  expect(hand.headers().location).toContain("/staff/privacy/approvals?error=not_permitted");
  expect((await backendState()).privacy.requests[0]?.status).toBe("awaiting_second");
  expect((await backendState()).audit).toContainEqual(expect.objectContaining({ action: "access_denied", detail: expect.objectContaining({ kind: "erasure_decide" }) }));

  // The Director is the second person.
  await context.clearCookies();
  await signInAndEnrol(page, "director@college.test");
  await page.goto("/staff/privacy/approvals");
  await expect(page.getByTestId("approval-ref")).toHaveText(ref);
  await expect(page.getByText("Sent by dpo, 1 profile in this person's record")).toBeVisible();
  await expectFits(page);
  await shot(page, info, "director-approvals");
  await page.getByRole("button", { name: "Approve and restrict now" }).click();
  await expect(page.getByRole("status")).toHaveText("Approved. The profile is restricted.");
  await expect(page.getByText("Nothing is waiting for you.")).toBeVisible();
  await shot(page, info, "director-approved");

  // The profile is restricted at once: in no list, no search, no page. The consents it still held are withdrawn, and the ledger keeps them.
  const state = await backendState();
  const lead = state.leads.find((l) => l.enquiry_ref === ref);
  expect(lead?.restricted).toBe(true);
  expect(state.privacy.requests[0]?.status).toBe("approved");
  // The contact ciphertext went with the approval, not a year later, and the request says so by name.
  expect(lead?.phone_enc).toBeNull();
  expect(state.privacy.requests[0]?.actions_taken).toEqual(["restricted", "contact_deleted"]);
  expect(state.consents.filter((c) => c.channel === "erasure").map((c) => `${c.purpose}:${c.kind}`).sort()).toEqual(["counselling_contact:withdrawn", "marketing_email:withdrawn"]);
  expect(state.consents.filter((c) => c.kind === "given").length).toBe(3);
  await page.goto("/staff/leads");
  await expect(page.getByRole("link", { name: /Asha Rao/ })).toBeVisible();
  await expect(page.getByText("Priya Nair")).toHaveCount(0);
  await page.getByLabel("Name, reference or phone").fill("Priya");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL(/\/staff\/leads\?searched=1$/);
  await expect(page.getByText("Priya Nair")).toHaveCount(0);
  const gone = await page.goto(`/staff/leads/${lead?.id}`);
  await expect(page.getByText("Priya Nair")).toHaveCount(0);
  expect(gone?.status()).toBeLessThan(500);
  await page.goto("/staff/duplicates");
  await expect(page.getByText("Priya Nair")).toHaveCount(0);

  // The two people on it are different: the DPO who sent it and the Director who approved it.
  expect(state.privacy.requests[0]).toMatchObject({ status: "approved" });
  expect(state.audit).toContainEqual(expect.objectContaining({ action: "update", table: "leads", detail: expect.objectContaining({ erasure_state: "restricted" }) }));
});

test("the DPO can place a legal hold, which stops an erasure from being sent, and cannot set a retention period under a year", async ({ page, context }, info) => {
  test.setTimeout(240_000);
  const ref = await enquire(page);
  await context.clearCookies();
  await signInAndEnrol(page, "dpo@college.test");

  // Identify and record an erasure request, as in the demo.
  await page.goto("/staff/privacy/new");
  await page.getByLabel("Enquiry reference").fill(ref);
  // The person was sent a code a minute ago when they enquired; the same contact gets another one only after the cooldown, here and for the DPO alike.
  await advanceClock(60_000);
  await page.getByRole("button", { name: "Send the code" }).click();
  await expect(page.getByRole("status")).toHaveText("The code has been sent.");
  await page.getByLabel("Code the person read out").fill((await backendState()).outbox.at(-1)?.code ?? "");
  await page.getByRole("button", { name: "Check the code" }).click();
  await page.getByLabel("What the person asks for").selectOption({ label: "Erasure" });
  await page.getByRole("button", { name: "Record the request" }).click();
  await expect(page.getByRole("status")).toHaveText("The request is recorded.");

  await expect(page.getByTestId("hold-state")).toHaveText("No legal hold.");
  await expect(page.getByRole("button", { name: "Lift the legal hold" })).toHaveCount(0);
  await page.getByRole("button", { name: "Place a legal hold" }).click();
  await expect(page.getByRole("status")).toHaveText("The legal hold is recorded.");
  await expect(page.getByTestId("hold-state")).toHaveText("A legal hold stands.");
  await expect(page.getByRole("button", { name: "Place a legal hold" })).toHaveCount(0);
  await page.getByRole("button", { name: "Send for the director's approval" }).click();
  await expect(page.getByRole("status")).toHaveText("A legal hold stands on this person, so this cannot go ahead.");
  expect((await backendState()).privacy.requests[0]?.status).toBe("open");
  await page.getByRole("button", { name: "Lift the legal hold" }).click();
  await expect(page.getByRole("status")).toHaveText("The legal hold is lifted.");
  await expect(page.getByTestId("hold-state")).toHaveText("No legal hold.");
  await page.getByRole("button", { name: "Send for the director's approval" }).click();
  await expect(page.getByRole("status")).toHaveText("Sent for the director's approval.");

  // Retention: every period ships blank, and under a year is refused (the browser's own minimum is taken off so the server's answer shows).
  await page.goto("/staff/privacy/retention");
  await expect(page.getByRole("heading", { level: 1, name: "Retention periods" })).toBeVisible();
  await expect(page.getByText("A period cannot be under 365 days (one year).")).toBeVisible();
  // The notice runs the way the purge does: sent two days before the period ends, deleted at the end and never sooner than 48 hours after it.
  await expect(page.getByText("Two days before a lead's period runs out, the person is sent a notice; the lead is deleted when the period ends, and never sooner than 48 hours after the notice. Notices are not sent yet, so for now only a lead with no contact on file can be deleted.")).toBeVisible();
  const field = page.getByRole("spinbutton", { name: /^Leads that did not become applicants/ });
  await expect(field).toHaveValue("");
  await expectFits(page);
  await shot(page, info, "dpo-retention");
  await field.evaluate((el) => el.removeAttribute("min"));
  await field.fill("30");
  await page.getByRole("button", { name: "Save: Leads that did not become applicants" }).click();
  await expect(page.getByRole("status")).toHaveText("30 days is too short. A period cannot be under one year.");
  await expect(page.getByText("A period cannot be under 365 days (one year).")).toHaveCount(0);
  await shot(page, info, "dpo-retention-refused");
  expect((await backendState()).privacy.retention.every((r) => r.period_days === null)).toBe(true);
  await field.fill("730");
  await page.getByRole("button", { name: "Save: Leads that did not become applicants" }).click();
  await expect(page.getByRole("status")).toHaveText("The period is saved.");
  await expect(field).toHaveValue("730");
  await field.fill("");
  await page.getByRole("button", { name: "Save: Leads that did not become applicants" }).click();
  await expect(page.getByRole("status")).toHaveText("The period is saved.");
  expect((await backendState()).privacy.retention.every((r) => r.period_days === null)).toBe(true);
});

// Every new screen, light and dark, English and Hindi, with no axe violation, no sideways scroll and no small tap targets.
test("every privacy screen is clean in light and dark, in English and in Hindi", async ({ page, context }, info) => {
  test.setTimeout(480_000);
  const ref = await enquire(page);
  await page.goto("/account/privacy");
  // One real withdrawal, so the page shows a withdrawn row beside the ones still agreed to.
  await page.getByRole("button", { name: `Withdraw consent for ${WHATSAPP}` }).click();
  await expect(page.getByTestId("withdraw-note")).toHaveText("Done. That consent is withdrawn.");
  // Two requests from the person's own page, so the lists have rows: a correction and an erasure.
  for (const [what, text] of [["Correct something that is wrong", "My state is wrong"], ["Have my data erased", "Please erase my data"]] as const) {
    await page.getByLabel("I want to").selectOption({ label: what });
    await page.getByLabel("Tell us more").fill(text);
    await page.getByRole("button", { name: "Send to the college" }).click();
    await expect(page.getByRole("status").first()).toHaveText("Your request has gone to the college. You can follow it below.");
  }
  const person = (await context.storageState()).cookies;

  const visit = (path: string, name: string): Promise<void> => visitAll(page, info, path, name);

  await visit("/account/privacy", "portal-privacy");
  await visit("/account/privacy?withdraw=done", "portal-privacy-withdrawn");
  await context.clearCookies();
  const link = withdrawLink({ baseUrl: APP, secret: SESSION_SECRET, enquiryRef: ref, purpose: "marketing_whatsapp" });
  await visit(`${new URL(link).pathname}${new URL(link).search}`, "withdraw-link");
  await visit(`${new URL(link).pathname}${new URL(link).search}&status=withdrawn`, "withdraw-link-done");
  await visit("/privacy/withdraw?ref=NA-26-000999&purpose=marketing_email&t=short", "withdraw-link-bad");

  // Back to light and English between visits: each visit leaves the page in dark and Hindi.
  const plain = async (path: string): Promise<void> => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(`${path}${path.includes("?") ? "&" : "?"}lang=en`);
  };

  await signInAndEnrol(page, "dpo@college.test");
  await visit("/staff/privacy/new", "dpo-new-1-reference");
  await plain("/staff/privacy/new");
  await page.getByLabel("Enquiry reference").fill(ref);
  // The person was sent a code a minute ago when they enquired; the same contact gets another one only after the cooldown, here and for the DPO alike.
  await advanceClock(60_000);
  await page.getByRole("button", { name: "Send the code" }).click();
  await expect(page.getByRole("status")).toHaveText("The code has been sent.");
  await visit("/staff/privacy/new", "dpo-new-2-code");
  await plain("/staff/privacy/new");
  await page.getByLabel("Code the person read out").fill((await backendState()).outbox.at(-1)?.code ?? "");
  await page.getByRole("button", { name: "Check the code" }).click();
  await expect(page.getByRole("status")).toHaveText("The person is identified.");
  await visit("/staff/privacy/new", "dpo-new-3-request");
  await plain("/staff/privacy/new");
  await page.getByLabel("What the person asks for").selectOption({ label: "Access" });
  await page.getByRole("button", { name: "Record the request" }).click();
  await expect(page.getByRole("status")).toHaveText("The request is recorded.");
  // The erasure the person asked for goes to the director.
  const erasure = (await backendState()).privacy.requests.find((r) => r.kind === "erasure");
  await page.goto(`/staff/privacy/${erasure?.id}`);
  await page.getByRole("button", { name: "Send for the director's approval" }).click();
  await expect(page.getByRole("status")).toHaveText("Sent for the director's approval.");

  const requests = (await backendState()).privacy.requests;
  await visit("/staff/privacy", "dpo-desk");
  await visit(`/staff/privacy/${requests.find((r) => r.kind === "access")?.id}`, "dpo-request-access");
  await visit(`/staff/privacy/${requests.find((r) => r.kind === "correction")?.id}`, "dpo-request-correction");
  await visit(`/staff/privacy/${erasure?.id}`, "dpo-request-erasure");
  await visit("/staff/privacy/retention", "dpo-retention");
  await visit("/staff/privacy/retention?error=below_floor&tried=300", "dpo-retention-refused");

  await context.clearCookies();
  await signInAndEnrol(page, "director@college.test");
  await visit("/staff/privacy/approvals", "director-approvals");
  await plain("/staff/privacy/approvals");
  await page.getByRole("button", { name: "Approve and restrict now" }).click();
  await expect(page.getByRole("status")).toHaveText("Approved. The profile is restricted.");
  await visit("/staff/privacy/approvals?done=approved", "director-approved");

  // The person, after the approval: the profile is restricted, so their page has nothing to show and says where to start again.
  await context.clearCookies();
  await context.addCookies(person);
  await visit("/account/privacy", "portal-after-erasure");
  await expect(page.getByText("There is no enquiry on this account. If you asked for your data to be erased, your profile has been taken out of use and is deleted for good after a year.")).toBeVisible();
  await expect(page.getByText("You have no enquiry yet, so there is nothing to show.")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Make an enquiry" })).toBeVisible();
  // There is no enquiry to go back to, so the link back to it is not offered.
  await expect(page.getByRole("link", { name: "Back to your enquiry" })).toHaveCount(0);
});

// R1-M7 meets R1-M12: what a parent agreed to for the person is retired when the profile becomes theirs. The page says so, offers nothing to
// withdraw (there is nothing of theirs to take back until they agree to something themselves), and shows no one else's account.
test("a consent the handover at 18 retired shows as ended on the person's page, with nothing to withdraw", async ({ page }, info) => {
  test.setTimeout(240_000);
  await enquire(page);
  await retireConsents();
  await page.goto("/account/privacy");
  await expect(page.getByText("Agreed for you before you turned 18")).toHaveCount(3);
  await expect(page.getByText(/Ended on .*, when the profile became yours/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Withdraw consent for/ })).toHaveCount(0);
  await visitAll(page, info, "/account/privacy", "portal-retired");
});

// The way a request ends that the DPO and the person both have to be able to read: the Director refuses an erasure, it goes back to the DPO,
// who answers the person. The legal hold shows on the Director's list and takes away the button that cannot work.
test("a director's refusal goes back to the DPO, who answers the person, and a legal hold takes the approve button away", async ({ page, context }, info) => {
  test.setTimeout(420_000);
  const ref = await enquire(page);
  await page.goto("/account/privacy");
  await page.getByLabel("I want to").selectOption({ label: "Have my data erased" });
  await page.getByLabel("Tell us more").fill("Please erase my data");
  await page.getByRole("button", { name: "Send to the college" }).click();
  await expect(page.getByRole("status").first()).toHaveText("Your request has gone to the college. You can follow it below.");
  const person = (await context.storageState()).cookies;
  const id = String((await backendState()).privacy.requests.find((r) => r.kind === "erasure")?.id ?? "");
  expect(id).toMatch(/^[0-9a-f-]{36}$/);

  // The DPO sends it on, then a legal hold is placed on the person.
  await context.clearCookies();
  await signInAndEnrol(page, "dpo@college.test");
  await page.goto(`/staff/privacy/${id}`);
  await page.getByRole("button", { name: "Send for the director's approval" }).click();
  await expect(page.getByRole("status")).toHaveText("Sent for the director's approval.");
  await page.getByRole("button", { name: "Place a legal hold" }).click();
  await expect(page.getByTestId("hold-state")).toHaveText("A legal hold stands.");
  await expect(page.getByRole("button", { name: "Place a legal hold" })).toHaveCount(0);
  await expectFits(page);
  await shot(page, info, "dpo-request-hold");

  // The Director sees the hold, and no button that would be refused. Refusing sends it back; nothing is closed and nothing is told to the person.
  await context.clearCookies();
  await signInAndEnrol(page, "director@college.test");
  await page.goto("/staff/privacy/approvals");
  await expect(page.getByText("A legal hold stands: this cannot be approved until it is lifted.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve and restrict now" })).toHaveCount(0);
  await expectFits(page);
  await shot(page, info, "director-approvals-hold");
  // A page loaded before the hold, or a hand-made post, cannot approve under it either: nothing is restricted and the contact stays.
  const hand = await page.request.post("/staff/privacy/action", { form: { intent: "decide", request: id, decision: "approve" }, maxRedirects: 0, headers: { origin: APP } });
  expect(hand.headers().location).toContain("/staff/privacy/approvals?error=legal_hold");
  const held = await backendState();
  expect(held.privacy.requests.find((r) => r.id === id)?.status).toBe("awaiting_second");
  const heldLead = held.leads.find((l) => l.enquiry_ref === ref);
  expect(heldLead?.restricted).toBeUndefined();
  expect(heldLead?.phone_enc).not.toBeNull();
  await page.goto("/staff/privacy/approvals?error=legal_hold");
  await expect(page.getByRole("status")).toHaveText("A legal hold stands on this person, so this cannot go ahead.");
  await page.getByRole("button", { name: "Refuse", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText("Sent back to the Data Protection Officer, who will reply to the person.");
  const sent = (await backendState()).privacy.requests.find((r) => r.id === id);
  expect(sent).toMatchObject({ status: "open", outcome: null, closed_at: null, first_approver_id: null });
  expect(sent?.actions_taken).toEqual(["returned_by_director"]);

  // The DPO is back on an open request, and answers the person the usual way.
  await context.clearCookies();
  await signInAndEnrol(page, "dpo@college.test");
  await page.goto(`/staff/privacy/${id}`);
  await expect(page.getByText("Status: Open")).toBeVisible();
  await expect(page.getByText("Reply to the person")).toBeVisible();
  await expect(page.getByText("It is not sent as a message yet, so tell them it is there.")).toBeVisible();
  await page.getByLabel("Reply to the person").fill("A legal hold stands on your records, so we cannot erase them yet.");
  await page.getByRole("button", { name: "Refuse this request" }).click();
  await expect(page.getByRole("status")).toHaveText("The request is refused and closed.");
  await expect(page.getByText("Status: Refused", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Reply on record" })).toBeVisible();
  // The reply closes with the Data Protection Officer's contact in both languages: the person reads it in whichever they chose.
  await expect(page.getByTestId("request-reply")).toContainText("A legal hold stands on your records, so we cannot erase them yet.");
  await expect(page.getByTestId("request-reply")).toContainText("Data Protection Officer: Dr Meera Rao, dpo@newage.test");
  await expect(page.getByTestId("request-reply")).toContainText("डेटा संरक्षण अधिकारी: Dr Meera Rao, dpo@newage.test");
  await expectFits(page);
  await shot(page, info, "dpo-request-closed");
  await visitAll(page, info, `/staff/privacy/${id}`, "dpo-request-closed-states");

  // The person reads the same reply on their own page, with no repeated word for how it ended.
  await context.clearCookies();
  await context.addCookies(person);
  await page.goto("/account/privacy");
  await expect(page.getByText("A legal hold stands on your records, so we cannot erase them yet.")).toBeVisible();
  await expect(page.getByText("Erasure, Refused", { exact: true })).toBeVisible();
  await expect(page.getByText("Refused, Refused")).toHaveCount(0);
  await expectFits(page);
  await shot(page, info, "portal-request-closed");
  await visitAll(page, info, "/account/privacy", "portal-request-closed-states");
  await context.clearCookies();
  await signInAndEnrol(page, "director@college.test");
  await visitAll(page, info, "/staff/privacy/approvals", "director-approvals-empty");
});

// Why a person could not be identified, said so the DPO knows what to do next; and the one thing that must not work: a staff member who is
// not the DPO asking for a code to be sent to a person's phone.
test("identifying a person is refused in plain words, and a staff member who is not the DPO cannot have a code sent", async ({ page, context }, info) => {
  test.setTimeout(420_000);
  const ref = await enquire(page);
  await context.clearCookies();

  // The Director has the second factor and a real reference, and is not the DPO: nothing is sent, and the refusal is in the log.
  await signInAndEnrol(page, "director@college.test");
  const before = (await backendState()).outbox.length;
  await page.goto("/staff/privacy/new");
  await page.getByLabel("Enquiry reference").fill(ref);
  await page.getByRole("button", { name: "Send the code" }).click();
  await expect(page.getByRole("status")).toHaveText("You are not allowed to do that.");
  const after = await backendState();
  expect(after.outbox.length).toBe(before);
  expect(after.audit).toContainEqual(expect.objectContaining({ action: "access_denied", detail: expect.objectContaining({ kind: "privacy_identify", code: "not_permitted" }) }));
  expect(after.audit.filter((a) => a.action === "privileged_read" && (a.detail as { kind?: string }).kind === "privacy_identify")).toEqual([]);
  expect(JSON.stringify(after.audit)).not.toContain(ref);
  await shot(page, info, "director-new-refused");

  // The sentences for each way it can fail, in light and dark, English and Hindi.
  await context.clearCookies();
  await signInAndEnrol(page, "dpo@college.test");
  const says: [string, string, string][] = [
    ["unknown", "No live profile matches that reference.", "dpo-new-refused-unknown"],
    ["no_contact", "There is no contact on this profile to send a code to, so the person cannot be identified here. They can make the request from their Privacy and consent page once signed in.", "dpo-new-refused-no-contact"],
    ["locked&wait=15", "Too many wrong codes. This reference is locked. Try again in 15 minutes.", "dpo-new-refused-locked"],
    ["rate_limited&wait=1", "Too many codes were asked for. Try again in 1 minute.", "dpo-new-refused-limit"],
    ["rate_limited", "Too many codes were asked for. Try again in a few minutes.", "dpo-new-refused-limit-unknown-wait"],
  ];
  for (const [query, sentence, name] of says) {
    await page.goto(`/staff/privacy/new?error=${query}`);
    await expect(page.getByRole("status")).toHaveText(sentence);
    await visitAll(page, info, `/staff/privacy/new?error=${query}`, name);
  }
});
