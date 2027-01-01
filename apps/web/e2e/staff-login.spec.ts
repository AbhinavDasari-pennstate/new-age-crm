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
  await expect(page.getByText("That code is not right")).toBeVisible();

  await page.getByLabel("6 digit code").fill(TOTP_CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/staff$/);
  await expect(page.getByText("Your roles: CRM Administrator.")).toBeVisible();
  await expect(page.getByText("authenticator step is not finished")).toHaveCount(0);

  await page.getByRole("main").getByRole("link", { name: "Users and Roles" }).click();
  await expect(page.getByText("admin@college.test")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Invite someone" })).toBeVisible();
  await expect(page.getByText("2 active staff, 1 without an authenticator.")).toBeVisible();
  await expectAccessible(page);

  // The role list shows what rbac.yaml calls each role, and nothing is chosen until the person chooses.
  const role = page.getByLabel("Role", { exact: true });
  await expect(role).toHaveValue("");
  await expect(role.locator("option")).toHaveText(["Choose a role", "Director of Admissions", "Leadership viewer", "CRM Administrator", "Data Protection and Grievance Officer", "Marketing Manager", "Marketing Executive", "Counselling Team Lead", "Admissions Counsellor", "Scrutiny Officer", "Merit and Offers Officer", "Tele-caller", "Accounts Officer"]);
  await expect(page.getByText(/^(DIR|LDR|ADM|DPO|MKM|MKE|TL|CNS|TC|SCR|MOF|ACC)$/)).toHaveCount(0);
  await page.getByLabel("College email address").fill("new.person@college.test");
  await page.getByLabel("Name", { exact: true }).fill("New Person");
  await page.getByRole("button", { name: "Invite" }).click();
  await expect(page).toHaveURL(/\/staff\/users$/);
  expect((await backendState()).invites).toHaveLength(0);
  await role.selectOption({ label: "Admissions Counsellor" });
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
  await expect(page.getByText("a***@college.test")).toBeVisible();
  await expect(page.getByText("admin@college.test")).toHaveCount(0);
  await expect(page.getByText("r***@college.test")).toBeVisible();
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

test("sign out on this device ends the session here and at Supabase Auth", async ({ page, context }) => {
  await seedAuthenticator();
  await signInAsStaff(page);
  await page.getByLabel("6 digit code").fill(TOTP_CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/staff$/);
  expect((await context.cookies()).find((c) => c.name === "na_session")?.httpOnly).toBe(true);

  await page.getByRole("button", { name: "Sign out on this device" }).click();
  await expect(page).toHaveURL(/\/staff\/sign-in\?error=signed_out$/);
  await expect(page.getByRole("status")).toContainText("signed out on this device");
  expect((await context.cookies()).find((c) => c.name === "na_session")).toBeUndefined();
  expect((await backendState()).logouts).toHaveLength(1);
  await page.goto("/staff");
  await expect(page).toHaveURL(/\/staff\/sign-in$/);
});

test("staff screens speak Hindi on request, keep the choice through sign-in, and switch back", async ({ page }) => {
  await page.goto("/staff/sign-in?lang=hi");
  await expect(page.getByRole("heading", { level: 1, name: "स्टाफ़ साइन इन" })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("link", { name: "Google से साइन इन करें" }).click();
  await page.getByRole("link", { name: "admin@college.test" }).click();

  await expect(page).toHaveURL(/\/staff\/mfa$/);
  await expect(page.getByRole("heading", { level: 1, name: "अपना ऑथेंटिकेटर सेट करें" })).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel("6 अंकों का कोड").fill("000000");
  await page.getByRole("button", { name: "आगे बढ़ें" }).click();
  await expect(page.getByText("यह कोड सही नहीं है।")).toBeVisible();
  await page.getByRole("link", { name: "English" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Set up your authenticator" })).toBeVisible();
  await page.getByRole("link", { name: "हिन्दी" }).click();
  await page.getByLabel("6 अंकों का कोड").fill(TOTP_CODE);
  await page.getByRole("button", { name: "आगे बढ़ें" }).click();

  await expect(page).toHaveURL(/\/staff$/);
  await expect(page.getByRole("heading", { level: 1, name: "स्टाफ़" })).toBeVisible();
  await expect(page.getByText("आपकी भूमिकाएँ: सीआरएम प्रशासक।")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("main").getByRole("link", { name: "उपयोगकर्ता और भूमिकाएँ" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "उपयोगकर्ता और भूमिकाएँ" })).toBeVisible();
  await expect(page.getByText("2 सक्रिय स्टाफ़, 1 बिना ऑथेंटिकेटर के।")).toBeVisible();
  await expect(page.getByRole("heading", { name: "किसी को आमंत्रित करें" })).toBeVisible();
  await expect(page.getByLabel("भूमिका", { exact: true }).first()).toHaveValue("");
  await expectAccessible(page);

  await page.getByLabel("कॉलेज का ईमेल पता").fill("new.person@college.test");
  await page.getByLabel("नाम", { exact: true }).fill("New Person");
  await page.getByLabel("भूमिका", { exact: true }).first().selectOption({ label: "प्रवेश काउंसलर" });
  await page.getByRole("button", { name: "आमंत्रित करें" }).click();
  await expect(page.getByRole("status")).toContainText("निमंत्रण दर्ज हो गया।");
  await page.getByRole("link", { name: "English" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Users and Roles" })).toBeVisible();
  await expect(page.getByRole("button", { name: "End Admissions Counsellor for Ravi Counsellor" })).toBeVisible();

  await page.getByRole("link", { name: "हिन्दी" }).click();
  await page.getByRole("button", { name: "इस डिवाइस पर साइन आउट करें" }).click();
  await expect(page).toHaveURL(/\/staff\/sign-in\?error=signed_out&lang=hi$/);
  await expect(page.getByRole("status")).toContainText("आप इस डिवाइस पर साइन आउट हो गए हैं।");
});

test("a refused staff account is told so in the language it started in", async ({ page }) => {
  await page.goto("/staff/sign-in?lang=hi");
  await page.getByRole("link", { name: "Google से साइन इन करें" }).click();
  await page.getByRole("link", { name: "stranger@college.test" }).click();
  await expect(page).toHaveURL(/\/staff\/sign-in\?error=no_invitation&lang=hi$/);
  await expect(page.getByRole("status")).toContainText("इस खाते के लिए कोई निमंत्रण नहीं है।");
});

test("Users and Roles uses the width on a desk: two forms side by side, and each person on one line", async ({ page }, info) => {
  await seedAuthenticator();
  await signInAsStaff(page);
  await page.getByLabel("6 digit code").fill(TOTP_CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.goto("/staff/users");
  const invite = await page.getByRole("heading", { name: "Invite someone" }).boundingBox();
  const add = await page.getByRole("heading", { name: "Add a role to someone" }).boundingBox();
  const ravi = page.getByRole("listitem").filter({ hasText: "Ravi Counsellor" });
  const [name, close] = [await ravi.getByText("Ravi Counsellor").boundingBox(), await ravi.getByRole("button", { name: "Close access for Ravi Counsellor" }).boundingBox()];
  if (info.project.name === "desktop-1440") {
    expect(Math.abs((invite?.y ?? 0) - (add?.y ?? 99))).toBeLessThan(4);
    expect((add?.x ?? 0) - (invite?.x ?? 0)).toBeGreaterThan(300);
    expect(Math.abs((name?.y ?? 0) - (close?.y ?? 99))).toBeLessThan(40);
    expect((close?.x ?? 0) - (name?.x ?? 0)).toBeGreaterThan(400);
    // The title does not sit on the search field.
    const search = await page.getByRole("search").boundingBox();
    const title = await page.getByRole("heading", { level: 1, name: "Users and Roles" }).boundingBox();
    expect((title?.y ?? 0) - ((search?.y ?? 0) + (search?.height ?? 0))).toBeGreaterThanOrEqual(8);
  } else {
    expect((add?.y ?? 0) - (invite?.y ?? 0)).toBeGreaterThan(100);
  }
});

