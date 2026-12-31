// R2-M5: the administrator gives a scrutiny role with its programmes in one go.
import { expect, test, type Page } from "@playwright/test";
import { TOTP_CODE } from "./support/env";
import { backendState, resetBackend, seedAuthenticator, signInAsStaff } from "./support/helpers";
import { expectFits, lookWhenShooting } from "./support/look";

test.beforeEach(resetBackend);

async function signInAdmin(page: Page): Promise<void> {
  await seedAuthenticator();
  await signInAsStaff(page);
  await page.getByLabel("6 digit code").fill(TOTP_CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/staff$/);
  await page.goto("/staff/users");
}

test("a scrutiny officer is invited with programmes, and an empty choice is refused with a sentence", async ({ page }, info) => {
  await signInAdmin(page);
  const form = page.locator("form", { has: page.getByRole("button", { name: "Invite" }) });
  const programmes = form.getByRole("group", { name: "Programmes" });
  await expect(programmes).toBeHidden();
  await form.getByLabel("Role", { exact: true }).selectOption("CNS");
  await expect(programmes).toBeHidden();
  await form.getByLabel("Role", { exact: true }).selectOption("SCR");
  await expect(programmes).toBeVisible();
  await expect(programmes).toContainText("Only for Scrutiny Officer and Merit and Offers Officer. Choose at least one.");
  await form.getByLabel("College email address").fill("new.officer@college.test");
  await form.getByLabel("Name", { exact: true }).fill("New Officer");
  // Nothing is posted, so nothing typed is lost: the browser says why on the first box.
  // Found by name, not by role: the choice is hidden for other roles.
  const first = form.locator('input[name="programme"]').first();
  const why = () => first.evaluate((el: HTMLInputElement) => el.validationMessage);
  await expect.poll(why).toBe("Choose at least one programme for this role.");
  await form.getByRole("button", { name: "Invite" }).click();
  await expect(first).toBeFocused();
  await expect(page).toHaveURL(/\/staff\/users$/);
  await expect(form.getByLabel("College email address")).toHaveValue("new.officer@college.test");
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue("New Officer");
  // Another role, and the box asks for nothing.
  await form.getByLabel("Role", { exact: true }).selectOption("CNS");
  await expect.poll(why).toBe("");
  await form.getByLabel("Role", { exact: true }).selectOption("SCR");
  await programmes.getByRole("checkbox").nth(1).check();
  await expect.poll(why).toBe("");
  await programmes.getByRole("checkbox").nth(1).uncheck();
  await expect.poll(why).not.toBe("");
  // The second form holds it too.
  const grant = page.locator("form", { has: page.getByRole("button", { name: "Request" }) });
  await grant.getByLabel("Role to add").selectOption("MOF");
  await expect.poll(() => grant.getByRole("checkbox").first().evaluate((el: HTMLInputElement) => el.validationMessage)).not.toBe("");
  expect((await backendState()).invites).toHaveLength(0);

  // The server's refusal, which a browser without JavaScript gets.
  await page.goto("/staff/users?error=programmes&on=invite&role=SCR");
  await expect(page.getByRole("status")).toContainText("Choose at least one programme for this role.");
  await expect(programmes).toBeVisible();
  await expect(programmes).toHaveAccessibleDescription(/Choose at least one programme for this role\./);
  await expectFits(page);
  await lookWhenShooting(page, info, "users-programmes-missing");
  await page.goto("/staff/users");
  await form.getByLabel("Role", { exact: true }).selectOption("SCR");

  await form.getByLabel("College email address").fill("new.officer@college.test");
  await form.getByLabel("Name", { exact: true }).fill("New Officer");
  await first.check();
  await programmes.getByRole("checkbox").nth(1).check();
  await form.getByRole("button", { name: "Invite" }).click();
  await expect(page.getByRole("status")).toContainText("Invitation recorded.");
  const { invites, programmes: all } = await backendState();
  expect(invites).toEqual([{ p_email: "new.officer@college.test", p_name: "New Officer", p_role_code: "SCR", p_programme_ids: [all[0]!.id, all[1]!.id] }]);
});

test("a person with two scrutiny roles shows both with their programmes, and End says which one it ends", async ({ page }, info) => {
  await signInAdmin(page);
  const names = (await backendState()).programmes.map((p: { name: string }) => p.name);
  const give = async (index: number) => {
    const form = page.locator("form", { has: page.getByRole("button", { name: "Request" }) });
    await form.getByLabel("Person").selectOption({ label: "Ravi Counsellor" });
    await form.getByLabel("Role to add").selectOption("SCR");
    await form.getByRole("group", { name: "Programmes" }).getByRole("checkbox").nth(index).check();
    await form.getByRole("button", { name: "Request" }).click();
    await expect(page.getByRole("status")).toContainText("Request recorded.");
  };
  await give(0);
  await give(1);
  for (const n of names.slice(0, 2)) await expect(page.getByRole("button", { name: `End Scrutiny Officer (${n}) for Ravi Counsellor` })).toBeVisible();
  await expectFits(page);
  await lookWhenShooting(page, info, "users-two-scrutiny-roles");
  await page.goto("/staff/users?lang=hi");
  await expect(page.getByRole("listitem").filter({ hasText: "Ravi Counsellor" }).locator("b").filter({ hasText: "जाँच अधिकारी" })).toHaveCount(2);
  await expect(page.getByLabel("भूमिका", { exact: true }).locator('option[value="CNS"]')).toHaveText("प्रवेश काउंसलर");
});

// The choice is in the page without JavaScript too: :has shows it, and the server refuses an empty one.
test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("the programme choice shows for the role and is posted", async ({ page }) => {
    await signInAdmin(page);
    const form = page.locator("form", { has: page.getByRole("button", { name: "Invite" }) });
    await form.getByLabel("Role", { exact: true }).selectOption("MOF");
    await expect(form.getByRole("group", { name: "Programmes" })).toBeVisible();
    await form.getByLabel("College email address").fill("merit2@college.test");
    await form.getByLabel("Name", { exact: true }).fill("Merit Two");
    // Without the script the server refuses an empty choice.
    await form.getByRole("button", { name: "Invite" }).click();
    await expect(page.getByRole("status")).toContainText("Choose at least one programme for this role.");
    await form.getByLabel("College email address").fill("merit2@college.test");
    await form.getByLabel("Name", { exact: true }).fill("Merit Two");
    await form.getByRole("group", { name: "Programmes" }).getByRole("checkbox").first().check();
    await form.getByRole("button", { name: "Invite" }).click();
    await expect(page.getByRole("status")).toContainText("Invitation recorded.");
  });
});
