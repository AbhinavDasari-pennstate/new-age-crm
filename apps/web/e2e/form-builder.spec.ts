import { expect, test, type Locator, type Page } from "@playwright/test";
import { backendState, expectAccessible, resetBackend, signInAndEnrol, signInAsStaff } from "./support/helpers";
import { lookWhenShooting } from "./support/look";

// R2-M2: the form builder in Setup, against the fake backend (support/fake-applications.ts answers as the SQL does).
test.beforeEach(resetBackend);

const BSC = "33333333-3333-4333-8333-000000000001";
const FORM = `/staff/setup/forms/${BSC}`;

const said = (page: Page, text: string): Locator => page.getByRole("status").filter({ hasText: text });
const region = (page: Page, title: string): Locator => page.getByRole("region", { name: title });
const questions = (page: Page, section: string): Promise<string[]> => region(page, section).getByRole("listitem").locator("p[lang=en]").allTextContents();

async function addSection(page: Page, en: string, hi: string): Promise<void> {
  await page.getByRole("link", { name: "Add a section" }).click();
  await page.getByLabel("Section title in English").fill(en);
  await page.getByLabel("Section title in Hindi").fill(hi);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(region(page, en)).toBeVisible();
}

async function addReady(page: Page, section: string, ...labels: string[]): Promise<void> {
  await page.getByRole("link", { name: `Add fields: ${section}`, exact: true }).click();
  for (const label of labels) await page.getByRole("checkbox", { name: label, exact: true }).check();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(said(page, "Saved.")).toBeVisible();
}

async function fillOwn(page: Page, en: string, hi: string, type: string): Promise<void> {
  await page.getByLabel("Question in English").fill(en);
  await page.getByLabel("Question in Hindi").fill(hi);
  await page.getByLabel("Type of answer").selectOption({ label: type });
}

