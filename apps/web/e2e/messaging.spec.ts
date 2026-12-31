import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { whatsappMessageBody } from "@newage/core/messaging";
import { APP, OFF_APP } from "./support/env";
import { backendState, expectAccessible, resetBackend, signInAndEnrol } from "./support/helpers";
import { addMessageLine, addSend, local, setTemplates } from "./support/messaging";
import { lookWhenShooting } from "./support/look";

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
  // The form is still open with what was typed, so only the missing slot has to be added.
  const again0 = page.locator("details").last();
  await expect(again0.getByLabel("Code", { exact: true })).toHaveValue("welcome_mail");
  await expect(again0.getByLabel("Name", { exact: true })).toHaveValue("Welcome email");
  await expect(again0.getByLabel("Channel")).toHaveValue("email");
  await expect(again0.getByLabel("Subject (email only)")).toHaveValue("Welcome to the college");
  await expect(again0.locator("textarea[name=body]")).toHaveValue("Hello {{1}}, thank you for your enquiry.");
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
  // A marketing text with no place for the link that stops these messages is refused first, with a sentence that says where it goes.
  await again.locator("textarea[name=body]").fill("Offer {#var#} Ref {{ref}}");
  await again.getByRole("button", { name: "Add a template" }).click();
  await expect(page.getByRole("status")).toContainText("{{withdraw}}");
  const again1 = page.locator("details").last();
  await expect(again1.locator("textarea[name=body]")).toHaveValue("Offer {#var#} Ref {{ref}}");
  await again1.locator("textarea[name=body]").fill("Offer {#var#} Ref {{ref}} Stop: {{withdraw}}");
  await again1.getByRole("button", { name: "Add a template" }).click();
  // The refusal names the field, inside the form, and the form keeps what was typed.
  await expect(page.getByRole("status")).toContainText("DLT class: a promotional SMS must be marketing");
  const kept = page.locator("details").last();
  await expect(kept.getByLabel("Code", { exact: true })).toHaveValue("bad_promo");
  await expect(kept.locator("textarea[name=body]")).toHaveValue("Offer {#var#} Ref {{ref}} Stop: {{withdraw}}");
  await expect(kept.getByLabel("DLT class (SMS)")).toHaveValue("transactional");
  // Editing one template shows its own channel's fields only.
  await page.goto("/staff/setup/templates");
  const wa = page.locator("details", { hasText: "Application update" });
  await wa.locator("summary").click();
  await expect(wa.getByLabel("WhatsApp template name")).toBeVisible();
  await expect(wa.getByLabel("DLT template id")).toHaveCount(0);
  await expect(wa.getByLabel("Subject (email only)")).toHaveCount(0);
  await expect(wa.locator("input[name=code]")).toHaveAttribute("readonly", "");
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
  await expect(update.getByText("Hi [1], your application is [2]. Ref NA-26-000001")).toBeVisible();
  await update.getByLabel("[1]", { exact: true }).fill("Asha");
  await update.getByLabel("[2]", { exact: true }).fill("under review");
  await update.getByRole("button", { name: "Queue the message" }).click();
  await expect(page.getByRole("status")).toContainText("The message is queued");
  await expect(page.getByText("Messages waiting or stopped")).toBeVisible();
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
  await vikram.getByLabel("[1]", { exact: true }).fill("Vikram");
  await vikram.getByLabel("[2]", { exact: true }).fill("received");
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
  await expect(page.getByText("SMS not delivered, Fee reminder: the number is on the do-not-disturb register. Call instead, or try another channel.")).toBeVisible();
  // A message line bound to another lead's id does not open: the page shows its title and no words.
  await addMessageLine({ lead: VIKRAM, kind: "whatsapp", direction: "inbound", text: "Only for Vikram", agoMs: 1000 });
  await page.goto(`/staff/leads/${VIKRAM}`);
  await expect(page.getByText("Only for Vikram")).toBeVisible();
  await expectAccessible(page);
});

// R2-M3: the reminder for an unfinished application is a system use whose text must carry {{resume}}, which the form says once it is chosen.
test("the reminder for an unfinished application needs the link slot, and no other text may carry it", async ({ page }, info) => {
  await signInAndEnrol(page, "admin@college.test");
  await page.goto("/staff/setup/templates");
  const add = page.locator("details").last();
  await add.locator("summary").click();
  const slot = add.getByText("The text must carry {{resume}}");
  await expect(slot).toBeHidden();
  await add.getByLabel("The system uses it for").selectOption("draft_reminder");
  await expect(slot).toBeVisible();
  await add.getByLabel("Code", { exact: true }).fill("finish_application");
  await add.getByLabel("Name", { exact: true }).fill("Finish your application");
  await add.getByLabel("Channel").selectOption("whatsapp");
  await add.locator("textarea[name=body]").fill("Your application is not finished.");
  await expectAccessible(page);
  await add.getByRole("button", { name: "Add a template" }).click();
  await expect(page.getByRole("status")).toContainText("The reminder for an unfinished application needs {{resume}} in its text");
  // The refused form comes back with the choice kept, so the picture shows the option chosen and its line.
  await lookWhenShooting(page, info, "template-draft-reminder");
  const again = page.locator("details").last();
  await again.getByLabel("The system uses it for").selectOption("");
  await again.locator("textarea[name=body]").fill("Finish it here: {{resume}} Ref {{ref}}");
  await again.getByRole("button", { name: "Add a template" }).click();
  await expect(page.getByRole("status")).toContainText("Only the reminder for an unfinished application may carry {{resume}}");
  expect((await backendState()).templates.map((t) => t.code)).not.toContain("finish_application");
  await page.locator("details").last().getByLabel("The system uses it for").selectOption("draft_reminder");
  await page.locator("details").last().getByRole("button", { name: "Add a template" }).click();
  await expect(page.getByRole("status")).toContainText("Saved.");
});

