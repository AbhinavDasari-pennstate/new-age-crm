import { verhoeffCheckDigit } from "@newage/core/aadhaar";
import { expect, test, type Page } from "@playwright/test";
import { adultAccount, listening, openApplications, saved, startApplication, stored } from "./support/apply";
import { FAKE } from "./support/env";
import { backendState, expectAccessible, openParentPath, resetBackend } from "./support/helpers";
import { lookWhenShooting, shot } from "./support/look";
import { childDetails, consent, readyParent } from "./support/parent";

// R2-M2: an applicant, or a parent for a child, fills in the application and sends it.

test.beforeEach(async () => {
  await resetBackend();
  await openApplications();
});

const AADHAAR = `23412341234${verhoeffCheckDigit("23412341234")}`;
const next = (page: Page) => page.getByRole("button", { name: "Save and continue" }).click();
const heading = (page: Page, name: string) => expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

async function aboutYou(page: Page, quota = "general"): Promise<void> {
  await page.getByLabel("Full name as on your certificates").fill("Asha Verma");
  await page.getByLabel("Gender").selectOption("female");
  await page.getByLabel("Nationality").fill("Indian");
  await page.getByLabel("State of domicile").fill("Telangana");
  await page.getByLabel("Quota").selectOption(quota);
}

/** Every required answer of the sample form, for a general quota applicant of category SC who asks for support. */
async function fillAll(page: Page, info: Parameters<typeof lookWhenShooting>[1], shots = false): Promise<void> {
  await aboutYou(page);
  await next(page);
  await heading(page, "Family");
  await page.getByLabel("Father's name").fill("Ravi Verma");
  await page.getByLabel("Father's phone").fill("98480 12345");
  await next(page);
  await heading(page, "Marks");
  await page.getByLabel("Class 12 board").fill("CBSE");
  await page.getByLabel("Year of passing").fill("2026");
  await page.getByLabel("Percentage").fill("87.5");
  await page.getByLabel("Subject 1", { exact: true }).fill("Physics");
  await page.getByLabel("Marks, subject 1", { exact: true }).fill("0");
  await page.getByLabel("Out of, subject 1", { exact: true }).fill("100");
  await page.getByText("Add a subject").click();
  await page.getByLabel("Subject 6", { exact: true }).fill("Sanskrit");
  if (shots) {
    // The longest usual names, in the narrowest box.
    await page.getByLabel("Subject 2", { exact: true }).fill("Computer Science");
    await page.getByLabel("Subject 3", { exact: true }).fill("Physical Education");
    await page.getByLabel("Marks, subject 3", { exact: true }).fill("87.5");
    await page.getByLabel("Marks, subject 3", { exact: true }).blur();
    await saved(page);
    await lookWhenShooting(page, info, "application-marks");
  }
  await next(page);
  await heading(page, "Category and support");
  // The first two conditions.
  await expect(page.getByLabel("Category certificate number")).toBeHidden();
  await expect(page.getByLabel("Type of disability")).toBeHidden();
  await page.getByLabel("Category", { exact: true }).selectOption("sc");
  await page.getByLabel("Do you need accessibility support?").selectOption("yes");
  const javascript = await page.getByLabel("Category certificate number").isVisible();
  if (!javascript) await next(page);
  await page.getByLabel("Category certificate number").fill("SC/2026/771");
  await page.getByLabel("Type of disability").fill("Low vision");
  await page.getByLabel("Percentage of disability").fill("40");
  if (shots) await lookWhenShooting(page, info, "application-conditions");
}

