// R3-M3: the Templates and DLT pages. The executive drafts a text, the manager records what the DLT portal or Meta decided, and only an
// approved text is offered for sending. Nothing is sent to a portal from here.
import { expect, test, type Page } from "@playwright/test";
import { backendState, resetBackend, signInAndEnrol } from "./support/helpers";
import { expectFits, lookWhenShooting, shot } from "./support/look";
import { setTemplates } from "./support/messaging";

test.beforeEach(resetBackend);

const ASHA = "00000000-0000-4000-8000-000000000001";
const LIST = "/staff/setup/templates";
const HINDI = "प्रिय {#var#}, आपकी फ़ीस {#var#} को देय है। Ref {{ref}}";
const ENGLISH_FEE = "Dear {#var#}, your fee is due on {#var#}. Ref {{ref}}";

const as = async (page: Page, who: string): Promise<void> => {
  await page.context().clearCookies();
  await signInAndEnrol(page, `${who}@college.test`);
};
const idOf = async (code: string, language = "en"): Promise<string> => {
  const found = (await backendState()).templates.find((t) => t.code === code && (t as unknown as { language: string }).language === language);
  return found!.id;
};
const saveNew = async (page: Page, o: { code: string; name: string; body: string }): Promise<void> => {
  await page.goto(`${LIST}/new`);
  await page.getByLabel("Code", { exact: true }).fill(o.code);
  await page.getByLabel("Name", { exact: true }).fill(o.name);
  await page.getByLabel("Text", { exact: true }).fill(o.body);
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("status")).toHaveText("Draft saved.");
};
const record = async (page: Page, button: string): Promise<void> => {
  await page.getByRole("button", { name: button, exact: true }).click();
};
const dlt = async (page: Page, id: string): Promise<void> => {
  await page.getByLabel("DLT template id").fill(id);
  await page.getByLabel("DLT sender header").fill("NEWAGE");
  await page.getByLabel("DLT class").selectOption({ label: "Service, implied consent" });
};

test("the executive drafts a Hindi SMS from the English one, the manager submits and approves it, and a counsellor is offered it", async ({ page }, info) => {
  await as(page, "executive");
  await page.goto(LIST);
  await expect(page.getByRole("heading", { level: 1, name: "Message templates" })).toBeVisible();
  await expectFits(page);
  await lookWhenShooting(page, info, "templates-list");
  await page.getByRole("link", { name: "Add the Hindi version of Fee reminder" }).click();
  await expect(page).toHaveURL(new RegExp(`${LIST}/new\\?from=[0-9a-f-]{36}&language=hi$`));
  // The other language is there to translate from; the box is empty.
  await expect(page.getByText(ENGLISH_FEE)).toBeVisible();
  await expect(page.getByLabel("Text", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Name", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 }).filter({ visible: true })).toHaveText("Hindi version");
  await expectFits(page);
  await lookWhenShooting(page, info, "templates-hindi-form");
  await page.getByLabel("Text", { exact: true }).fill(HINDI);
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("status")).toHaveText("Draft saved.");
  await expect(page.getByText("The marketing manager submits it.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Submitted to the DLT portal" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Approved by the DLT portal" })).toHaveCount(0);
  await expectFits(page);
  await lookWhenShooting(page, info, "templates-draft-executive");
  const drafted = (await backendState()).templates.find((t) => (t as unknown as { language: string }).language === "hi")!;
  expect(drafted).toMatchObject({ code: "fee_reminder", active: false });

  await as(page, "marketing");
  await page.goto(`${LIST}?state=draft`);
  await page.getByRole("link", { name: /Fee reminder, SMS, Hindi/ }).click();
  await record(page, "Submitted to the DLT portal");
  await expect(page.getByRole("status")).toHaveText("Recorded as submitted to the DLT portal.");
  await expect(page.getByText("This text is submitted, so it cannot be edited while the answer is awaited.")).toBeVisible();
  await expect(page.getByText(HINDI)).toBeVisible();
  await expectFits(page);
  await lookWhenShooting(page, info, "templates-submitted-manager");

  // Approving without a DLT id is refused by the database; the sentence is at the top and beside the field.
  await page.getByLabel("DLT sender header").fill("NEWAGE");
  await record(page, "Approved by the DLT portal");
  await expect(page.getByRole("status")).toHaveText("DLT template id: 10 to 25 digits.");
  const field = page.getByLabel("DLT template id");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toHaveAccessibleDescription("DLT template id: 10 to 25 digits.");
  await expect(page.getByLabel("DLT sender header")).toHaveValue("NEWAGE");
  await expectFits(page);
  await lookWhenShooting(page, info, "templates-approve-refused");
  await dlt(page, "1107170000000000077");
  await record(page, "Approved by the DLT portal");
  await expect(page.getByRole("status")).toHaveText("Approved. It can be picked when a message is sent.");
  await expect(page.getByText("DLT id 1107170000000000077. Header NEWAGE.")).toBeVisible();
  await expect(page.getByText("Approved by Mira Marketing")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Change its state" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Record what happened" })).toHaveCount(0);
  await expectFits(page);
  await lookWhenShooting(page, info, "templates-approved");

  await as(page, "ravi");
  await page.goto(`/staff/leads/${ASHA}`);
  await page.getByRole("button", { name: "Send a message" }).click();
  await expect(page.locator("details summary").filter({ hasText: "Fee reminder" }).filter({ hasText: "Hindi" })).toHaveCount(1);
});

test("the manager refuses a text with a reason, and the executive reads it and corrects the text", async ({ page }, info) => {
  await as(page, "executive");
  await saveNew(page, { code: "hostel_visit", name: "Hostel visit", body: "Visit the hostel on {#var#}. Ref {{ref}}" });
  const id = await idOf("hostel_visit");
  await as(page, "marketing");
  await page.goto(`${LIST}/${id}`);
  await record(page, "Submitted to the DLT portal");
  // A refusal with no reason is not recorded.
  await record(page, "Refused");
  await expect(page.getByRole("status")).toHaveText(/Write the reason it was refused/);
  await page.getByLabel("Reason it was refused").fill("The portal says the college name is missing.");
  await record(page, "Refused");
  await expect(page.getByRole("status")).toHaveText("Recorded as refused, with the reason.");

  await as(page, "executive");
  await page.goto(`${LIST}?state=rejected`);
  await page.getByRole("link", { name: /Hostel visit/ }).click();
  await expect(page.getByText("The portal says the college name is missing.")).toBeVisible();
  await expectFits(page);
  await lookWhenShooting(page, info, "templates-refused-note");
  await page.getByLabel("Text", { exact: true }).fill("Visit the College hostel on {#var#}. Ref {{ref}}");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("status")).toHaveText("Draft saved.");
  await expect(page.getByText("The portal says the college name is missing.")).toHaveCount(0);
  await expect(page.getByRole("main").getByText("Draft", { exact: true })).toBeVisible();
});

