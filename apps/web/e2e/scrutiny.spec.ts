// R2-M5: the officer's document scrutiny, against the fake backend (support/fake-scrutiny.ts answers as the SQL does; the pgTAP
// files scrutiny_*.test.sql prove the real functions). The first test is the acceptance: ten documents with the keyboard alone.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { applicant, documentsState } from "./support/documents";
import { expectAccessible, resetBackend, signInAsStaff } from "./support/helpers";
import { expectFits, lookWhenShooting, shot } from "./support/look";
import { APP, TOTP_CODE } from "./support/env";
import { decidedByAnother, picture, scrutinyState, seedCases, signInOfficer } from "./support/scrutiny";

test.beforeEach(resetBackend);

const heading = (page: Page) => page.locator("#doc-heading");
/** The page is ready for a letter key once the switch has come alive. */
const ready = async (page: Page, name: string | RegExp) => {
  await expect(heading(page)).toContainText(name);
  await expect(page.locator("html")).toHaveAttribute("data-letter-keys", "on");
  await expect(heading(page)).toBeFocused();
};
/** Tabs forward until the control with this name has the focus. */
async function tabTo(page: Page, name: string | RegExp): Promise<void> {
  const wanted = page.getByRole("link", { name }).or(page.getByRole("button", { name }));
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press("Tab");
    if (await wanted.first().evaluate((el) => el === document.activeElement)) return;
  }
  throw new Error(`Tab never reached ${String(name)}`);
}

