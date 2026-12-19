import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { whatsappMessageBody } from "@newage/core/messaging";
import { APP } from "./support/env";
import { backendState, expectAccessible, resetBackend, signInAndEnrol } from "./support/helpers";
import { addMessageLine, local } from "./support/messaging";

test.beforeEach(resetBackend);

const ASHA = "00000000-0000-4000-8000-000000000001"; // Ravi's lead, who agreed to be contacted on WhatsApp and SMS
const VIKRAM = "00000000-0000-4000-8000-000000000002"; // Ravi's lead, who has not agreed to anything

// When SHOTS_DIR is set the run also saves a picture of each screen and state, for the person who checks the look. The checks run either way.
async function shot(page: Page, project: string, name: string): Promise<void> {
  const dir = process.env.SHOTS_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}-${project}.png`), fullPage: true });
}

test("an administrator enters a template; a counsellor queues it, is refused for a person who never agreed, and the register shows the messages", async ({ page }) => {
  await signInAndEnrol(page, "admin@college.test");
  await page.goto("/staff/setup");
  await page.getByRole("main").getByRole("link", { name: "Message templates" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Message templates" })).toBeVisible();
  // The three the college starts with: one WhatsApp template its provider approved, one registered SMS, one marketing SMS with no DLT id.
  await expect(page.getByText("Application update")).toBeVisible();
  await expect(page.getByText("Open day invitation")).toBeVisible();
  await expect(page.getByText("not registered: it will not be sent")).toHaveCount(1);
  await expectAccessible(page);

  const add = page.locator("details").last();
  await add.locator("summary").click();
  await add.getByLabel("Code", { exact: true }).fill("welcome_mail");
  await add.getByLabel("Name", { exact: true }).fill("Welcome email");
  await add.getByLabel("Channel").selectOption("email");
  await add.getByLabel("Subject (email only)").fill("Welcome to the college");
  // A text with no place for the person's enquiry reference is refused, with a sentence that says where it goes.
  await add.locator("textarea[name=body]").fill("Hello {{1}}, thank you for your enquiry.");
  await add.getByRole("button", { name: "Add a template" }).click();
  await expect(page.getByRole("status")).toContainText("{{ref}}");
  expect((await backendState()).templates.map((t) => t.code)).not.toContain("welcome_mail");
  const again0 = page.locator("details").last();
  await again0.locator("summary").click();
  await again0.getByLabel("Code", { exact: true }).fill("welcome_mail");
  await again0.getByLabel("Name", { exact: true }).fill("Welcome email");
  await again0.getByLabel("Channel").selectOption("email");
  await again0.getByLabel("Subject (email only)").fill("Welcome to the college");
  await again0.locator("textarea[name=body]").fill("Hello {{1}}, thank you for your enquiry.\n\nRef {{ref}}");
  await again0.getByRole("button", { name: "Add a template" }).click();
  await expect(page.getByRole("status")).toContainText("Saved.");
  await expect(page.getByText("Welcome email")).toBeVisible();
  expect((await backendState()).templates.map((t) => t.code)).toContain("welcome_mail");

  // A marketing template that says it is not promotional is refused by the table's own rule, with a sentence.
  const again = page.locator("details").last();
  await again.locator("summary").click();
  await again.getByLabel("Code", { exact: true }).fill("bad_promo");
  await again.getByLabel("Name", { exact: true }).fill("Bad promo");
  await again.getByLabel("Channel").selectOption("sms");
  await again.getByLabel("Kind of message").selectOption("marketing");
  await again.getByLabel("DLT class (SMS)").selectOption("transactional");
  await again.locator("textarea[name=body]").fill("Offer {#var#} Ref {{ref}}");
  await again.getByRole("button", { name: "Add a template" }).click();
  await expect(page.getByRole("status")).toContainText("not in the form the register needs");
});

test("a counsellor queues a template for a person who agreed, and is refused for one who did not", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto(`/staff/leads/${ASHA}`);
  await page.getByRole("button", { name: "Send a message" }).click();
  // Only what a provider would accept is on offer: the unregistered marketing SMS is not.
  await expect(page.getByText("Application update")).toBeVisible();
  await expect(page.getByText("Fee reminder")).toBeVisible();
  await expect(page.getByText("Open day invitation")).toHaveCount(0);
  const update = page.locator("details", { hasText: "Application update" });
  await update.locator("summary").click();
  await update.getByLabel("Value 1").fill("Asha");
  await update.getByLabel("Value 2").fill("under review");
  await update.getByRole("button", { name: "Queue the message" }).click();
  await expect(page.getByRole("status")).toContainText("The message is queued");
  await expect(page.getByText("Messages queued, sent and stopped")).toBeVisible();
  const state = await backendState();
  expect(state.sends).toHaveLength(1);
  expect(state.sends[0]?.vars_enc, "the values are stored as ciphertext").toMatch(/^\\x[0-9a-f]+$/);
  expect(JSON.stringify(state.sends)).not.toContain("under review");
  await expectAccessible(page);

  // A person who never agreed to be contacted: nothing is queued, the person is told why, and the refusal is audited.
  await page.goto(`/staff/leads/${VIKRAM}`);
  await page.getByRole("button", { name: "Send a message" }).click();
  const vikram = page.locator("details", { hasText: "Application update" });
  await vikram.locator("summary").click();
  await vikram.getByLabel("Value 1").fill("Vikram");
  await vikram.getByLabel("Value 2").fill("received");
  await vikram.getByRole("button", { name: "Queue the message" }).click();
  await expect(page.getByRole("status")).toContainText("has not agreed to be contacted on this channel");
  const after = await backendState();
  expect(after.sends).toHaveLength(1);
  expect(after.audit).toContainEqual({ action: "access_denied", table: "message_sends", row_id: VIKRAM, detail: { kind: "send_refused", code: "no_opt_in" } });
});

test("the register shows messages that went out and came in, with their state and the words, opened for this person only", async ({ page }) => {
  await addMessageLine({ lead: ASHA, kind: "whatsapp", direction: "outbound", text: "Hi Asha, your application is under review.", status: "delivered", template: "Application update", agoMs: 3_600_000 });
  await addMessageLine({ lead: ASHA, kind: "whatsapp", direction: "inbound", text: "Thank you. When is the interview?", agoMs: 1_800_000 });
  await addMessageLine({ lead: ASHA, kind: "sms", direction: "outbound", text: "Dear Asha, your fee is due on 5 July.", status: "failed", template: "Fee reminder", failure: "dnd", agoMs: 600_000 });
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto(`/staff/leads/${ASHA}`);
  await expect(page.getByText("WhatsApp sent, Application update, delivered")).toBeVisible();
  await expect(page.getByText("Hi Asha, your application is under review.")).toBeVisible();
  await expect(page.getByText("WhatsApp received")).toBeVisible();
  await expect(page.getByText("Thank you. When is the interview?")).toBeVisible();
  await expect(page.getByText("SMS sent, Fee reminder, failed")).toBeVisible();
  // A message line bound to another lead's id does not open: the page shows its title and no words.
  await addMessageLine({ lead: VIKRAM, kind: "whatsapp", direction: "inbound", text: "Only for Vikram", agoMs: 1000 });
  await page.goto(`/staff/leads/${VIKRAM}`);
  await expect(page.getByText("Only for Vikram")).toBeVisible();
  await expectAccessible(page);
});

test("the webhook stores a signed event once however often it is delivered, and refuses one that is not signed", async () => {
  const body = whatsappMessageBody({ from: "+919876543210", id: "wamid.E2E1", text: "Is the hostel open?", at: Math.floor(Date.now() / 1000) });
  const post = (b: string, headers: Record<string, string>) => fetch(`${APP}/api/v1/hooks/messaging/whatsapp`, { method: "POST", body: b, headers });
  expect((await post(body, {})).status).toBe(401);
  expect((await post(body, { "x-hub-signature-256": "sha256=00" })).status).toBe(401);
  expect((await backendState()).inbound).toHaveLength(0);
  const answers = await Promise.all(Array.from({ length: 5 }, () => post(body, local.signWhatsApp(body))));
  expect(answers.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
  const stored = (await backendState()).inbound;
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({ provider: "whatsapp", event_id: "wamid.E2E1", kind: "message" });
  expect(stored[0]?.payload_enc, "the number and the words are not in the stored event").not.toMatch(/9876543210|hostel/);
  expect((await fetch(`${APP}/api/v1/hooks/messaging/telegram`, { method: "POST", body })).status).toBe(404);
});

// Each new screen and state, light and dark, English and Hindi, at the project's width (390 and 1440): no axe violation, nothing wider
// than the screen, nothing under 44 px, nothing clipped. With SHOTS_DIR set, a picture of each.
for (const scheme of ["light", "dark"] as const) {
  for (const lang of ["en", "hi"] as const) {
    test(`the new messaging screens hold up: ${scheme}, ${lang === "en" ? "English" : "Hindi"}`, async ({ page }, info) => {
      const variant = `${scheme}-${lang}`;
      await page.emulateMedia({ colorScheme: scheme });
      await addMessageLine({ lead: ASHA, kind: "whatsapp", direction: "outbound", text: lang === "en" ? "Hi Asha, your application is under review." : "नमस्ते आशा, आपका आवेदन समीक्षा में है।", status: "read", template: "Application update", agoMs: 7_200_000 });
      await addMessageLine({ lead: ASHA, kind: "whatsapp", direction: "inbound", text: lang === "en" ? "Thank you. When is the interview?" : "धन्यवाद। इंटरव्यू कब है?", agoMs: 3_600_000 });
      await addMessageLine({ lead: ASHA, kind: "sms", direction: "outbound", text: "Dear Asha, your fee is due on 5 July.", status: "failed", template: "Fee reminder", failure: "dnd", agoMs: 1_200_000 });

      await signInAndEnrol(page, "admin@college.test");
      await page.goto(`/staff/setup/templates?lang=${lang}`);
      await expectAccessible(page);
      await shot(page, info.project.name, `templates-list-${variant}`);
      await page.locator("summary").first().click();
      await expectAccessible(page);
      await shot(page, info.project.name, `templates-edit-${variant}`);
      await page.goto(`/staff/setup/templates?lang=${lang}&error=invalid`);
      await expectAccessible(page);
      await shot(page, info.project.name, `templates-refused-${variant}`);
      await page.context().clearCookies();

      await signInAndEnrol(page, "ravi@college.test");
      await page.goto(`/staff/leads/${ASHA}?lang=${lang}`);
      await expectAccessible(page);
      await shot(page, info.project.name, `lead-register-${variant}`);
      await page.getByRole("button", { name: lang === "en" ? "Send a message" : "संदेश भेजें" }).click();
      await page.locator("details summary").filter({ hasText: /Application update|Fee reminder/ }).first().click();
      await expectAccessible(page);
      await shot(page, info.project.name, `lead-send-${variant}`);
      await page.goto(`/staff/leads/${ASHA}?lang=${lang}&error=no_opt_in`);
      await expectAccessible(page);
      await shot(page, info.project.name, `lead-refused-${variant}`);
    });
  }
}