test("a refused approval of a draft leaves its text in the form, and words that are not saved yet have no approval beside them", async ({ page }) => {
  const stored = "Visit the hostel on {#var#}. Ref {{ref}}";
  await as(page, "marketing");
  await saveNew(page, { code: "hostel_visit", name: "Hostel visit", body: stored });
  const text = page.getByLabel("Text", { exact: true });
  const approve = page.getByRole("button", { name: "Approved by the DLT portal" });
  await approve.click();
  await expect(page.getByRole("status")).toHaveText("DLT template id: 10 to 25 digits.");
  await expect(text).toHaveValue(stored);
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Hostel visit");
  // The save is refused, so the stored text is still the old one: approving waits until the new words are saved.
  await text.fill("Visit the hostel tomorrow.");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("status")).toContainText("{{ref}}");
  await expect(text).toHaveValue("Visit the hostel tomorrow.");
  await expect(approve).toHaveCount(0);
  await text.fill("Visit the hostel tomorrow. Ref {{ref}}");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("status")).toHaveText("Draft saved.");
  await expect(approve).toBeVisible();
});

test("a move on a text that changed since it was opened is not made", async ({ page, context }) => {
  await as(page, "marketing");
  await saveNew(page, { code: "open_evening", name: "Open evening", body: "Open evening on {#var#}. Ref {{ref}}" });
  const stale = await context.newPage();
  await stale.goto(page.url());
  await record(page, "Submitted to the DLT portal");
  await expect(page.getByRole("status")).toHaveText("Recorded as submitted to the DLT portal.");
  await record(stale, "Submitted to the DLT portal");
  await expect(stale.getByRole("status")).toHaveText(/Someone changed this text after you opened it/);
  await expect(stale.getByRole("main").getByText("Submitted", { exact: true }).first()).toBeVisible();
});

test("the sign-in code and breach notice texts are only read by anybody but the administrator", async ({ page }) => {
  await setTemplates("system");
  await as(page, "marketing");
  await page.goto(`${LIST}/new`);
  await expect(page.getByLabel("The system uses it for").locator("option")).toHaveCount(6);
  await expect(page.getByLabel("The system uses it for").locator("option", { hasText: "Unpaid fee reminder" })).toHaveCount(1);
  await as(page, "admin");
  await page.goto(`${LIST}/new`);
  await expect(page.getByLabel("The system uses it for").locator("option")).toHaveCount(8);
});