/** The open reject form in all four looks: a reload closes it, so lookWhenShooting cannot take it. */
async function rejectForm(page: Page, info: TestInfo): Promise<void> {
  const url = new URL(page.url());
  for (const scheme of ["light", "dark"] as const) {
    for (const lang of ["hi", "en"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      url.searchParams.set("lang", lang);
      await page.goto(url.pathname + url.search, { waitUntil: "networkidle" });
      await page.locator("details[data-reject] > summary").click();
      await page.locator('select[name="reason"]').selectOption("unclear");
      await page.locator('textarea[name="note"]').fill("The face is in shadow.");
      await expectFits(page);
      await shot(page, info, `scrutiny-rejecting-${scheme}-${lang}`);
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  url.searchParams.delete("lang");
  await page.goto(url.pathname + url.search);
}

async function fourApplications(page: Page) {
  const marks = await picture(page, ["CENTRAL BOARD OF SECONDARY EDUCATION", "Class 12 marksheet", "Meera Rao", "Physics 88   Mathematics 93"]);
  const face = await picture(page, ["Meera Rao"], true);
  await seedCases([
    { own: true, name: "Meera Rao", dob: "1980-01-01", number: "NA-27-000101", hoursAgo: 72, documents: [{ type: "class_10", pdf: true }, { type: "class_12", bytes: marks }, { type: "photo", bytes: face }] },
    { name: "Asha Verma", number: "NA-27-000102", hoursAgo: 48, mandatory: ["category_certificate"], extra: ["category_certificate"], documents: [{ type: "class_10", bytes: marks }, { type: "class_12", pdf: true }, { type: "category_certificate", bytes: marks }] },
    { name: "Vikram Shah", number: "NA-27-000103", hoursAgo: 30, documents: [{ type: "class_10", bytes: marks }, { type: "class_12", bytes: marks }] },
    { name: "Neha Iyer", number: "NA-27-000104", hoursAgo: 26, documents: [{ type: "class_10", bytes: marks }, { type: "class_12", bytes: marks }] },
  ]);
}

test("an officer clears ten documents with the keyboard alone, and the applicant sees what was sent back", async ({ page, browser }, info) => {
  test.slow();
  await applicant(page);
  await fourApplications(page);
  const context = await browser.newContext({ ...info.project.use });
  const officer = await context.newPage();
  await signInOfficer(officer);
  await officer.goto("/staff");
  await expect(officer).toHaveURL(/\/staff\/scrutiny$/);
  await expect(officer.getByRole("main")).toContainText("3 to check");
  await expectAccessible(officer);
  await lookWhenShooting(officer, info, "scrutiny-queue");

  await tabTo(officer, "Start with the oldest");
  await officer.keyboard.press("Enter");

  // Meera Rao: the file, what she wrote, and the focus on the heading.
  await ready(officer, "Class 10 marksheet");
  await expect(officer.getByTitle("Class 10 marksheet, as sent by the applicant")).toBeVisible();
  await expect(officer.getByRole("main")).toContainText("Model Senior Secondary School");
  await expect(officer.getByTitle("Class 10 marksheet, as sent by the applicant")).toHaveAttribute("src", /#navpanes=0&view=FitH$/);
  // The name is the page's title, as on the lead record: one headline on a phone, not two.
  await expect(officer.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(officer.getByRole("heading", { level: 1 })).toHaveText("Meera Rao");
  // Each letter sits inside the control it presses.
  await expect(officer.locator('button[data-key="v"] kbd')).toHaveText("V");
  await expect(officer.locator('summary[data-key="r"] kbd')).toHaveText("R");
  await expectAccessible(officer);
  await lookWhenShooting(officer, info, "scrutiny-pdf");
  await ready(officer, "Class 10 marksheet");
  await officer.keyboard.press("Enter");
  await expect(officer).toHaveURL(/doc=class_10/);
  expect((await documentsState()).documents.filter((d) => d.verification !== "pending")).toEqual([]);
  await officer.keyboard.press("v");

  await ready(officer, "Class 12 marksheet");
  await expect(officer.getByRole("main")).toContainText("Class 10 marksheet: verified.");
  await expect(officer.getByRole("img", { name: "Class 12 marksheet, as sent by the applicant" })).toBeVisible();
  await expect.poll(() => officer.getByRole("img", { name: /Class 12/ }).evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await lookWhenShooting(officer, info, "scrutiny-photo-of-marks");
  await ready(officer, "Class 12 marksheet");
  await officer.keyboard.press("v");

  // Her photograph is sent back, with a reason and her own words.
  await ready(officer, "Passport size photograph");
  if (process.env.E2E_SHOTS_DIR) {
    await rejectForm(officer, info);
    await ready(officer, "Passport size photograph");
  }
  await officer.keyboard.press("r");
  await expect(officer.getByLabel("Reason")).toBeFocused();
  // A letter typed while the form is open decides nothing.
  await officer.keyboard.press("v");
  await expect(officer).toHaveURL(/doc=photo/);
  await officer.getByLabel("Reason").selectOption("unclear");
  await officer.keyboard.press("Tab");
  await officer.keyboard.type("The face is in shadow.");
  await officer.keyboard.press("Tab");
  await expect(officer.getByRole("button", { name: "Reject this file" })).toBeFocused();
  await officer.keyboard.press("Enter");

  await ready(officer, "What to do next");
  await expect(officer.getByRole("main")).toContainText("Passport size photograph: rejected.");
  await expect(officer.getByRole("checkbox", { name: /Passport size photograph/ })).toBeChecked();
  await expect(officer.locator('button[data-key="a"] kbd')).toHaveText("A");
  // What a document stands at moves to its own line whole, never half beside the name.
  const why = officer.locator("fieldset label span span");
  expect(await why.evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))).toBeLessThan(1.5);
  await expectAccessible(officer);
  await lookWhenShooting(officer, info, "scrutiny-asking");
  await ready(officer, "What to do next");
  await officer.keyboard.press("a");

  // She has been asked, so the next application opens; no message is registered, and the page says so.
  await ready(officer, "Class 10 marksheet");
  await expect(officer.getByRole("main")).toContainText("Asha Verma");
  await expect(officer.getByRole("main")).toContainText("On the last application: Asked for 1 document. No message was sent, because the college has no registered message for this yet.");
  await officer.keyboard.press("v");
  await ready(officer, "Class 12 marksheet");
  await officer.keyboard.press("v");
  await ready(officer, "Category certificate");
  await expect(officer.getByRole("main")).toContainText("OBC (non creamy layer)");
  await expect(officer.getByRole("main")).toContainText("OBC/2024/0418");
  await lookWhenShooting(officer, info, "scrutiny-category");
  await ready(officer, "Category certificate");
  await officer.keyboard.press("v");
  await ready(officer, "What to do next");
  await expect(officer.getByRole("button", { name: "Documents complete" })).toBeVisible();
  await expect(officer.locator('button[data-key="c"] kbd')).toHaveText("C");
  await lookWhenShooting(officer, info, "scrutiny-ready");
  await ready(officer, "What to do next");
  await officer.keyboard.press("c");

  for (const name of ["Vikram Shah", "Neha Iyer"]) {
    await ready(officer, "Class 10 marksheet");
    await expect(officer.getByRole("main")).toContainText(name);
    await expect(officer.getByRole("main")).toContainText("Documents complete for that application.");
    await officer.keyboard.press("v");
    await ready(officer, "Class 12 marksheet");
    await officer.keyboard.press("v");
    await ready(officer, "What to do next");
    await officer.keyboard.press("c");
  }

  await expect(officer).toHaveURL(/\/staff\/scrutiny\?/);
  await expect(officer.getByRole("main")).toContainText("That was the last one. Nothing is waiting for you.");
  await expect(officer.getByRole("main").getByText("None", { exact: true })).toBeVisible();
  await lookWhenShooting(officer, info, "scrutiny-empty");
  await officer.goto("/staff/scrutiny?show=waiting");
  await expect(officer.getByRole("main")).toContainText("Meera Rao");
  await lookWhenShooting(officer, info, "scrutiny-waiting");
  expect((await scrutinyState()).looks.filter((l) => l.fn === "open_document").length).toBeGreaterThanOrEqual(10);

  // What Meera sees.
  await page.goto("/account/documents");
  await expect(page.getByTestId("document-photo").getByTestId("status")).toContainText("The face is in shadow.");
  await expect(page.getByTestId("document-class_10").getByTestId("status")).toHaveText("Checked by the college.");
  await context.close();
});

test("one look at a file is one read, and nothing is loaded ahead", async ({ page }) => {
  await seedCases([{ name: "Asha Verma", number: "NA-27-000102", hoursAgo: 48, documents: [{ type: "class_10", bytes: await picture(page, ["Marks"]) }, { type: "class_12", pdf: true }] }]);
  await signInOfficer(page);
  await page.goto("/staff/scrutiny");
  expect((await scrutinyState()).looks).toEqual([]);
  await page.getByRole("link", { name: "Start with the oldest" }).click();
  await expect.poll(() => page.getByRole("img").evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  const { looks } = await scrutinyState();
  expect(looks.filter((l) => l.fn === "open_document")).toHaveLength(1);
  // Once to find which file to open (no values), once with them.
  expect(looks.filter((l) => l.fn === "scrutiny_application").map((l) => l.type)).toEqual([null, "class_10"]);
});

test("somebody else decided, a refusal and an application that has left the queue are each said in words", async ({ page }, info) => {
  await seedCases([
    { name: "Asha Verma", number: "NA-27-000102", hoursAgo: 48, documents: [{ type: "class_10", bytes: await picture(page, ["Marks"]) }] },
    { name: "Gone Away", number: "NA-27-000105", hoursAgo: 99, status: "docs_verified", documents: [{ type: "class_10", bytes: await picture(page, ["Marks"]) }] },
  ]);
  await signInOfficer(page);
  await page.goto("/staff/scrutiny");
  await page.getByRole("link", { name: "Start with the oldest" }).click();
  await ready(page, "Class 10 marksheet");
  const documentId = await page.locator('input[name="document_id"]').first().inputValue();
  await decidedByAnother(documentId, "verified");
  await page.keyboard.press("v");
  await expect(page.getByRole("status").first()).toContainText("Neel Officer had already verified this file. Your choice was not saved.");
  await expect(heading(page)).toContainText("Verified");
  await lookWhenShooting(page, info, "scrutiny-changed");

  await page.goto("/staff/scrutiny/99999999-9999-4999-8999-999999999999");
  await expect(page.getByRole("main")).toContainText("You cannot open this application.");
  await expectAccessible(page);
});

test("the letter keys can be turned off and stay off, and the page is in Hindi", async ({ page }, info) => {
  await seedCases([{ name: "Asha Verma", number: "NA-27-000102", hoursAgo: 48, documents: [{ type: "class_10", bytes: await picture(page, ["Marks"]) }] }]);
  await signInOfficer(page);
  await page.goto("/staff/scrutiny");
  await page.getByRole("link", { name: "Start with the oldest" }).click();
  await ready(page, "Class 10 marksheet");
  test.skip(info.project.name === "mobile-390", "the switch is for a keyboard");
  await page.getByRole("button", { name: "Letter keys: on" }).click();
  await page.keyboard.press("v");
  await expect(page.locator("html")).toHaveAttribute("data-letter-keys", "off");
  await page.reload();
  await expect(page.getByRole("button", { name: "Letter keys: off" })).toBeVisible();
  await page.keyboard.press("v");
  await expect(heading(page)).toContainText("To check");
  await page.goto(`${new URL(page.url()).pathname}?doc=class_10&lang=hi`);
  await expect(page.getByRole("button", { name: "सही है" })).toBeVisible();
  await expectAccessible(page);
});

/** What every file stands at, so a test can say that nothing was decided. */
const decisions = async () => (await documentsState()).documents.map((d) => d.verification);

test("the programme filter lists the officer's own programmes, and is not there when they have one", async ({ page }) => {
  await seedCases([]);
  await signInOfficer(page);
  await page.goto("/staff/scrutiny");
  await expect(page.getByLabel("Programme").locator("option")).toHaveText(["All my programmes", "BSc Physics", "MA English"]);
  await seedCases([], { mine: ["BSc Physics"] });
  await page.reload();
  await expect(page.getByRole("main")).toContainText("Nothing is waiting for you.");
  await expect(page.getByLabel("Programme")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Show" })).toHaveCount(0);
});

test("without JavaScript an officer verifies one file, rejects another and asks for it, and is offered no letter keys", async ({ page, browser }) => {
  await seedCases([{ name: "Asha Verma", number: "NA-27-000102", hoursAgo: 48, documents: [{ type: "class_10", bytes: await picture(page, ["Marks"]) }, { type: "class_12", bytes: await picture(page, ["Marks"]) }] }]);
  await signInOfficer(page);
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL: APP, viewport: page.viewportSize(), storageState: await page.context().storageState() });
  const plain = await context.newPage();
  await plain.goto("/staff/scrutiny");
  await plain.getByRole("link", { name: "Start with the oldest" }).click();
  await expect(heading(plain)).toContainText("Class 10 marksheet");
  await expect(plain.getByRole("button", { name: /Letter keys/ })).toHaveCount(0);
  for (const hint of await plain.locator("kbd").all()) await expect(hint).toBeHidden();
  await plain.getByRole("button", { name: "Verify" }).click();
  await expect(heading(plain)).toContainText("Class 12 marksheet");
  await expect(plain.getByRole("main")).toContainText("Class 10 marksheet: verified.");
  await plain.locator("details[data-reject] > summary").click();
  await plain.getByLabel("Reason").selectOption("unclear");
  await plain.getByRole("button", { name: "Reject this file" }).click();
  await expect(plain.getByRole("main")).toContainText("Class 12 marksheet: rejected.");
  await plain.getByRole("button", { name: "Ask the applicant" }).click();
  await expect(plain.getByRole("main")).toContainText("Asked for 1 document.");
  expect((await scrutinyState()).asked).toMatchObject([{ type: "class_12", open: true }]);
  expect(await decisions()).toEqual(["verified", "rejected"]);
  await context.close();
});

test("a request whose message never went is offered again, and goes once there is a template", async ({ page }, info) => {
  await seedCases([{ name: "Asha Verma", number: "NA-27-000102", hoursAgo: 48, mandatory: ["category_certificate"], extra: ["category_certificate"], documents: [{ type: "class_10", bytes: await picture(page, ["Marks"]), verification: "verified" }] }]);
  await signInOfficer(page);
  const [id] = Object.keys((await scrutinyState()).cases);
  const address = `/staff/scrutiny/${id}`;
  const none = "No message was sent, because the college has no registered message for this yet.";
  await page.goto(address);
  await page.getByRole("button", { name: "Ask the applicant" }).click();
  await expect(page.getByRole("main")).toContainText("Asked for 1 document.");

  await page.goto(address);
  const again = page.getByRole("checkbox", { name: /Category certificate/ });
  await expect(again).toBeChecked();
  await expect(page.locator("fieldset")).toContainText(none);
  await expect(page.getByRole("main")).not.toContainText("Nothing to do now.");
  await expectAccessible(page);
  await lookWhenShooting(page, info, "scrutiny-ask-again");

  // The college registers its message: the same again now sends it.
  await seedCases([], { message: "queued" });
  await page.getByRole("button", { name: "Ask the applicant" }).click();
  await expect(page.getByRole("main")).toContainText("A message to the applicant is waiting to go.");
  await page.goto(address);
  await expect(page.getByRole("main")).toContainText("Nothing to do now. The applicant has been asked");
  await expect(again).toHaveCount(0);
});

test("a reject with no words for another reason, or with an Aadhaar number, comes back open at the field and decides nothing", async ({ page }) => {
  await seedCases([{ name: "Asha Verma", number: "NA-27-000102", hoursAgo: 48, documents: [{ type: "class_10", bytes: await picture(page, ["Marks"]) }] }]);
  await signInOfficer(page);
  await page.goto("/staff/scrutiny");
  await page.getByRole("link", { name: "Start with the oldest" }).click();
  await ready(page, "Class 10 marksheet");
  const words = page.getByLabel("In your own words");
  await page.locator("details[data-reject] > summary").click();
  await page.getByLabel("Reason").selectOption("other");
  await page.getByRole("button", { name: "Reject this file" }).click();
  await expect(words).toHaveAccessibleDescription(/Write what is wrong, up to 200 characters\. Nothing was rejected\./);
  await expect(words).toBeVisible();
  await expect(page.getByLabel("Reason")).toHaveValue("other");
  expect(await decisions()).toEqual(["pending"]);
  await words.fill("My number is 1234 5678 9012");
  await page.getByRole("button", { name: "Reject this file" }).click();
  await expect(words).toHaveAccessibleDescription(/looks like an Aadhaar number\. Take it out\. Nothing was rejected\./);
  await expect(words).toBeVisible();
  expect(await decisions()).toEqual(["pending"]);
});

test("a merit officer rejects a file of a finished application, and the page says it is open again", async ({ page }) => {
  await seedCases([{ name: "Asha Verma", number: "NA-27-000102", hoursAgo: 48, status: "docs_verified", documents: [{ type: "class_10", bytes: await picture(page, ["Marks"]), verification: "verified" }] }]);
  // A merit officer's home is not the queue, so the second step is passed here and the application is opened by its address.
  await signInAsStaff(page, "merit@college.test");
  await page.getByLabel("6 digit code").fill(TOTP_CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/staff\/applications$/);
  const [id] = Object.keys((await scrutinyState()).cases);
  await page.goto(`/staff/scrutiny/${id}?doc=class_10`);
  await expect(page.getByRole("main")).toContainText("Documents are complete. Rejecting a file opens them again.");
  await page.locator("details[data-reject] > summary").click();
  await page.getByLabel("Reason").selectOption("unclear");
  await page.getByRole("button", { name: "Reject this file" }).click();
  await expect(page.getByRole("main")).toContainText("Class 10 marksheet: rejected. Its documents are open again.");
  expect((await scrutinyState()).cases[id!]!.status).toBe("under_scrutiny");
});