test("from the account page to a sent application, with the conditions, an Aadhaar number taken out and every answer read back", async ({ page }, info) => {
  test.setTimeout(180_000);
  await adultAccount(page);
  await lookWhenShooting(page, info, "account-not-started");
  await page.getByRole("link", { name: "Start the application" }).click();
  await expect(page.getByRole("checkbox", { name: /process my application/ })).not.toBeChecked();
  await lookWhenShooting(page, info, "apply-start");
  await page.getByText("What the form may ask").click();
  await shot(page, info, "apply-start-open");
  await page.goto("/account");
  const id = await startApplication(page);
  await expect(page.getByText("1 of 5")).toBeVisible();
  await listening(page);
  await fillAll(page, info, true);
  await next(page);
  await heading(page, "Questions from the college");
  await listening(page);
  const why = page.getByLabel("Why do you want to join this college?");
  await why.fill(`I like the laboratory. My number is ${AADHAAR}.`);
  await why.blur();
  await expect(page.getByText("We took out an Aadhaar number. Please never send it to us.")).toBeVisible();
  await expect(why).toHaveValue("I like the laboratory. My number is [Aadhaar removed].");
  await next(page);

  await expect(page).toHaveURL(new RegExp(`/application/${id}/check`));
  await heading(page, "Check the application");
  await expect(page.locator('[data-answer="legal_name"]')).toHaveText("Asha Verma");
  await expect(page.locator('[data-answer="father_phone"]')).toHaveText("+91 98480 12345");
  await expect(page.locator('[data-answer="gender"]')).toHaveText("Female");
  await expect(page.locator('[data-answer="class12_subjects"]')).toContainText("Physics: 0 / 100");
  await expect(page.locator('[data-answer="class12_subjects"]')).toContainText("Sanskrit");
  await expect(page.locator('[data-answer="category_certificate_no"]')).toHaveText("SC/2026/771");
  await expect(page.getByText("You cannot change your answers after you send it.")).toBeVisible();
  await lookWhenShooting(page, info, "application-check");
  // What is encrypted reached the database as bytes, and the Aadhaar number not at all.
  const state = JSON.stringify((await backendState()).apply);
  expect(state).not.toContain("SC/2026/771");
  expect(state).not.toContain("9848012345");
  expect(state).not.toContain(AADHAAR);
  await page.goto(`/account/application/${id}/check`);
  await page.getByRole("button", { name: "Send application" }).click();

  await heading(page, "The application is sent");
  await expect(page.getByTestId("application-number")).toHaveText("NA-A27-000001");
  await expect(page.locator("input:not([type=hidden]), select, textarea")).toHaveCount(0);
  await expect(page.locator('[data-answer="legal_name"]')).toHaveText("Asha Verma");
  await lookWhenShooting(page, info, "application-sent");
  await page.goto("/account");
  await expect(page.getByTestId("application-number")).toHaveText("NA-A27-000001");
  await expect(page.getByRole("link", { name: "Read the application" })).toBeVisible();
  await lookWhenShooting(page, info, "account-sent");

  // Withdrawn after it was sent: the page keeps the answers and asks for the agreement again, which documents need.
  const withdraw = page.getByRole("button", { name: /Withdraw this consent: Use my details to process my application/ });
  await withdraw.click();
  await expect(withdraw).toHaveCount(0);
  await page.goto(`/account/application/${id}`);
  const agree = page.getByRole("checkbox", { name: /process my application/ });
  await expect(agree).not.toBeChecked();
  await expect(page.getByText("We need your agreement before you can send documents for this application.")).toBeVisible();
  await expect(page.locator('[data-answer="legal_name"]')).toHaveText("Asha Verma");
  await expectAccessible(page);
  await lookWhenShooting(page, info, "application-sent-consent");
  await page.goto(`/account/application/${id}`);
  await agree.check();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(agree).toHaveCount(0);
  await expect(page.getByTestId("application-number")).toHaveText("NA-A27-000001");
});