test("the message about a payment that got no seat is saved with its use, and the form says when it goes", async ({ page }, info) => {
  await as(page, "marketing");
  await page.goto(`${LIST}/new`);
  await page.getByLabel("Code", { exact: true }).fill("seat_gone");
  await page.getByLabel("Name", { exact: true }).fill("Seat gone");
  await page.getByLabel("Channel").selectOption("email");
  await page.getByLabel("Subject (email only)").fill("Your payment");
  await page.getByLabel("Text", { exact: true }).fill("Your admission payment did not get a seat. The whole amount is being returned. Ref {{ref}}");
  await page.getByLabel("Kind of message").selectOption("utility");
  await page.getByLabel("The system uses it for").selectOption({ label: "Payment that got no seat" });
  await expect(page.getByText("Sent by itself when the last seat was gone before an admission payment reached the college.")).toBeVisible();
  await expectFits(page);
  // Not lookWhenShooting: it loads the page again, which drops the chosen use and the hint with it.
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await shot(page, info, `templates-seat-lost-form-${scheme}-en`);
  }
  await page.goto(`${LIST}/new?lang=hi`);
  await page.locator('[name="system_use"]').selectOption("seat_lost");
  await expect(page.getByText("प्रवेश फ़ीस के भुगतान के कॉलेज तक पहुँचने से पहले आख़िरी सीट भर चुकी हो, तो अपने आप भेजा जाता है।")).toBeVisible();
  await expectFits(page);
  await shot(page, info, "templates-seat-lost-form-dark-hi");
  await page.emulateMedia({ colorScheme: "light" });
  await shot(page, info, "templates-seat-lost-form-light-hi");
  await page.goto(`${LIST}/new?lang=en`);
  await page.getByLabel("Code", { exact: true }).fill("seat_gone");
  await page.getByLabel("Name", { exact: true }).fill("Seat gone");
  await page.getByLabel("Channel").selectOption("email");
  await page.getByLabel("Subject (email only)").fill("Your payment");
  await page.getByLabel("Text", { exact: true }).fill("Your admission payment did not get a seat. The whole amount is being returned. Ref {{ref}}");
  await page.getByLabel("Kind of message").selectOption("utility");
  await page.getByLabel("The system uses it for").selectOption({ label: "Payment that got no seat" });
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("status")).toHaveText("Draft saved.");
  const saved = (await backendState()).templates.find((t) => t.code === "seat_gone");
  expect(saved).toMatchObject({ system_use: "seat_lost", consent_purpose: "application_processing" });
  await expect(page.getByText("Payment that got no seat").first()).toBeVisible();
  await lookWhenShooting(page, info, "templates-seat-lost-saved");
});

test("an empty list says so", async ({ page }, info) => {
  await as(page, "marketing");
  await setTemplates("clear");
  await page.goto(LIST);
  await expect(page.getByText("There are no templates yet.")).toBeVisible();
  await expectFits(page);
  await lookWhenShooting(page, info, "templates-list-empty");
});

test("the keyboard alone opens a text and records a move", async ({ page }) => {
  await as(page, "marketing");
  await page.goto(LIST);
  await page.getByRole("link", { name: /Open day invitation, SMS, English/ }).press("Enter");
  await page.getByRole("button", { name: "Submitted to the DLT portal" }).press("Enter");
  await expect(page.getByRole("status")).toHaveText("Recorded as submitted to the DLT portal.");
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("a draft is saved, a refused save keeps what was typed, and an email is approved", async ({ page }) => {
    await as(page, "marketing");
    await page.goto(`${LIST}/new`);
    await page.getByLabel("Code", { exact: true }).fill("welcome_mail");
    await page.getByLabel("Name", { exact: true }).fill("Welcome email");
    await page.getByLabel("Channel").selectOption("email");
    await page.getByLabel("Subject (email only)").fill("Welcome to the college");
    await page.getByLabel("Text", { exact: true }).fill("Hello {{1}}, thank you.");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByRole("status")).toContainText("{{ref}}");
    await expect(page.getByLabel("Subject (email only)")).toHaveValue("Welcome to the college");
    await page.getByLabel("Text", { exact: true }).fill("Hello {{1}}, thank you.\n\nRef {{ref}}");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByRole("status")).toHaveText("Draft saved.");
    await expect(page.getByRole("heading", { name: "Change its state" })).toBeVisible();
    await record(page, "Approve");
    await expect(page.getByRole("status")).toHaveText("Approved. It can be picked when a message is sent.");
    await record(page, "Switch off");
    await expect(page.getByRole("status")).toContainText("Switched off.");
    // Stored with plain line breaks, whatever the browser posted.
    const saved = (await backendState()).templates.find((t) => t.code === "welcome_mail") as unknown as { body: string };
    expect(saved.body).toBe("Hello {{1}}, thank you.\n\nRef {{ref}}");
  });
});
