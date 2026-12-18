import { expect, test } from "@playwright/test";
import { APP, TOTP_CODE } from "./support/env";
import { backendState, expectAccessible, resetBackend, seedAuthenticator, signInAsStaff } from "./support/helpers";

test.beforeEach(resetBackend);

test("staff sign in with the college account, set up the authenticator, then see everything", async ({ page }) => {
  await page.goto("/staff/sign-in");
  await expectAccessible(page);
  await signInAsStaff(page);

  await expect(page).toHaveURL(/\/staff\/mfa$/);
  await expect(page.getByRole("heading", { name: "Set up your authenticator" })).toBeVisible();
  await expect(page.getByAltText("QR code for your authenticator app")).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel("6 digit code").fill("000000");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("status")).toContainText("not right");

  await page.getByLabel("6 digit code").fill(TOTP_CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/staff$/);
  await expect(page.getByText("Your roles: ADM.")).toBeVisible();
  await expect(page.getByText("authenticator step is not finished")).toHaveCount(0);

  await page.getByRole("link", { name: "Users and Roles" }).click();
  await expect(page.getByRole("cell", { name: "admin@college.test" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Invite someone" })).toBeVisible();
  await expect(page.getByText("2 active staff, 1 without an authenticator.")).toBeVisible();
  await expectAccessible(page);

  await page.getByLabel("College email address").fill("new.person@college.test");
  await page.getByLabel("Name", { exact: true }).fill("New Person");
  await page.getByRole("button", { name: "Invite" }).click();
  await expect(page.getByRole("status")).toContainText("Invitation recorded.");
  expect((await backendState()).invites).toHaveLength(1);
});

test("a staff member who skips the authenticator step sees masked details and no actions", async ({ page }) => {
  await signInAsStaff(page);
  await expect(page).toHaveURL(/\/staff\/mfa$/);

  await page.goto("/staff/users");
  await expect(page.getByRole("heading", { name: "Users and Roles" })).toBeVisible();
  await expect(page.getByRole("status")).toContainText("authenticator step is not finished");
  await expect(page.getByRole("cell", { name: "a***@college.test" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "admin@college.test" })).toHaveCount(0);
  await expect(page.getByRole("cell", { name: "r***@college.test" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Invite someone" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^(End|Close access)/ })).toHaveCount(0);

  // Even a hand-made post is refused by the database (the fake mirrors api.invite_staff), and nothing is recorded.
  const res = await page.request.post("/staff/users/action", { form: { action: "invite", email: "x@college.test", name: "X", role: "CNS" }, maxRedirects: 0, headers: { origin: APP } });
  expect(res.headers().location).toContain("/staff/users?error=forbidden");
  expect((await backendState()).invites).toHaveLength(0);
});

test("a returning staff member with an authenticator is asked for the code only", async ({ page }) => {
  await seedAuthenticator();
  await signInAsStaff(page, "admin@college.test", "Microsoft");
  await expect(page.getByRole("heading", { name: "Enter your authenticator code" })).toBeVisible();
  await expect(page.getByAltText("QR code for your authenticator app")).toHaveCount(0);
  await page.getByLabel("6 digit code").fill(TOTP_CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/staff$/);
});

test("an account with no invitation is turned away and gets no session", async ({ page, context }) => {
  await signInAsStaff(page, "stranger@college.test");
  await expect(page).toHaveURL(/\/staff\/sign-in\?error=no_invitation$/);
  await expect(page.getByRole("status")).toContainText("no invitation");
  expect((await context.cookies()).find((c) => c.name === "na_session")).toBeUndefined();
  await page.goto("/staff");
  await expect(page).toHaveURL(/\/staff\/sign-in$/);
});

test("log out on this device ends the session here and at Supabase Auth", async ({ page, context }) => {
  await seedAuthenticator();
  await signInAsStaff(page);
  await page.getByLabel("6 digit code").fill(TOTP_CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/staff$/);
  expect((await context.cookies()).find((c) => c.name === "na_session")?.httpOnly).toBe(true);

  await page.getByRole("button", { name: "Log out on this device" }).click();
  await expect(page).toHaveURL(/\/staff\/sign-in\?error=signed_out$/);
  await expect(page.getByRole("status")).toContainText("logged out on this device");
  expect((await context.cookies()).find((c) => c.name === "na_session")).toBeUndefined();
  expect((await backendState()).logouts).toHaveLength(1);
  await page.goto("/staff");
  await expect(page).toHaveURL(/\/staff\/sign-in$/);
});