test("an administrator builds a form with a condition and an own question, reorders it, is refused category and Aadhaar, and publishes it", async ({ page }, info) => {
  await signInAndEnrol(page);
  await page.goto("/staff/setup");
  await page.getByRole("main").getByRole("link", { name: "Application forms" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Application forms" })).toBeVisible();
  await expect(page.getByText("No form yet")).toHaveCount(2);
  await expectAccessible(page);
  await lookWhenShooting(page, info, "forms-list-empty");

  await page.getByRole("link", { name: "Open the form: BSc Physics" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "BSc Physics" })).toBeVisible();
  await expect(page.getByText("No sections yet.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish" })).toHaveCount(0);
  await lookWhenShooting(page, info, "forms-empty");
  await page.getByRole("link", { name: "Add a section" }).click();
  await lookWhenShooting(page, info, "forms-add-section");
  await page.getByRole("link", { name: "Cancel" }).click();

  await addSection(page, "About you", "आपके बारे में");
  await page.getByRole("link", { name: "Add fields: About you" }).click();
  await expectAccessible(page);
  await lookWhenShooting(page, info, "forms-add-fields");
  await page.getByRole("checkbox", { name: "Full name as on your certificates", exact: true }).check();
  await page.getByRole("checkbox", { name: "Quota", exact: true }).check();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(said(page, "Saved. Applicants see it once you publish.")).toBeVisible();

  await addSection(page, "NRI details", "एनआरआई विवरण");
  await addReady(page, "NRI details", "Passport number");
  await page.getByRole("link", { name: "Edit: Passport number" }).click();
  await expectAccessible(page);
  // A screenshot loads the page again, so a box is photographed before anything is typed into it.
  await lookWhenShooting(page, info, "forms-edit-field");
  await page.getByRole("checkbox", { name: "Must be answered" }).check();
  await page.getByLabel("Show this field").selectOption({ label: "When Quota is NRI" });
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Text, must be answered, shown when Quota is NRI")).toBeVisible();

  await page.getByRole("link", { name: "Add your own question: About you" }).click();
  await expectAccessible(page);
  await lookWhenShooting(page, info, "forms-add-own");
  await fillOwn(page, "How did you hear of us?", "आपको हमारे बारे में कैसे पता चला?", "Choice");
  await page.getByLabel("Options, for a choice").fill("A friend | दोस्त से\nThe website | वेबसाइट से");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(said(page, "Saved.")).toBeVisible();

  // What has a field of its own is not asked again, and Aadhaar is never asked. What was typed stays.
  await page.getByRole("link", { name: "Add your own question: NRI details" }).click();
  await fillOwn(page, "What is your category?", "आपकी श्रेणी क्या है?", "Text");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(said(page, "Not saved.")).toBeVisible();
  const asked = page.getByLabel("Question in English");
  await expect(asked).toHaveValue("What is your category?");
  await expect(asked).toHaveAttribute("aria-invalid", "true");
  await expect(asked).toHaveAccessibleDescription(/Category, disability, income and religion have ready fields/);
  await expectAccessible(page);
  await lookWhenShooting(page, info, "forms-refused-own-field");
  await fillOwn(page, "Your Aadhaar number", "आपका आधार नंबर", "Text");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(asked).toHaveAccessibleDescription(/A form may not ask for an Aadhaar number/);
  await expect(asked).toHaveValue("Your Aadhaar number");
  await page.getByRole("link", { name: "Cancel" }).click();

  // Order: a question moves within its section; a condition is never left pointing forward.
  await page.getByRole("button", { name: "Move down: Full name as on your certificates" }).click();
  expect(await questions(page, "About you")).toEqual(["Quota", "Full name as on your certificates", "How did you hear of us?"]);
  await page.getByRole("button", { name: "Remove: Quota" }).click();
  await expect(said(page, "Nothing was changed. A question that is shown only for a certain answer would stop working.")).toBeVisible();
  await page.getByRole("button", { name: "Move up: NRI details" }).click();
  await expect(said(page, "Nothing was changed. A question that is shown only for a certain answer would stop working.")).toBeVisible();
  await expectAccessible(page);
  await lookWhenShooting(page, info, "forms-draft");

  await expect(page.getByText("Applicants see it as soon as you publish. Drafts already started follow the new version.")).toBeVisible();
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(said(page, "Published.")).toBeVisible();
  await expect(page.getByText(/Application form\. Version 1, published \d{1,2} \w+ \d{4}/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish" })).toHaveCount(0);
  await lookWhenShooting(page, info, "forms-published");
  const published = (await backendState()).forms[BSC]!.published[0]!;
  expect(published.definition.sections.map((s) => s.fields.map((f) => f.key.replace(/^q_.*/, "own")))).toEqual([["quota", "legal_name", "own"], ["passport_no"]]);
  expect(published.definition.sections[1]!.fields[0]).toMatchObject({ required: true, show_if: { field: "quota", value: "nri" } });

  // Once published the type of an own question stays, and a change waits to be published.
  await page.getByRole("link", { name: "Edit: How did you hear of us?" }).click();
  await expect(page.getByText("Type of answer: Choice. It stays as it is once a version is published.")).toBeVisible();
  await expect(page.getByLabel("Options, for a choice")).toHaveValue("A friend | दोस्त से\nThe website | वेबसाइट से");
  await page.getByLabel("Question in English").fill("Where did you hear of us?");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(/Version 1 published, with changes not published yet/)).toBeVisible();
  await page.getByRole("link", { name: "All application forms" }).click();
  await expect(page.getByText("Version 1 published, with changes not published yet")).toBeVisible();
  await expect(page.getByText("No form yet")).toHaveCount(1);
  await lookWhenShooting(page, info, "forms-list-changed");
});

async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let i = 0; i < 120; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("the keyboard never reached it");
}

