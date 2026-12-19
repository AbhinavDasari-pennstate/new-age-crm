import { expect, test, type Page } from "@playwright/test";
import { APP, TOTP_CODE } from "./support/env";
import { backendState, expectAccessible, resetBackend, signInAsStaff } from "./support/helpers";
import { LINK } from "./support/parent";

test.beforeEach(resetBackend);

async function fullAdmin(page: Page): Promise<void> {
  await signInAsStaff(page);
  await page.getByLabel("6 digit code").fill(TOTP_CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/staff$/);
}

test("the parent path opens only when an administrator records the lawyer sign-off, and closes when it is cleared", async ({ page, browser }) => {
  await fullAdmin(page);
  await page.goto("/staff/setup/parent-path");
  await expect(page.getByRole("heading", { level: 1, name: "Parent-led enquiries" })).toBeVisible();
  await expect(page.getByTestId("parent-path-state")).toContainText("Closed");
  await expectAccessible(page);

  const visitor = await (await browser.newContext({ baseURL: APP, viewport: page.viewportSize() })).newPage();
  await visitor.goto(LINK);
  await expect(visitor.getByRole("heading", { level: 1, name: "Parent-led enquiries are not open yet" })).toBeVisible();

  // A DigiLocker reference without the sign-off is refused.
  await page.getByLabel("DigiLocker approval reference").fill("dl-ref-1");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("A DigiLocker reference needs the sign-off reference too.")).toBeVisible();
  expect((await backendState()).parent.path).toEqual({ signoff: null, digilocker: null });

  await page.getByLabel("Sign-off reference").fill("signoff-2026-12");
  await page.getByLabel("DigiLocker approval reference").fill("");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(page.getByTestId("parent-path-state")).toContainText("Open, with a declaration");
  expect((await backendState()).parent.path).toEqual({ signoff: "signoff-2026-12", digilocker: null });
  expect((await backendState()).parent.audit.map((a) => a.action)).toEqual(["parent_path_set"]);
  await visitor.goto(LINK);
  await expect(visitor.getByRole("heading", { level: 1, name: "Start an enquiry for your child" })).toBeVisible();

  await page.getByRole("button", { name: "Clear and close the path" }).click();
  await expect(page.getByTestId("parent-path-state")).toContainText("Closed");
  await visitor.goto(LINK);
  await expect(visitor.getByRole("heading", { level: 1, name: "Parent-led enquiries are not open yet" })).toBeVisible();
});

// A DigiLocker reference on file does not make DigiLocker work: with no adapter set up on the server, parents are asked for the declaration,
// and Setup says so instead of claiming DigiLocker is in use.
test("Setup reads the same rule the parent page does, and fits a 360 px phone", async ({ page }) => {
  await fullAdmin(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/staff/setup/parent-path");
  await page.getByLabel("Sign-off reference").fill("signoff-2026-12");
  await page.getByLabel("DigiLocker approval reference").fill("dl-ref-1");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  // The e2e server has a DigiLocker stand-in set up, so here it is in use.
  await expect(page.getByTestId("parent-path-state")).toContainText("Open, with DigiLocker");
  await expectAccessible(page);
  // The Setup home leads to this page, on a phone too.
  await page.goto("/staff/setup");
  await page.getByRole("main").getByRole("link", { name: "Parent-led enquiries" }).click();
  await expect(page).toHaveURL(/\/staff\/setup\/parent-path/);
});
