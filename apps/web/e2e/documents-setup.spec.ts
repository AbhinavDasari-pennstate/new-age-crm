// Setup for documents, against the fake backend. The fake proves nothing about the database's rules; the SQL tests do.
import { expect, test, type Page } from "@playwright/test";
import { applicant, documentsState, row, seed } from "./support/documents";
import { APP } from "./support/env";
import { expectAccessible, resetBackend, signInAndEnrol, signInAsStaff } from "./support/helpers";
import { shot } from "./support/look";

test.beforeEach(resetBackend);

const P1 = "33333333-3333-4333-8333-000000000001";
const programme = (page: Page, name: string) => page.getByRole("main").getByRole("listitem").filter({ hasText: name });
const form = (page: Page) => page.locator("form#edit");
const digilocker = (page: Page) => page.getByTestId("digilocker-state");

test("what a programme asks for is changed in place, shows on its row and reaches the applicant", async ({ page, browser }, info) => {
  await signInAndEnrol(page);
  await page.goto("/staff/setup");
  await page.getByRole("main").getByRole("link", { name: "Documents", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Documents" })).toBeVisible();
  await expect(programme(page, "BSc Physics")).toContainText("Nothing is asked for yet.");
  await expect(digilocker(page)).toContainText("Off. Applicants send their files themselves.");
  await expectAccessible(page);

  await page.getByRole("link", { name: "Change: BSc Physics" }).click();
  await expect(page).toHaveURL(new RegExp(`\\?edit=${P1}#edit$`));
  await expect(form(page).getByRole("combobox")).toHaveCount(12);
  await expect(form(page).getByLabel(/aadhaar/i)).toHaveCount(0);
  await form(page).getByLabel("Class 10 marksheet").selectOption({ label: "Everyone" });
  await form(page).getByLabel("Passport size photograph").selectOption({ label: "Everyone" });
  await form(page).getByLabel("Passport", { exact: true }).selectOption({ label: "NRI and foreign applicants only" });
  await form(page).getByLabel("Income certificate").selectOption({ label: "If it applies" });
  await expectAccessible(page);
  await shot(page, info, "setup-form");
  await form(page).getByRole("button", { name: "Save" }).click();

  await expect(page.getByText("Saved.")).toBeVisible();
  const physics = programme(page, "BSc Physics");
  await expect(physics).toContainText("Everyone: Class 10 marksheet, Passport size photograph");
  await expect(physics).toContainText("NRI and foreign applicants: Passport");
  await expect(physics).toContainText("If it applies: Income certificate");
  await expect(programme(page, "MA English")).toContainText("Nothing is asked for yet.");
  await shot(page, info, "setup-list");

  // The form opens again with what is asked now, and Cancel changes nothing.
  await page.getByRole("link", { name: "Change: BSc Physics" }).click();
  await expect(form(page).getByLabel("Passport", { exact: true })).toHaveValue("nri_foreign");
  await expect(form(page).getByLabel("Class 12 marksheet")).toHaveValue("no");
  await form(page).getByLabel("Class 12 marksheet").selectOption({ label: "Everyone" });
  await form(page).getByRole("link", { name: "Cancel" }).click();
  await expect(programme(page, "BSc Physics")).not.toContainText("Class 12 marksheet");

  const visitor = await (await browser.newContext({ baseURL: APP, viewport: page.viewportSize() })).newPage();
  await applicant(visitor);
  await seed({ applications: [{}] });
  await visitor.goto("/account/documents");
  await expect(row(visitor, "class_10")).toBeVisible();
  await expect(row(visitor, "passport")).toBeVisible();
  // The seeded application asks for a Class 12 marksheet until Setup says what its programme asks.
  await expect(row(visitor, "class_12")).toHaveCount(0);
  await expect(visitor.getByRole("button", { name: "Fetch from DigiLocker" })).toHaveCount(0);

  await page.getByLabel("DigiLocker approval reference").fill("DL-APPROVAL-1");
  await page.getByTestId("digilocker-form").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(digilocker(page)).toContainText("On. Applicants can fetch these from DigiLocker");
  await expect(page).not.toHaveURL(/DL-APPROVAL/);
  await expect(page.getByLabel("DigiLocker approval reference")).toHaveValue("DL-APPROVAL-1");
  expect((await documentsState()).digilockerRef).toBe("DL-APPROVAL-1");
  await expectAccessible(page);
  await shot(page, info, "setup-digilocker-on");
  await visitor.reload();
  await expect(row(visitor, "class_10").getByRole("button", { name: "Fetch from DigiLocker" })).toBeVisible();

  await page.getByRole("button", { name: "Clear and turn it off" }).click();
  await expect(digilocker(page)).toContainText("Off.");
  await expect(page.getByRole("button", { name: "Clear and turn it off" })).toHaveCount(0);
  expect((await documentsState()).digilockerRef).toBeNull();
  await visitor.reload();
  await expect(row(visitor, "class_10")).toBeVisible();
  await expect(visitor.getByRole("button", { name: "Fetch from DigiLocker" })).toHaveCount(0);
});

test("the page reads in Hindi and passes the same checks", async ({ page }, info) => {
  await signInAndEnrol(page);
  await page.goto(`/staff/setup/documents?lang=hi&edit=${P1}`);
  await expect(page.getByRole("heading", { level: 1, name: "दस्तावेज़" })).toBeVisible();
  await expect(programme(page, "MA English")).toContainText("अभी कुछ नहीं माँगा गया।");
  await expect(form(page).getByLabel("कक्षा 10 की अंकतालिका")).toBeVisible();
  await expect(digilocker(page)).toContainText("बंद।");
  await expectAccessible(page);
  await shot(page, info, "setup-hindi");
});

test("a person without the permission or without the second factor is told why, and can change nothing", async ({ page, browser }) => {
  await signInAndEnrol(page, "director@college.test");
  await page.goto("/staff/setup/documents");
  await expect(page.getByText("Your roles do not include this page.")).toBeVisible();
  await expect(page.getByRole("main").locator("select, input[name=ref]")).toHaveCount(0);
  // A hand-made post is refused by the database, not only hidden by the page.
  const posted = await page.request.post("/staff/setup/documents/action", { headers: { origin: APP }, form: { kind: "digilocker", ref: "mine" }, maxRedirects: 0 });
  expect(posted.headers().location).toContain("error=forbidden");
  expect((await documentsState()).digilockerRef).toBeNull();

  const fresh = await (await browser.newContext({ baseURL: APP, viewport: page.viewportSize() })).newPage();
  await signInAsStaff(fresh);
  await expect(fresh).toHaveURL(/\/staff\/mfa$/);
  await fresh.goto("/staff/setup/documents");
  await expect(fresh.getByText("Your authenticator step is not finished. Changes are off until it is.")).toBeVisible();
  await expect(fresh.getByRole("link", { name: "Finish the authenticator step" })).toBeVisible();
  await expect(fresh.getByRole("main").locator("select, input[name=ref]")).toHaveCount(0);
});

// No mouse and no JavaScript: links and forms are enough.
test("the form works with the keyboard alone and with JavaScript off", async ({ page, browser }) => {
  await signInAndEnrol(page);
  const plain = await (await browser.newContext({ baseURL: APP, viewport: page.viewportSize(), javaScriptEnabled: false, storageState: await page.context().storageState() })).newPage();
  await plain.goto("/staff/setup/documents");
  await plain.getByRole("link", { name: "Change: MA English" }).focus();
  await plain.keyboard.press("Enter");
  await expect(plain).toHaveURL(/\?edit=/);
  await form(plain).getByRole("combobox").first().focus();
  await plain.keyboard.press("ArrowDown");
  await expect(form(plain).getByRole("combobox").first()).toHaveValue("all");
  const save = form(plain).getByRole("button", { name: "Save" });
  for (let i = 0; i < 13 && !(await save.evaluate((el) => el === document.activeElement)); i++) await plain.keyboard.press("Tab");
  await expect(save).toBeFocused();
  await plain.keyboard.press("Enter");
  await expect(plain.getByText("Saved.")).toBeVisible();
  await expect(programme(plain, "MA English")).toContainText("Everyone: Class 10 marksheet");
});
