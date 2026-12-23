// Fetching a document from DigiLocker, against the fake backend and its stand-in gateway, with the real routes, folder
// store and scan pass. The stand-in proves nothing about the real DigiLocker, and the fake nothing about the database's
// rules; the SQL tests do that.
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { applicant, documentsState, row, scan, seed, status, store } from "./support/documents";
import { APP, FAKE } from "./support/env";
import { backendState, digilockerPerson, expectAccessible, openParentPath, resetBackend } from "./support/helpers";
import { shot } from "./support/look";
import { childDetails, consent, readyParent } from "./support/parent";

test.beforeEach(resetBackend);

const APPLICATION = "00000000-0000-4000-8000-0000000000d1";
const marksheet = readFileSync(path.join(__dirname, "../../../packages/core/src/documents/fixtures/chromium-marksheet.pdf"));
const fetchButton = (page: Page, type: string) => row(page, type).getByRole("button", { name: /DigiLocker/ });
const CHECKING = "Checking the file. This usually takes a minute.";

/** A signed-in applicant with one open application, at a college that may fetch from DigiLocker. */
async function ready(page: Page, data: Parameters<typeof seed>[0] = {}): Promise<void> {
  await applicant(page);
  await seed({ digilocker: true, applications: [{ id: APPLICATION }], ...data });
  await page.goto("/account/documents");
}

test("a marksheet is fetched, checked like any file, and then says who issued it", async ({ page }, info) => {
  await ready(page);
  // Only for the types DigiLocker gives.
  await expect(fetchButton(page, "class_12")).toHaveText("Fetch from DigiLocker");
  await expect(fetchButton(page, "class_12")).toHaveAccessibleName("Fetch from DigiLocker: Class 12 marksheet");
  await expect(fetchButton(page, "photo")).toHaveCount(0);
  await expect(fetchButton(page, "passport")).toHaveCount(0);
  // The filled button is only where the college is waiting: not on a row that is asked of some people only.
  const primary = (type: string) => row(page, type).locator("label").evaluate((el) => el.className.includes("bg-pri"));
  expect([await primary("class_12"), await primary("income_certificate"), await primary("passport")]).toEqual([true, false, false]);
  await expectAccessible(page);
  await row(page, "class_12").scrollIntoViewIfNeeded();
  await shot(page, info, "digilocker-both-buttons");

  await fetchButton(page, "class_12").click();
  await expect(page).toHaveURL(`${APP}/account/documents?dl=ok&doc=class_12&app=${APPLICATION}#application-${APPLICATION}`);
  await expect(page.getByText("Class 12 marksheet: fetched from DigiLocker. We are checking the file.")).toBeVisible();
  await expect(status(page, "class_12")).toHaveText(CHECKING);
  // Nothing to fetch while this one is looked at, or once its issuer is the one who says so.
  await expect(fetchButton(page, "class_12")).toHaveCount(0);
  await expectAccessible(page);
  await shot(page, info, "digilocker-back");

  expect((await scan()).clean).toBe(1);
  await expect(status(page, "class_12")).toHaveText("Issuer verified: CBSE (from DigiLocker).", { timeout: 15_000 });
  // The line that said it was being checked goes once it is not.
  await expect(page.getByText(/We are checking the file/)).toHaveCount(0);
  await expect(fetchButton(page, "class_12")).toHaveCount(0);
  const [doc] = (await documentsState()).documents;
  expect([doc!.source, doc!.issuer, doc!.type, doc!.verification, doc!.uploadedAt !== null]).toEqual(["digilocker", "CBSE", "class_12", "pending", true]);
  expect(Buffer.from((await store().store.get(doc!.key))!).equals(marksheet)).toBe(true);
  await expectAccessible(page);
  await row(page, "class_12").scrollIntoViewIfNeeded();
  await shot(page, info, "digilocker-issuer-verified");
});

test("another person's name, or another date of birth, stores nothing", async ({ page }, info) => {
  await ready(page);
  await digilockerPerson("Someone Else", "1980-01-01");
  await fetchButton(page, "class_12").click();
  await expect(page.getByRole("alert").filter({ hasText: "Class 12 marksheet" })).toHaveText(
    "Class 12 marksheet: the name on it in DigiLocker is not the name on this application, so we did not take it. Send a file instead.",
  );
  await expect(status(page, "class_12")).toHaveText("Not sent yet.");
  await expectAccessible(page);
  await shot(page, info, "digilocker-name-mismatch");

  await digilockerPerson("Meera Rao", "1979-12-31");
  await fetchButton(page, "class_12").click();
  await expect(page.getByRole("alert").filter({ hasText: "date of birth" })).toBeVisible();
  expect((await documentsState()).documents).toEqual([]);
});

test("a document with an Aadhaar number inside is turned away after the check", async ({ page }) => {
  await ready(page, { wallet: [{ ref: "dl-10", type: "class_10", issuer: "CBSE", file: "chromium-aadhaar.pdf" }] });
  await fetchButton(page, "class_10").click();
  await expect(status(page, "class_10")).toHaveText(CHECKING);
  expect((await scan()).refused).toBe(1);
  await expect(status(page, "class_10")).toContainText("We found a number that looks like an Aadhaar number", { timeout: 15_000 });
  await expectAccessible(page);
});