test("a question is changed with the keyboard alone", async ({ page }) => {
  await signInAndEnrol(page);
  await page.goto(FORM);
  await addSection(page, "About you", "आपके बारे में");
  await addReady(page, "About you", "Gender");
  await page.goto(FORM);
  await tabTo(page, page.getByRole("link", { name: "Edit: Gender" }));
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Question in English")).toBeVisible();
  await tabTo(page, page.getByLabel("Question in English"));
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Your gender");
  await tabTo(page, page.getByRole("checkbox", { name: "Must be answered" }));
  await page.keyboard.press("Space");
  await tabTo(page, page.getByRole("button", { name: "Save" }));
  await page.keyboard.press("Enter");
  await expect(said(page, "Saved.")).toBeVisible();
  await expect(page.getByText("Choice, must be answered")).toBeVisible();
  expect(await questions(page, "About you")).toEqual(["Your gender"]);
});

test("a section with questions asks before it goes, and an empty one does not", async ({ page }, info) => {
  await signInAndEnrol(page);
  await page.goto(FORM);
  await addSection(page, "About you", "आपके बारे में");
  await addSection(page, "Marks", "अंक");
  await addReady(page, "About you", "Gender");
  await page.getByRole("link", { name: "Remove: About you" }).click();
  await expect(page.getByText("Every question in it is removed too. This cannot be undone.")).toBeVisible();
  await expectAccessible(page);
  await lookWhenShooting(page, info, "forms-remove-section");
  await page.getByRole("link", { name: "Cancel" }).click();
  expect(await questions(page, "About you")).toEqual(["Gender"]);
  await page.getByRole("link", { name: "Remove: About you" }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(said(page, "Saved.")).toBeVisible();
  await expect(region(page, "About you")).toHaveCount(0);
  await page.getByRole("button", { name: "Remove: Marks" }).click();
  await expect(page.getByText("No sections yet.")).toBeVisible();
});

test("the builder works in Hindi", async ({ page }, info) => {
  await signInAndEnrol(page);
  await page.goto("/staff/setup/forms?lang=hi");
  await expect(page.getByRole("heading", { level: 1, name: "आवेदन फ़ॉर्म" })).toBeVisible();
  await page.getByRole("link", { name: "फ़ॉर्म खोलें: बीएससी भौतिकी" }).click();
  // Hindi ends a sentence with its own full stop, where the two parts of this line meet.
  await expect(page.getByText("आवेदन फ़ॉर्म। अभी कोई फ़ॉर्म नहीं")).toBeVisible();
  await page.getByRole("link", { name: "भाग जोड़ें" }).click();
  await page.getByLabel("भाग का शीर्षक, अंग्रेज़ी में").fill("Category and support");
  await page.getByLabel("भाग का शीर्षक, हिन्दी में").fill("श्रेणी और सहायता");
  await page.getByRole("button", { name: "जोड़ें", exact: true }).click();
  // The reader's own language comes first.
  await expect(page.getByRole("heading", { name: "श्रेणी और सहायता" })).toBeVisible();
  await page.getByRole("link", { name: "तैयार प्रश्न जोड़ें: श्रेणी और सहायता" }).click();
  await page.getByRole("checkbox", { name: "क्या आपको सुगम्यता सहायता चाहिए?" }).check();
  await page.getByRole("checkbox", { name: "अपार (APAAR) आईडी" }).check();
  await page.getByRole("button", { name: "जोड़ें", exact: true }).click();
  await page.getByRole("link", { name: "बदलें: अपार (APAAR) आईडी" }).click();
  await expect(page.getByRole("checkbox", { name: "उत्तर देना ज़रूरी" })).toHaveCount(0);
  await expect(page.getByText("वैकल्पिक: हो सकता है विद्यार्थी की अपार आईडी अभी न बनी हो।")).toBeVisible();
  await lookWhenShooting(page, info, "forms-edit-apaar");
  // The screenshots end in English: back to Hindi, with the box still open.
  await page.goto(`${page.url().split("?")[0]}?lang=hi&edit=${new URL(page.url()).searchParams.get("edit")}`);
  await page.getByLabel("यह प्रश्न कब दिखे").selectOption({ label: "जब “क्या आपको सुगम्यता सहायता चाहिए?” का उत्तर हाँ हो" });
  await page.getByRole("button", { name: "सहेजें" }).click();
  await expect(page.getByText("अपार आईडी, तभी दिखता है जब “क्या आपको सुगम्यता सहायता चाहिए?” का उत्तर हाँ हो")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "प्रकाशित करें" }).click();
  await expect(said(page, "प्रकाशित हो गया।")).toBeVisible();
  await expect(page.getByText(/संस्करण 1, .* को प्रकाशित/)).toBeVisible();
  await expectAccessible(page);
});