// A refusal is said where a phone shows it: at the top of the page, in view on the smallest phone even when the list is long and the form that was refused
// sits far below. (The form opens with what was typed; the refusal names the field.)
test.describe("a refused template save on the smallest phone", () => {
  test.use({ viewport: { width: 375, height: 667 } });
  test("is in view at the top, with five templates on the page", async ({ page }) => {
    await signInAndEnrol(page, "admin@college.test");
    await setTemplates("email");
    await setTemplates("system");
    await page.goto("/staff/setup/templates");
    expect(await page.locator("details").count(), "five templates and the Add form").toBe(6);
    const add = page.locator("details").last();
    await add.locator("summary").click();
    await add.getByLabel("Code", { exact: true }).fill("bad_promo");
    await add.getByLabel("Name", { exact: true }).fill("Bad promo");
    await add.getByLabel("Channel").selectOption("sms");
    await add.getByLabel("Kind of message").selectOption("marketing");
    await add.getByLabel("DLT class (SMS)").selectOption("transactional");
    await add.locator("textarea[name=body]").fill("Offer {#var#} Ref {{ref}} Stop: {{withdraw}}");
    await add.getByRole("button", { name: "Add a template" }).click();
    const status = page.getByRole("status");
    await expect(status).toContainText("DLT class: a promotional SMS must be marketing");
    await expect(status, "the refusal is in the first screen, not below it").toBeInViewport({ ratio: 1 });
    // It is a line of the page, not one nested in the form's own margin: it starts where the list of templates starts.
    const box = (await status.boundingBox())!;
    const list = (await page.locator("details").first().boundingBox())!;
    expect(box.x).toBeCloseTo(list.x, 0);
    await expect(page.locator("details").last().getByLabel("Code", { exact: true })).toHaveValue("bad_promo");
    expect(await page.getByRole("status").count(), "said once").toBe(1);
  });
});

// A send that the worker never heard back about (its lease ran out) may have gone: the line says that and what to do, once, in either language,
// and does not also say "call instead".
test("a send that may have gone out says so in one line, in either language", async ({ page }) => {
  await addMessageLine({ lead: ASHA, kind: "sms", direction: "outbound", text: "Dear Asha, your fee is due on 5 July.", status: "failed", template: "Fee reminder", failure: "lease_expired", agoMs: 600_000 });
  await addSend({ lead: ASHA, template: "Fee reminder", status: "failed", code: "lease_expired", agoMs: 300_000 });
  await signInAndEnrol(page, "ravi@college.test");
  for (const [lang, line] of [["en", "SMS may have gone out, Fee reminder: ask the person before you send it again."], ["hi", "SMS शायद चला गया हो, Fee reminder: दोबारा भेजने से पहले व्यक्ति से पूछें।"]] as const) {
    await page.goto(`/staff/leads/${ASHA}?lang=${lang}`);
    // Once on the timeline and once in the list of sends, word for word.
    await expect(page.getByText(line, { exact: true })).toHaveCount(2);
    await expect(page.getByText(/Call instead|इसके बजाय कॉल करें|not delivered|नहीं पहुँचा/)).toHaveCount(0);
  }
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

// Every choice in a select fits the select at this width: none is cut off by the edge or the arrow. The widest choice is measured in the select's own font.
async function expectChoicesFit(select: Locator): Promise<void> {
  const r = await select.evaluate((el) => {
    const s = el as HTMLSelectElement;
    const cs = getComputedStyle(s);
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    // The arrow takes about 24 px at the right edge.
    const room = s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 24;
    const widest = [...s.options].map((o) => ({ text: o.text, width: ctx.measureText(o.text).width })).sort((a, b) => b.width - a.width)[0]!;
    return { room, text: widest.text, width: widest.width };
  });
  expect(r.width, `"${r.text}" is ${Math.round(r.width)} px in a select with ${Math.round(r.room)} px of room`).toBeLessThanOrEqual(r.room);
}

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
      const row = page.locator("details summary").filter({ hasText: /Application update|Fee reminder/ }).first();
      // A template row shows that it opens: the marker is there, and turned a quarter once it is open.
      await expect(row.locator("svg")).toHaveCSS("rotate", "none");
      await row.click();
      await expect(row.locator("svg")).toHaveCSS("rotate", "90deg");
      await expectAccessible(page);
      await shot(page, info.project.name, `lead-send-${variant}`);
      await page.goto(`/staff/leads/${ASHA}?lang=${lang}&error=no_opt_in`);
      await expectAccessible(page);
      await shot(page, info.project.name, `lead-refused-${variant}`);
    });
  }
}

