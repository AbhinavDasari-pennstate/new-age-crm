import { expect, test, type Page } from "@playwright/test";
import { TOTP_CODE } from "./support/env";
import { backendState, expectAccessible, resetBackend, signInAsStaff } from "./support/helpers";
import { lookWhenShooting } from "./support/look";

test.beforeEach(resetBackend);

async function fullStaff(page: Page): Promise<void> {
  await signInAsStaff(page);
  await page.getByLabel("6 digit code").fill(TOTP_CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/staff$/);
}

test("an administrator adds a programme and an intake, and the public pages show them", async ({ page }) => {
  await fullStaff(page);
  await page.getByRole("main").getByRole("link", { name: "Programmes and Intakes" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Programmes and Intakes" })).toBeVisible();
  await expect(page.getByText("BSc Physics")).toBeVisible();
  await expectAccessible(page);

  await page.getByRole("link", { name: "Add a programme" }).click();
  await page.getByLabel("Name in English").fill("BA History");
  await page.getByLabel("Level").selectOption("UG");
  // A programme is not shown until it is listed, and listing needs the address name, the Hindi name and both summaries.
  await page.getByLabel("Show this programme on the public pages").check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").filter({ hasText: "A listed programme needs an address name" })).toBeVisible();
  await expect(page.getByLabel("Name in English")).toHaveValue("BA History");

  await page.getByLabel("Name in Hindi").fill("बीए इतिहास");
  await page.getByLabel("Address name", { exact: true }).fill("ba-history");
  await page.getByLabel("Summary in English").fill("Three years of the history of India and the world.");
  await page.getByLabel("Summary in Hindi").fill("भारत और दुनिया के इतिहास के तीन वर्ष।");
  await page.getByLabel("Fees").fill("Tuition | ट्यूशन | 30000 | year");
  await page.getByLabel("Qualification asked for, in English").fill("Class 12");
  await page.getByLabel("Qualification asked for, in Hindi").fill("कक्षा 12");
  await page.getByLabel("Minimum overall percent").fill("50");
  await page.getByLabel("Show this programme on the public pages").check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Programme saved." })).toBeVisible();
  expect((await backendState()).saves.at(-1)).toMatchObject({ name: "save_programme", p: { slug: "ba-history", listed: true, eligibility_rule: { min_percent: 50 } } });

  await page.getByRole("link", { name: "Add an intake" }).click();
  await page.getByLabel("Academic year, for example 2027-28").fill("2028-29");
  await page.getByLabel("Applications open on").fill("2028-01-15");
  await page.getByLabel("Applications close on").fill("2028-01-01");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").filter({ hasText: "An intake cannot close before it opens." })).toBeVisible();
  await page.getByLabel("Applications close on").fill("2028-06-30");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Intake saved." })).toBeVisible();

  // What the public sees, with no sign-in.
  const anon = await page.context().browser()!.newContext();
  const pub = await anon.newPage();
  await pub.goto("/programmes");
  await expect(pub.getByRole("link", { name: /BA History/ })).toBeVisible();
  await pub.goto("/programmes/ba-history");
  await expect(pub.getByRole("heading", { level: 1, name: "BA History" })).toBeVisible();
  await pub.goto("/");
  await expect(pub.getByText("2028-29")).toBeVisible();
  await anon.close();
});

test("a new programme or intake form has its own heading and the page jumps to it; how admission is decided is asked for in both languages", async ({ page }) => {
  await fullStaff(page);
  await page.goto("/staff/setup");
  await page.getByRole("link", { name: "Add a programme" }).click();
  await expect(page).toHaveURL(/\/staff\/setup\?edit=new#edit$/);
  await expect(page.getByRole("heading", { level: 2, name: "New programme" })).toBeVisible();
  await page.getByLabel("Name in English").fill("BA History");
  await page.getByLabel("How admission is decided, in English").fill("Class 12 marks");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Write how admission is decided in both languages" })).toBeVisible();
  await expect(page.getByLabel("How admission is decided, in English")).toHaveValue("Class 12 marks");
  await page.getByLabel("How admission is decided, in Hindi").fill("कक्षा 12 के अंक");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Programme saved." })).toBeVisible();
  expect((await backendState()).saves.at(-1)).toMatchObject({ name: "save_programme", p: { entrance_basis: "Class 12 marks", entrance_basis_hi: "कक्षा 12 के अंक" } });
  await page.getByRole("link", { name: "Add an intake" }).click();
  await expect(page).toHaveURL(/\/staff\/setup\?edit=intake-new#edit$/);
  await expect(page.getByRole("heading", { level: 2, name: "New intake" })).toBeVisible();
});

test("a date range on the staff Setup page is written in the page's own language", async ({ page }) => {
  await fullStaff(page);
  await page.goto("/staff/setup?lang=hi");
  await expect(page.getByText("10 जनवरी 2027 से 30 जून 2027 तक")).toBeVisible();
  await expect(page.getByRole("link", { name: "कार्यक्रम जोड़ें" })).toHaveAttribute("href", "/staff/setup?edit=new#edit");
  await page.goto("/staff/setup?lang=en");
  await expect(page.getByText("10 January 2027 to 30 June 2027")).toBeVisible();
});

test("someone who has not finished the authenticator sees the list and no way to change it", async ({ page }) => {
  await signInAsStaff(page);
  await page.goto("/staff/setup");
  await expect(page.getByText("Your authenticator step is not finished. Changes are off until it is.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Add a programme" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Change/ })).toHaveCount(0);
  expect((await backendState()).saves).toEqual([]);
});

test("the setup form cannot be posted from another site", async ({ page, request }) => {
  await fullStaff(page);
  const res = await request.post("/staff/setup/action", { form: { kind: "intake", academic_year: "2099-00" }, headers: { origin: "http://evil.test" }, maxRedirects: 0 });
  expect(res.status()).toBeGreaterThanOrEqual(300);
  expect((await backendState()).saves).toEqual([]);
});

// Slop re-check item 3 and the CI failure on the phone bar: one Setup tab (not Programmes plus Stages), and Stages and Rules is one link away.
test("the phone bar has one Setup tab, and the setup page links Stages and Rules", async ({ page }, info) => {
  await fullStaff(page);
  if (info.project.name === "mobile-390") {
    const bar = page.getByRole("navigation", { name: "Sections" });
    await expect(bar.getByRole("link")).toHaveText(["Staff home", "Leads", "Audit", "Setup", "Users"]) // the administrator has no Follow-ups page; Duplicates is reached from Leads; the Audit Log (R1-M13) is on every phone bar that may open it;
    // Every word fits its tab: nothing is cut off, whatever the platform's font.
    for (const link of await bar.getByRole("link").all()) expect(await link.evaluate((el) => el.scrollWidth - el.clientWidth), "a tab's text is cut off").toBeLessThanOrEqual(0);
    await bar.getByRole("link", { name: "Setup" }).click();
  } else {
    await page.goto("/staff/setup");
  }
  await expect(page).toHaveURL(/\/staff\/setup$/);
  await page.getByRole("link", { name: "Stages and rules for leads" }).click();
  await expect(page).toHaveURL(/\/staff\/setup\/stages$/);
  await expect(page.getByRole("heading", { level: 1, name: "Stages and Rules" })).toBeVisible();
  if (info.project.name === "mobile-390") await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Setup" })).toHaveAttribute("aria-current", "page");
});

// Slop round 2, item L2: a person who is both administrator and team lead holds more places than five. They answer messages, so the phone bar holds
// Inbox; Identity checks, Users and Setup each have a button on Staff home.
test("a person who is administrator and team lead has Inbox on the phone bar, and reaches Identity checks, Setup and Users from Staff home", async ({ page }, info) => {
  await signInAsStaff(page, "dual@college.test");
  await page.getByLabel("6 digit code").fill(TOTP_CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/staff$/);
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: "Users and Roles" })).toBeVisible();
  await expect(main.getByRole("link", { name: "Programmes and Intakes" })).toBeVisible();
  if (info.project.name === "mobile-390") {
    const bar = page.getByRole("navigation", { name: "Sections" });
    await expect(bar.getByRole("link")).toHaveText(["Staff home", "My Day", "Leads", "Inbox", "Follow-ups"]);
    await main.getByRole("link", { name: "Identity checks" }).click();
    await expect(page).toHaveURL(/\/staff\/claims$/);
    await expect(page.getByRole("heading", { level: 1, name: "Identity checks" })).toBeVisible();
  } else {
    await expect(page.getByRole("link", { name: "Identity checks" }).first()).toBeVisible();
  }
});

test("the programme form keeps no second list of documents: it leads to Setup, Documents", async ({ page }, info) => {
  await fullStaff(page);
  await page.goto("/staff/setup");
  await page.getByRole("link", { name: "Change: BSc Physics" }).click();
  await expect(page.getByLabel("Documents required")).toHaveCount(0);
  await expect(page.getByText("The documents a programme asks for are chosen in Setup, Documents.")).toBeVisible();
  await lookWhenShooting(page, info, "setup-programme-documents-link");
  await page.getByRole("link", { name: "Choose the documents" }).click();
  await expect(page).toHaveURL(/\/staff\/setup\/documents\?edit=33333333-3333-4333-8333-000000000001#edit$/);
});
