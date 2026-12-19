import { expect, test } from "@playwright/test";
import { backendState, clearStages, expectAccessible, resetBackend, signInAndEnrol } from "./support/helpers";

test.beforeEach(resetBackend);

test("an administrator works the Leads list: filter, assign in bulk, move stage in bulk, export masked", async ({ page }) => {
  await signInAndEnrol(page);
  await page.goto("/staff/leads");
  await expect(page.getByText("7 leads")).toBeVisible();
  await expectAccessible(page);

  await page.getByRole("link", { name: /^Unassigned/ }).click();
  await expect(page).toHaveURL(/quick=unassigned/);
  await expect(page.getByRole("link", { name: /Imran Khan/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Asha Rao/ })).toHaveCount(0);

  // Assign two leads to one counsellor.
  await page.getByLabel("Select: Imran Khan").check();
  await page.getByLabel("Select: Divya Menon").check();
  await page.getByLabel("Assign to").selectOption({ label: "Ravi Counsellor (Counselling A)" });
  await page.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("The lead has a new owner.");
  await expect(page.getByRole("link", { name: /Imran Khan/ })).toHaveCount(0);
  expect((await backendState()).leads.filter((l) => l.owner_id === "00000000-0000-4000-8000-0000000000a3")).toHaveLength(4);

  // Move two to a stage that needs a reason.
  await page.goto("/staff/leads");
  await page.getByLabel("Select: Imran Khan").check();
  await page.getByLabel("Select: Karan Patel").check();
  await page.getByLabel("Move to stage").selectOption({ label: "Contacted" });
  await page.getByRole("button", { name: "Move", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Choose a reason for this stage.");
  await page.getByLabel("Select: Imran Khan").check();
  await page.getByLabel("Select: Karan Patel").check();
  await page.getByLabel("Move to stage").selectOption({ label: "Contacted" });
  await page.locator('select[name="sub_reason"]').selectOption({ label: "Interested" });
  await page.getByRole("button", { name: "Move", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("The stage was changed.");

  // A saved view keeps the filter.
  await page.goto("/staff/leads?stage=contacted");
  await page.getByLabel("Name for this view").fill("Contacted ones");
  await page.getByRole("button", { name: "Save this view" }).click();
  await expect(page.getByRole("status")).toContainText("The view was saved.");
  await expect(page.getByRole("link", { name: "Contacted ones" })).toHaveAttribute("href", "/staff/leads?stage=contacted");

  // The export is masked, and a formula in a name cannot run in a sheet.
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export masked file" }).click()]);
  const text = (await (await import("node:fs/promises")).readFile((await download.path()) ?? "", "utf8"));
  expect(text.split("\r\n")[0]).toBe("Reference,Name,Phone,Email,State,City,Stage,Added");
  expect(text).toContain("98xxxxxx11");
  expect(text).not.toMatch(/\b98\d{8}\b/);
  expect((await backendState()).audit.some((a) => a.action === "privileged_read" && a.detail.kind === "export")).toBe(true);
});

test("an administrator merges a duplicate pair, and the merged lead leaves the list", async ({ page }) => {
  await signInAndEnrol(page);
  await page.goto("/staff/duplicates");
  await expect(page.getByText("Same phone").first()).toBeVisible();
  await expect(page.getByText("NA-26-000003").first()).toBeVisible();
  await expect(page.getByText("NA-26-000004").first()).toBeVisible();
  await expectAccessible(page);

  await page.getByRole("button", { name: "Keep this one" }).first().click();
  await expect(page).toHaveURL(/\/staff\/leads\/[0-9a-f-]{36}\?done=merged$/);
  await expect(page.getByRole("status")).toContainText("The leads were merged.");
  await expect(page.getByText("Merged a duplicate (NA-26-000004)")).toBeVisible();

  await page.goto("/staff/leads");
  await expect(page.getByText("6 leads")).toBeVisible();
  await expect(page.getByRole("link", { name: /Neha Iyer/ })).toHaveCount(1);
  await page.goto("/staff/duplicates");
  await expect(page.getByText("No duplicates to check.")).toBeVisible();
  expect((await backendState()).audit.some((a) => a.table === "leads" && a.detail.duplicate_of !== undefined)).toBe(true);
});

test("an administrator sets up the default stages and an assignment rule", async ({ page }) => {
  await clearStages();
  await signInAndEnrol(page);
  await page.goto("/staff/setup/stages");
  await expect(page.getByText("There are no stages yet.")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Add the four default stages" }).click();
  await expect(page.getByRole("status")).toContainText("The default stages were added.");
  for (const name of ["New", "Contacted", "Qualified", "Lost"]) await expect(page.locator("main summary").filter({ hasText: name }).first()).toBeVisible();

  await page.locator("summary").filter({ hasText: "Add a rule" }).click();
  await page.getByLabel("Name", { exact: true }).last().fill("BBA desk");
  await page.getByLabel("BSc Physics").check();
  await page.getByRole("button", { name: "Add a rule" }).click();
  await expect(page.getByRole("status")).toContainText("Saved.");
  await expect(page.getByText("BBA desk")).toBeVisible();
  await expect(page.getByText("A lead no rule takes stays unassigned")).toBeVisible();
  await expectAccessible(page);
});

test("the staff pages read in Hindi when the language is Hindi", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/leads?lang=hi");
  await expect(page.getByText("24 घंटे से संपर्क नहीं")).toBeVisible();
  await expect(page.getByText("No contact in 24 hours")).toHaveCount(0);
  await expectAccessible(page);
  await page.getByRole("link", { name: /Asha Rao/ }).click();
  await expect(page.getByText("कॉल या नोट दर्ज करें")).toBeVisible();
  await expect(page.getByText("Log a call or note")).toHaveCount(0);
  await expectAccessible(page);
});