test("what is missing is listed with a link to the exact field, the third condition adds a section, and the choices can change", async ({ page }, info) => {
  test.setTimeout(90_000);
  await adultAccount(page);
  const id = await startApplication(page);
  await lookWhenShooting(page, info, "application-empty");
  await listening(page);
  await page.getByLabel("Quota").selectOption("nri");
  await saved(page);
  await page.getByRole("button", { name: "Check and send" }).click();
  await heading(page, "Check the application");
  await expect(page.getByText(/\d+ answers are left\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Send application" })).toHaveCount(0);
  await lookWhenShooting(page, info, "application-missing");
  await page.getByRole("link", { name: "Passport number" }).click();
  await heading(page, "NRI details");
  await expect(page.getByLabel("Passport number")).toBeFocused();
  await expect(page.getByText("5 of 6")).toBeVisible();

  await page.goto("/account");
  await lookWhenShooting(page, info, "account-draft");
  await page.goto(`/account/application/${id}`);
  await page.getByRole("button", { name: "Change programme choices" }).click();
  await expect(page.getByLabel("First choice")).toHaveValue(/000001$/);
  await lookWhenShooting(page, info, "apply-choices");
  await page.getByLabel("First choice").selectOption({ label: "MA English" });
  await page.getByRole("button", { name: "Save choices" }).click();
  await heading(page, "About you");
  await expect(page.getByText("1 of 2")).toBeVisible();
});

// The box that was refused is gone once its question no longer applies: it must not hold the page back.
test("a refused answer in a field that a later choice hides does not stop the section from being left", async ({ page }) => {
  await adultAccount(page);
  await startApplication(page);
  await listening(page);
  await page.getByText("All sections").click();
  await page.getByRole("button", { name: "Category and support" }).click();
  await heading(page, "Category and support");
  await listening(page);
  await page.getByLabel("Do you need accessibility support?").selectOption("yes");
  await page.getByLabel("Percentage of disability").fill("lots");
  await page.getByLabel("Type of disability").focus();
  await expect(page.getByLabel("Percentage of disability")).toHaveAttribute("aria-invalid", "true");
  await page.getByLabel("Do you need accessibility support?").selectOption("no");
  await expect(page.getByLabel("Percentage of disability")).toBeHidden();
  await next(page);
  await heading(page, "Questions from the college");
});

test("closed applications read back without boxes, and a withdrawn consent asks again before anything can be typed", async ({ page }, info) => {
  test.setTimeout(90_000);
  await adultAccount(page);
  const id = await startApplication(page);
  await listening(page);
  await page.getByLabel("Full name as on your certificates").fill("Asha Verma");
  await saved(page);

  await page.goto("/account");
  await page.getByRole("button", { name: /Withdraw this consent: Use my details to process my application/ }).click();
  await page.goto(`/account/application/${id}`);
  await expect(page.getByRole("checkbox", { name: /process my application/ })).not.toBeChecked();
  await expect(page.getByLabel("Full name as on your certificates")).toHaveCount(0);
  await lookWhenShooting(page, info, "application-consent");
  await page.goto(`/account/application/${id}`);
  await page.getByRole("checkbox", { name: /process my application/ }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByLabel("Full name as on your certificates")).toHaveValue("Asha Verma");

  await fetch(`${FAKE}/__test/apply-close`);
  await page.reload();
  await expect(page.getByTestId("read-only")).toContainText("Applications for this year are closed. This application was not sent");
  await expect(page.locator("input:not([type=hidden]), select, textarea")).toHaveCount(0);
  await expect(page.locator('[data-answer="legal_name"]')).toHaveText("Asha Verma");
  await lookWhenShooting(page, info, "application-closed");
});

test("a parent fills in for a child; once the child has taken over, the parent sees no form, and neither does anybody else", async ({ page, browser, baseURL }, info) => {
  test.setTimeout(120_000);
  await openParentPath();
  await readyParent(page);
  await consent(page);
  await childDetails(page, "Kiran");
  await page.goto("/account");
  await page.getByRole("link", { name: "Start the application" }).click();
  await heading(page, "Applying to New Age for your child");
  await lookWhenShooting(page, info, "apply-parent");
  await page.getByRole("checkbox", { name: /process/ }).check();
  await page.getByLabel("First choice").selectOption({ label: "BSc Physics" });
  await page.getByRole("button", { name: "Start" }).click();
  await heading(page, "About you");
  await listening(page);
  await page.getByLabel("Full name as on your certificates").fill("Kiran Rao");
  await saved(page);
  await page.goto("/account");
  await expect(page.getByRole("link", { name: "Continue the application" })).toBeVisible();
  await lookWhenShooting(page, info, "account-parent-draft");
  const url = (await page.getByRole("link", { name: "Continue the application" }).getAttribute("href"))!;
  const lead = (await backendState()).parent.children[0]!.leadId;

  const other = await (await browser.newContext({ baseURL })).newPage();
  await adultAccount(other, "91234 56780");
  await other.goto(url);
  await expect(other.getByRole("heading", { level: 1, name: "Nothing was found" })).toBeVisible();
  await lookWhenShooting(other, info, "nothing-found");
  await other.goto(`/account/apply?lead=${lead}`);
  await expect(other.getByRole("heading", { level: 1, name: "Nothing was found" })).toBeVisible();

  await fetch(`${FAKE}/__test/hand-over?lead=${lead}`);
  await page.goto(url);
  await expect(page.getByRole("heading", { level: 1, name: "Nothing was found" })).toBeVisible();
  await page.goto("/account");
  await expect(page.getByRole("link", { name: "Continue the application" })).toHaveCount(0);
});

test("without JavaScript, the whole way", async ({ browser, baseURL }, info) => {
  test.setTimeout(150_000);
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
  const page = await context.newPage();
  // The bot check of the enquiry page needs a script, so the account is made with one and the session carried over.
  const scripted = await browser.newContext({ baseURL });
  const first = await scripted.newPage();
  await adultAccount(first);
  await context.addCookies(await scripted.cookies());
  await page.goto("/account");
  await startApplication(page);
  await fillAll(page, info);
  await next(page);
  await heading(page, "Questions from the college");
  await page.getByLabel("Why do you want to join this college?").fill(`Line one\nAnd ${AADHAAR}`);
  await next(page);
  // Taken out, and said on the page it came from.
  await heading(page, "Questions from the college");
  await expect(page.getByText("We took out an Aadhaar number. Please never send it to us.")).toBeVisible();
  await next(page);
  await heading(page, "Check the application");
  await expect(page.locator('[data-answer="q_whyus001"]')).toHaveText("Line one\nAnd [Aadhaar removed]");
  await page.getByRole("button", { name: "Send application" }).click();
  await expect(page.getByTestId("application-number")).toHaveText("NA-A27-000001");
  expect(await stored("legal_name")).toBe("Asha Verma");
});

test("without JavaScript, a refused answer is said on its field, Back saves, and no answer is in the address", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const scripted = await browser.newContext({ baseURL });
  const first = await scripted.newPage();
  await adultAccount(first);
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
  await context.addCookies(await scripted.cookies());
  const page = await context.newPage();
  await page.goto("/account");
  await startApplication(page);
  await next(page);
  await heading(page, "Family");
  await page.getByLabel("Father's name").fill("Ravi Verma");
  await page.getByLabel("Father's phone").fill("12345");
  await next(page);
  await heading(page, "Family");
  await expect(page.getByText("Not saved. Enter a 10 digit mobile number.")).toBeVisible();
  await expect(page).toHaveURL(/bad=father_phone\.bad_value/);
  expect(page.url()).not.toMatch(/Ravi|12345&|=12345/);
  await page.getByLabel("Mother's name").fill("Sunita Verma");
  await page.getByRole("button", { name: "Back" }).click();
  await heading(page, "About you");
  expect(await stored("mother_name")).toBe("Sunita Verma");
});

test("in Hindi, the pages fit and are accessible", async ({ page }, info) => {
  test.setTimeout(90_000);
  await adultAccount(page);
  await page.goto("/account?lang=hi");
  await page.getByRole("link", { name: "आवेदन शुरू करें" }).click();
  await page.getByRole("checkbox").check();
  await page.getByLabel("पहला विकल्प").selectOption({ label: "बीएससी भौतिकी" });
  await page.getByRole("button", { name: "शुरू करें" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "आपके बारे में" })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "सहेजें और आगे बढ़ें" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "परिवार" })).toBeVisible();
  await page.getByLabel("पिता का फ़ोन").fill("12");
  await page.getByLabel("पिता का फ़ोन").blur();
  await expect(page.getByText("सहेजा नहीं गया। 10 अंकों का मोबाइल नंबर लिखें।")).toBeVisible();
  await expectAccessible(page);
  if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/${info.project.name}-application-refused-hi.png`, fullPage: true });
});

// R2-M5: an application goes on through scrutiny and later steps, and none of them reads as "was not sent" once the intake closes.
test("every status after draft reads as sent, with the intake open and closed", async ({ page }, info) => {
  test.setTimeout(90_000);
  await adultAccount(page);
  const id = await startApplication(page);
  for (const closed of [false, true]) {
    if (closed) await fetch(`${FAKE}/__test/apply-close`);
    for (const status of ["submitted", "under_scrutiny", "docs_verified", "offered"]) {
      await fetch(`${FAKE}/__test/apply-status?s=${status}`);
      await page.goto(`/account/application/${id}`);
      await expect(page.getByTestId("application-number")).toHaveText("NA-A27-000001");
      await expect(page.getByTestId("read-only")).toHaveCount(0);
      await expect(page.locator("input:not([type=hidden]), select, textarea")).toHaveCount(0);
    }
  }
  await expectAccessible(page);
  await lookWhenShooting(page, info, "application-docs-verified-closed");
});
