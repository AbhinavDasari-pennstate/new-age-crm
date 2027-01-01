import { readdirSync, rmSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { IMPORT_STORE_DIR } from "./support/env";
import { backendState, expectAccessible, resetBackend, signInAndEnrol, signInAsStaff } from "./support/helpers";

test.beforeEach(async () => {
  await resetBackend();
  rmSync(IMPORT_STORE_DIR, { recursive: true, force: true });
});

// A fair's sheet: 10 adults, 5 children and 5 rows with no date of birth, in a mixed order. Phone numbers are made up and distinct.
function fairSheet(): string {
  const rows: string[] = ["Name,Phone,Email,DOB"];
  const people: [string, string][] = [];
  for (let i = 1; i <= 10; i++) people.push([`Adult Person${i}`, `${1990 + (i % 8)}-0${1 + (i % 9)}-1${i % 9}`]);
  for (let i = 1; i <= 5; i++) people.push([`Minor Child${i}`, `${2013 - (i % 3)}-04-0${i}`]);
  for (let i = 1; i <= 5; i++) people.push([`Blank Dob${i}`, ""]);
  people.sort((a, b) => a[0].localeCompare(b[0]) * (a[0].length % 2 ? 1 : -1));
  people.forEach(([name, dob], i) => rows.push(`${name},9${String(800000000 + i * 7919).padStart(9, "0")},${name.replace(" ", ".").toLowerCase()}@mail.test,${dob}`));
  return rows.join("\n");
}
const leadsNamed = async (word: string) => (await backendState()).leads.filter((l) => String(l.first_name).includes(word) || String(l.last_name ?? "").includes(word));
const filesInStore = (): string[] => {
  try {
    return readdirSync(IMPORT_STORE_DIR, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
  } catch {
    return [];
  }
};

// R1-M9 acceptance: 10 adult rows, 5 minors and 5 rows with no date of birth write exactly 10 leads; the file is gone from the store;
// the error file holds row numbers and reasons only.
test("an import writes the adults only, names no dropped row, and leaves nothing in the store", async ({ page }) => {
  await signInAndEnrol(page, "admin@college.test");
  await page.getByRole("link", { name: "Imports" }).first().click();
  await expect(page).toHaveURL(/\/staff\/imports$/);
  await expect(page.getByText("No imports yet.")).toBeVisible();
  await expectAccessible(page);

  await page.getByLabel("Spreadsheet (CSV or Excel)").setInputFiles({ name: "fair.csv", mimeType: "text/csv", buffer: Buffer.from(fairSheet()) });
  await page.getByLabel("Where these leads came from").fill("Kochi education fair");
  await page.getByRole("button", { name: "Upload and read the sheet" }).click();
  await expect(page.getByText("The sheet was read. Choose the columns.")).toBeVisible();
  expect(filesInStore()).toEqual(["source"]);
  // The columns are guessed from the headings: the date of birth is picked.
  await expect(page.getByLabel("Date of birth (required)")).toHaveValue("3");
  await expectAccessible(page);

  await page.getByRole("button", { name: "Check the sheet" }).click();
  await expect(page.getByText("The check is done. Nothing is saved yet.")).toBeVisible();
  await expect(page.getByText("Leads to create")).toBeVisible();
  const report = await page.locator("main").innerText();
  expect(report).toMatch(/Rows read\s+20\b/);
  expect(report).toMatch(/Leads to create\s+10\b/);
  expect(report).toMatch(/Dropped: no adult date of birth\s+10\b/);
  // The sheet itself is gone after the check; only the adults are kept, with contact already sealed.
  expect(filesInStore()).toEqual(["kept.json"]);
  // Nothing about a dropped row is on the page: not a name, only that they were dropped.
  expect(report).not.toContain("Minor Child");
  expect(report).not.toContain("Blank Dob");
  await expectAccessible(page);

  // The rows left out, as a file: row numbers and reasons, nothing else.
  const csv = await (await page.request.get(page.url().replace("/staff/imports?", "/staff/imports/errors?").replace(/&done=.*$/, ""))).text();
  const lines = csv.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  expect(lines[0]).toBe("Row,Reason");
  expect(lines).toHaveLength(11);
  for (const l of lines.slice(1)) expect(l).toMatch(/^\d+,[A-Za-z ,]+$/);
  expect(csv).not.toMatch(/Minor|Blank|Adult|@|\d{9}/);

  await page.getByRole("button", { name: "Import 10 leads" }).click();
  await expect(page.getByText("The import is finished and the file is deleted.")).toBeVisible();
  expect(filesInStore()).toEqual([]);
  expect(await leadsNamed("Adult")).toHaveLength(10);
  expect(await leadsNamed("Minor")).toHaveLength(0);
  expect(await leadsNamed("Blank")).toHaveLength(0);
  const state = await backendState();
  expect(state.leads).toHaveLength(7 + 10);
  expect(state.myday.imports).toEqual([expect.objectContaining({ status: "done", source: "Kochi education fair", created: 10, dropped_dob: 10 })]);
  expect(state.myday.imports[0]?.error_rows.every((e) => e.reason === "no_adult_dob")).toBe(true);
  // Leads from an import are named with the source the person typed.
  expect(state.leads.filter((l) => l.source === "Kochi education fair")).toHaveLength(10);
  await expectAccessible(page);

  // The same sheet again: every adult is already a lead, so nothing is created.
  await page.goto("/staff/imports");
  await page.getByLabel("Spreadsheet (CSV or Excel)").setInputFiles({ name: "fair.csv", mimeType: "text/csv", buffer: Buffer.from(fairSheet()) });
  await page.getByLabel("Where these leads came from").fill("Kochi education fair, again");
  await page.getByRole("button", { name: "Upload and read the sheet" }).click();
  await page.getByRole("button", { name: "Check the sheet" }).click();
  await expect(page.getByText("Nothing can be imported from this sheet.")).toBeVisible();
  await page.getByRole("button", { name: "Cancel this import" }).click();
  await expect(page.getByText("The import was cancelled and the file deleted.")).toBeVisible();
  expect(filesInStore()).toEqual([]);
});

test("a sheet with no date of birth column cannot be checked, and the page keeps what the person had chosen", async ({ page }) => {
  await signInAndEnrol(page, "admin@college.test");
  await page.goto("/staff/imports");
  await page.getByLabel("Spreadsheet (CSV or Excel)").setInputFiles({ name: "nodob.csv", mimeType: "text/csv", buffer: Buffer.from("Name,Phone,Place\nAsha Test,9810000001,Kochi\n") });
  await page.getByLabel("Where these leads came from").fill("Walk-in list");
  await page.getByRole("button", { name: "Upload and read the sheet" }).click();
  // The person's own choice (the Place column is the city), not the guess (no guess for Place).
  const col = (field: string) => page.locator(`select[name="col_${field}"]`);
  await expect(col("city")).toHaveValue("");
  await col("city").selectOption("2");
  await page.getByRole("button", { name: "Check the sheet" }).click();
  await expect(page.getByRole("status")).toContainText("date of birth");
  await expect(page.getByRole("status")).toContainText("If the sheet has none, cancel this import, add the column and upload it again.");
  await expect(col("city")).toHaveValue("2");
  await expect(col("full_name")).toHaveValue("0");
  await expect(col("phone")).toHaveValue("1");
  // The select to look at is marked.
  await expect(col("dob")).toHaveAttribute("aria-invalid", "true");
  await expect(col("dob")).toHaveClass(/border-hot/);
  expect((await backendState()).leads).toHaveLength(7);
});

test("a counsellor has no Imports and is told whom to ask", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await expect(page.getByRole("link", { name: "Imports" })).toHaveCount(0);
  await page.goto("/staff/imports");
  await expect(page.getByText("Ask your director or administrator to import the sheet.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to the authenticator step" })).toHaveCount(0);
  await expect(page.getByLabel("Spreadsheet (CSV or Excel)")).toHaveCount(0);
});

