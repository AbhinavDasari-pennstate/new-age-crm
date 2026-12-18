import { expect, test } from "@playwright/test";
import { backendState, expectAccessible, resetBackend } from "./support/helpers";

test.beforeEach(resetBackend);

test("an applicant signs in with an emailed code", async ({ page, context }) => {
  await page.goto("/sign-in");
  await expectAccessible(page);
  await page.getByLabel("Email", { exact: true }).check();
  await page.getByLabel("Mobile number or email address").fill("Asha.Rao@Example.com");
  await page.getByRole("button", { name: "Send code" }).click();

  await expect(page).toHaveURL(/\/sign-in\/verify$/);
  await expect(page.getByText("We sent a code to a•••@example.com")).toBeVisible();
  await expectAccessible(page);
  const [mail] = (await backendState()).outbox;
  expect(mail?.to).toBe("asha.rao@example.com");

  await page.getByLabel("Code").fill("000000");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("status")).toContainText("not right");

  await page.getByLabel("Code").fill(mail?.code ?? "");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole("heading", { name: "You are signed in" })).toBeVisible();
  expect((await context.cookies()).find((c) => c.name === "na_session")?.httpOnly).toBe(true);
});

test("a phone code goes through Supabase Auth's SMS hook to the DLT gateway with the registered template", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Mobile number or email address").fill("98765 43210");
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page).toHaveURL(/\/sign-in\/verify$/);
  const state = await backendState();
  expect(state.sms).toHaveLength(1);
  expect(state.sms[0]).toMatchObject({ to: "+919876543210", senderId: "NWAGEC", templateId: "1107000000000000001" });
  expect(state.sms[0]?.text).toBe(`${state.outbox[0]?.code} is your New Age sign-in code.`);
});

test("a request with no Turnstile token is refused and nothing is sent", async ({ page }) => {
  await page.route("**/turnstile/api.js", (route) => route.abort());
  await page.goto("/sign-in");
  await page.getByLabel("Mobile number or email address").fill("9876543210");
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page).toHaveURL(/\/sign-in\?error=captcha_required$/);
  await expect(page.getByRole("status")).toContainText("Complete the check");
  const state = await backendState();
  expect(state.outbox).toEqual([]);
  expect(state.sms).toEqual([]);
});

test("asking again at once is refused, and five wrong codes lock the number", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Mobile number or email address").fill("9876543210");
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page).toHaveURL(/\/sign-in\/verify$/);

  await page.goto("/sign-in");
  await page.getByLabel("Mobile number or email address").fill("+91 98765 43210");
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page).toHaveURL(/\/sign-in\?error=rate_limited&wait=\d+$/);
  await expect(page.getByRole("status")).toContainText("Too many codes");
  expect((await backendState()).sms).toHaveLength(1);

  await page.goBack();
  await page.goto("/sign-in/verify");
  for (let i = 0; i < 5; i++) {
    await page.getByLabel("Code").fill("000000");
    await page.getByRole("button", { name: "Sign in" }).click();
  }
  await expect(page.getByRole("status")).toContainText("Too many wrong codes");
});

test("a signed-in applicant can log out on this device", async ({ page, context }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Email", { exact: true }).check();
  await page.getByLabel("Mobile number or email address").fill("asha@example.com");
  await page.getByRole("button", { name: "Send code" }).click();
  const [mail] = (await backendState()).outbox;
  await page.getByLabel("Code").fill(mail?.code ?? "");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Log out on this device" }).click();
  await expect(page).toHaveURL(/\/sign-in\?error=signed_out$/);
  expect((await context.cookies()).find((c) => c.name === "na_session")).toBeUndefined();
  await page.goto("/account");
  await expect(page).toHaveURL(/\/sign-in$/);
});