test("the list says when no intake is open, and links to the intakes of Setup", async ({ page }, info) => {
  const closed = "Applications are closed: no intake is open today.";
  await signInAndEnrol(page);
  await page.goto("/staff/setup?edit=intake-44444444-4444-4444-8444-000000000001");
  await page.getByLabel("Applications open on").fill("2000-01-01");
  await page.getByLabel("Applications close on").fill("2000-06-30");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(said(page, "Intake saved.")).toBeVisible();
  await page.goto("/staff/setup/forms");
  await expect(page.getByText(closed)).toBeVisible();
  await expectAccessible(page);
  await lookWhenShooting(page, info, "forms-list-closed");
  await page.getByRole("link", { name: "Set the intake dates" }).click();
  await expect(page).toHaveURL(/\/staff\/setup#intakes$/);
  await page.getByRole("link", { name: "Add an intake" }).click();
  await page.getByLabel("Academic year, for example 2027-28").fill("2000-01");
  await page.getByLabel("Applications open on").fill("2000-01-01");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(said(page, "Intake saved.")).toBeVisible();
  await page.goto("/staff/setup/forms");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(page.getByText(closed)).toHaveCount(0);
  await lookWhenShooting(page, info, "forms-list-open");
});

test("a page that is behind changes nothing and shows the form as it now is", async ({ page }, info) => {
  await signInAndEnrol(page);
  await page.goto(FORM);
  await addSection(page, "About you", "आपके बारे में");
  const other = await page.context().newPage();
  await other.goto(FORM);
  await addSection(other, "Marks", "अंक");
  await page.getByRole("button", { name: "Remove: About you" }).click();
  await expect(said(page, "Someone else changed the form, so your change was not saved. This is how it stands now.")).toBeVisible();
  await expect(region(page, "Marks")).toBeVisible();
  await expect(region(page, "About you")).toBeVisible();
  await lookWhenShooting(page, info, "forms-changed-under-you");
  // An empty section cannot be published.
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(said(page, "Give every section at least one question before you publish.")).toBeVisible();
  await lookWhenShooting(page, info, "forms-publish-refused");
});

test("without the authenticator step, or without the role, there is no form and no way to change one", async ({ page }, info) => {
  await signInAsStaff(page);
  for (const path of ["/staff/setup/forms", FORM]) {
    await page.goto(path);
    await expect(said(page, "Your authenticator step is not finished. Forms open once it is.")).toBeVisible();
    // On a phone the sign out button sits in the page itself; there is no other button.
    await expect(page.getByRole("main").getByRole("button")).toHaveCount(info.project.name === "mobile-390" ? 1 : 0);
    await expectAccessible(page);
  }
  await lookWhenShooting(page, info, "forms-no-second-factor");
  await page.context().clearCookies();
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/setup/forms");
  await expect(said(page, "Your roles do not include this page.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Application forms" })).toHaveCount(0);
});

test("a change cannot be posted from another site", async ({ page }) => {
  await signInAndEnrol(page);
  // With the administrator's own cookie, so it is the origin check that refuses.
  const res = await page.request.post("/staff/setup/forms/action", { form: { programme: BSC, revision: "0", intent: "add_section", title_en: "x", title_hi: "य" }, headers: { origin: "http://evil.test" }, maxRedirects: 0 });
  expect(res.status()).toBe(403);
  expect((await backendState()).forms).toEqual({});
});