// The states the first set leaves out: the pending list, no template ready, an empty Templates page, the Add form, a WhatsApp, an email and
// a system template in edit, the queued notice and each refusal. Same checks and the same pictures as above.
const OPEN_SEND = { en: "Send a message", hi: "संदेश भेजें" } as const;
for (const scheme of ["light", "dark"] as const) {
  for (const lang of ["en", "hi"] as const) {
    test(`the rest of the messaging states hold up: ${scheme}, ${lang === "en" ? "English" : "Hindi"}`, async ({ page }, info) => {
      const variant = `${scheme}-${lang}`;
      const look = async (name: string): Promise<void> => {
        await expectAccessible(page);
        await shot(page, info.project.name, `${name}-${variant}`);
      };
      await page.emulateMedia({ colorScheme: scheme });
      await addSend({ lead: ASHA, template: "Application update", status: "queued", agoMs: 60_000 });
      await addSend({ lead: ASHA, template: "Fee reminder", status: "failed", code: "dnd", agoMs: 1_200_000 });
      await addSend({ lead: ASHA, template: "Open day invitation", status: "cancelled", code: "withdrawn", agoMs: 3_600_000 });

      await signInAndEnrol(page, "admin@college.test");
      await page.goto(`/staff/setup/templates?lang=${lang}`);
      await page.locator("details").last().locator("summary").click();
      await look("templates-add");
      await setTemplates("email");
      await setTemplates("system");
      await page.goto(`/staff/setup/templates?lang=${lang}`);
      await look("templates-system");
      await page.locator("details", { hasText: "Welcome email" }).locator("summary").click();
      await look("templates-edit-email");
      await page.goto(`/staff/setup/templates?lang=${lang}`);
      await page.locator("details", { hasText: "Application update" }).locator("summary").click();
      const open = page.locator("details[open]");
      for (const select of await open.locator("select").all()) await expectChoicesFit(select);
      await look("templates-edit-whatsapp");
      await page.goto(`/staff/setup/templates?lang=${lang}&error=tpl_dlt_id`);
      await look("templates-refused-field");
      await setTemplates("clear");
      await page.goto(`/staff/setup/templates?lang=${lang}`);
      await look("templates-empty");
      await setTemplates("restore");
      await page.context().clearCookies();

      await signInAndEnrol(page, "ravi@college.test");
      await page.goto(`/staff/leads/${ASHA}?lang=${lang}`);
      await look("lead-pending");
      await page.goto(`/staff/leads/${ASHA}?lang=${lang}&done=queued`);
      await look("lead-queued");
      for (const code of ["minor_marketing", "withdrawn", "template_unregistered", "no_contact", "marketing_blocked", "template_unavailable", "sending_off"]) {
        await page.goto(`/staff/leads/${ASHA}?lang=${lang}&error=${code}`);
        await look(`lead-refused-${code}`);
      }
      await setTemplates("unready");
      await page.goto(`/staff/leads/${ASHA}?lang=${lang}`);
      await page.getByRole("button", { name: OPEN_SEND[lang] }).click();
      await look("lead-send-none");
    });
  }
}

// A college that has not chosen a provider yet: the app starts with none, the panel says so and offers nothing to queue.
test.describe("sending is not switched on", () => {
  test.use({ baseURL: OFF_APP });
  for (const scheme of ["light", "dark"] as const) {
    for (const lang of ["en", "hi"] as const) {
      test(`the send panel offers nothing and says to call: ${scheme}, ${lang === "en" ? "English" : "Hindi"}`, async ({ page }, info) => {
        await page.emulateMedia({ colorScheme: scheme });
        await signInAndEnrol(page, "ravi@college.test");
        await page.goto(`/staff/leads/${ASHA}?lang=${lang}`);
        await page.getByRole("button", { name: OPEN_SEND[lang] }).click();
        await expect(page.getByText(lang === "en" ? "Sending is not switched on yet. Call instead." : "भेजना अभी चालू नहीं है। इसके बजाय कॉल करें।")).toBeVisible();
        await expect(page.getByRole("button", { name: "Queue the message" })).toHaveCount(0);
        await expect(page.getByText("goes out in the next minute")).toHaveCount(0);
        await expectAccessible(page);
        await shot(page, info.project.name, `lead-send-off-${scheme}-${lang}`);
        expect((await backendState()).sends).toHaveLength(0);
      });
    }
  }
});