test("not approved, or not there: said in a line, and nothing is stored", async ({ page }) => {
  await ready(page);
  await fetchButton(page, "class_10").click();
  await expect(page.getByRole("alert").filter({ hasText: "Class 10" })).toHaveText("Class 10 marksheet: it is not in your DigiLocker. Send a file instead.");
  await fetch(`${FAKE}/__test/digilocker-declines`);
  await fetchButton(page, "class_12").click();
  await expect(page.getByRole("alert").filter({ hasText: "Class 12" })).toHaveText("Class 12 marksheet: you did not approve it in DigiLocker, so nothing was fetched. Send a file instead.");
  expect((await documentsState()).documents).toEqual([]);
  await expectAccessible(page);
});

test("no button where the college has no approval, and nothing said for words the address made up", async ({ page }) => {
  await ready(page, { digilocker: false });
  await expect(status(page, "class_12")).toHaveText("Not sent yet.");
  await expect(page.getByRole("button", { name: /DigiLocker/ })).toHaveCount(0);
  const app = `app=${APPLICATION}`;
  for (const query of [`dl=ok&doc=aadhaar&${app}`, `dl=ok&doc=passport&${app}`, `dl=hello&doc=class_12&${app}`, `dl=ok&${app}`, "dl=none&doc=class_12", "dl=none&doc=class_12&app=00000000-0000-4000-8000-0000000000d2"]) {
    await page.goto(`/account/documents?${query}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText(/fetched from DigiLocker|in your DigiLocker/)).toHaveCount(0);
  }
});

test("a callback nobody started stores nothing", async ({ page }) => {
  await ready(page);
  await page.goto("/api/v1/digilocker/callback?code=dl-ok&state=made-up");
  await expect(page).not.toHaveURL(/dl=/);
  // A real start, and then a way back that is not the one DigiLocker was given.
  const started = await page.request.post("/api/v1/digilocker/start", { form: { for: "documents", application_id: APPLICATION, doc_type: "class_12", lang: "en" }, headers: { origin: APP }, maxRedirects: 0 });
  expect(started.headers().location).toContain("scope=documents");
  await page.goto("/api/v1/digilocker/callback?code=dl-ok&state=made-up");
  await expect(page).toHaveURL(/\/account\/documents$/);
  await expect(status(page, "class_12")).toHaveText("Not sent yet.");
  expect((await documentsState()).documents).toEqual([]);
});

test("a parent fetches for one of two children, and is told about that one", async ({ page }, info) => {
  await openParentPath();
  await readyParent(page);
  await consent(page);
  await childDetails(page, "Maya");
  await expect(page).toHaveURL(/\/account\?added=/);
  await page.getByRole("link", { name: "Add another child" }).click();
  await consent(page);
  await childDetails(page, "Arjun");
  await expect(page).toHaveURL(/\/account\?added=/);
  const children = (await backendState()).parent.children;
  await seed({
    digilocker: true,
    applications: children.map((c, i) => ({ id: `00000000-0000-4000-8000-0000000000c${i}`, owner: c.ownerId, child: c.firstName, name: `${c.firstName} Rao`, number: `NA-APP-2027-0${20 + i}`, required: [{ type: "class_12", for: "all" }] })),
  });
  await digilockerPerson("Arjun Rao", "1980-01-01");
  await page.goto("/account/documents");
  const maya = page.getByRole("region", { name: "Maya: application NA-APP-2027-020" });
  const arjun = page.getByRole("region", { name: "Arjun: application NA-APP-2027-021" });
  // Arjun's DigiLocker, for Maya's application.
  await page.getByRole("button", { name: "Fetch from DigiLocker: Class 12 marksheet (Maya)" }).click();
  await expect(maya.getByRole("alert")).toContainText("the name on it in DigiLocker is not the name on this application");
  await expect(arjun.getByRole("alert")).toHaveCount(0);
  await expectAccessible(page);
  await shot(page, info, "digilocker-two-children");
  await page.getByRole("button", { name: "Fetch from DigiLocker: Class 12 marksheet (Arjun)" }).click();
  await expect(arjun.getByText("Class 12 marksheet: fetched from DigiLocker. We are checking the file.")).toBeInViewport();
  await expect(maya.getByText(/fetched from DigiLocker/)).toHaveCount(0);
  expect((await documentsState()).documents.map((d) => [d.applicationId, d.source])).toEqual([["00000000-0000-4000-8000-0000000000c1", "digilocker"]]);
  await expect(arjun.getByTestId("status")).toHaveText(CHECKING);
  await expect(maya.getByTestId("status")).toHaveText("Not sent yet.");
  await expectAccessible(page);
});

test("Hindi: the button, and the line after coming back", async ({ page }) => {
  await ready(page);
  await page.goto("/account/documents?lang=hi");
  await expect(fetchButton(page, "class_10")).toHaveText("DigiLocker से लाएँ");
  await fetchButton(page, "class_10").click();
  await expect(page).toHaveURL(/lang=hi/);
  await expect(page.getByRole("alert").filter({ hasText: "DigiLocker" })).toHaveText("कक्षा 10 की अंकतालिका: यह आपके DigiLocker में नहीं है। इसकी जगह फ़ाइल भेजें।");
  await expectAccessible(page);
});