test("an administrator who has not done the authenticator step is sent to it", async ({ page }) => {
  await signInAsStaff(page, "admin@college.test");
  await page.goto("/staff/imports");
  await expect(page.getByRole("status")).toContainText("Finish the authenticator step to import leads.");
  await expect(page.getByRole("link", { name: "Go to the authenticator step" })).toHaveAttribute("href", "/staff/mfa");
  await expect(page.getByLabel("Spreadsheet (CSV or Excel)")).toHaveCount(0);
});

test("in Hindi the file button and the consent choices are in Hindi, and the choices fit a phone", async ({ page }) => {
  await signInAndEnrol(page, "admin@college.test");
  await page.goto("/staff/imports?lang=hi");
  await expect(page.getByText("शीट चुनें")).toBeVisible();
  await expect(page.getByText("कोई फ़ाइल नहीं चुनी गई")).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({ name: "fair.csv", mimeType: "text/csv", buffer: Buffer.from("Name,Phone,DOB\n") });
  await expect(page.getByText("fair.csv")).toBeVisible();
  await expect(page.getByText("कोई फ़ाइल नहीं चुनी गई")).toHaveCount(0);
  const basis = page.locator('select[name="basis"]');
  await expect(basis.locator("option")).toHaveText(["सहमति का रिकॉर्ड नहीं", "शीट में सहमति का कॉलम", "हस्ताक्षरित सहमति फ़ॉर्म"]);
  // The select shows its whole text: nothing is cut off at the edge.
  expect(await basis.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expectAccessible(page);
});

test("in English the consent choices are short and the file control is boxed like the other fields", async ({ page }) => {
  await signInAndEnrol(page, "admin@college.test");
  await page.goto("/staff/imports");
  const basis = page.locator('select[name="basis"]');
  await expect(basis.locator("option")).toHaveText(["No consent record", "A consent column in the sheet", "Signed consent forms"]);
  expect(await basis.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const file = await page.getByLabel("Spreadsheet (CSV or Excel)").boundingBox();
  expect(file?.height ?? 0).toBeGreaterThanOrEqual(44);
});

// R3-M3: the marketing executive imports a sheet and sees the leads with contact masked and nothing else about the person.
test("a marketing executive imports a sheet and sees the leads masked, with no way to the contact", async ({ page }) => {
  await signInAndEnrol(page, "executive@college.test");
  await page.goto("/staff/imports");
  await page.getByLabel("Spreadsheet (CSV or Excel)").setInputFiles({ name: "fair.csv", mimeType: "text/csv", buffer: Buffer.from(fairSheet()) });
  await page.getByLabel("Where these leads came from").fill("Kochi education fair");
  await page.getByRole("button", { name: "Upload and read the sheet" }).click();
  await page.getByRole("button", { name: "Check the sheet" }).click();
  await page.getByRole("button", { name: "Import 10 leads" }).click();
  await expect(page.getByText("The import is finished and the file is deleted.")).toBeVisible();
  expect(await leadsNamed("Adult")).toHaveLength(10);

  await page.goto("/staff/leads");
  await expect(page.getByText("Person1", { exact: false }).first()).toBeVisible();
  const list = await page.locator("main").innerText();
  expect(list).toMatch(/x{4,}/);
  expect(list).not.toMatch(/9\d{9}|@mail\.test/);
  expect(list).not.toContain("Overdue");
  await expect(page.getByRole("button", { name: /Export/ })).toBeVisible();
  await expectAccessible(page);

  const lead = (await leadsNamed("Adult"))[0]!;
  await page.goto(`/staff/leads/${String(lead.id)}`);
  await expect(page.getByText("The history of a lead is not shown to your role.")).toBeVisible();
  await expect(page.getByText("Follow-up", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Call|Reveal|Show|Send|Add to register/ })).toHaveCount(0);
  await expect(page.getByText("Edit", { exact: true })).toHaveCount(0);
  const record = await page.locator("main").innerText();
  expect(record).not.toMatch(/9\d{9}|@mail\.test|Date of birth/);
  await expectAccessible(page);

  await page.goto(`/staff/leads/${String(lead.id)}?lang=hi`);
  await expect(page.getByText("लीड का इतिहास आपकी भूमिका को नहीं दिखाया जाता।")).toBeVisible();
});
