import { expect, test } from "@playwright/test";
import { backendState, expectAccessible, resetBackend } from "./support/helpers";

test.beforeEach(resetBackend);

test("an applicant signs in with an emailed code", async ({ page, context }) => {
  await page.goto("/sign-in");
  await expectAccessible(page);
  await page.getByRole("link", { name: "Use email instead" }).click();
  await page.getByLabel("Your email address").fill("Asha.Rao@Example.com");
  await page.getByRole("button", { name: "Send code" }).click();

  await expect(page).toHaveURL(/\/sign-in\/verify$/);
  await expect(page.getByText("We sent a code to a•••@example.com")).toBeVisible();
  await expectAccessible(page);
  const [mail] = (await backendState()).outbox;
  expect(mail?.to).toBe("asha.rao@example.com");

  await page.getByLabel("Code", { exact: true }).fill("000000");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("That code is not right")).toBeVisible();

  await page.getByLabel("Code", { exact: true }).fill(mail?.code ?? "");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole("heading", { name: "You are signed in" })).toBeVisible();
  expect((await context.cookies()).find((c) => c.name === "na_session")?.httpOnly).toBe(true);
});

test("a phone code goes through Supabase Auth's SMS hook to the DLT gateway with the registered template", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Your mobile number").fill("98765 43210");
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page).toHaveURL(/\/sign-in\/verify$/);
  // A phone number or a code never rides in an address.
  expect(page.url()).not.toMatch(/9876543210|98765/);
  const state = await backendState();
  expect(state.sms).toHaveLength(1);
  expect(state.sms[0]).toMatchObject({ to: "+919876543210", senderId: "NWAGEC", templateId: "1107000000000000001" });
  expect(state.sms[0]?.text).toBe(`${state.outbox[0]?.code} is your New Age sign-in code.`);
});

test("a request with no Turnstile token is refused and nothing is sent", async ({ page }) => {
  await page.route("**/turnstile/api.js", (route) => route.abort());
  await page.goto("/sign-in");
  await page.getByLabel("Your mobile number").fill("9876543210");
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page).toHaveURL(/\/sign-in\?error=captcha_required$/);
  await expect(page.getByText("Complete the check below")).toBeVisible();
  const state = await backendState();
  expect(state.outbox).toEqual([]);
  expect(state.sms).toEqual([]);
});

test("asking again at once is refused, and five wrong codes lock the number", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Your mobile number").fill("9876543210");
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page).toHaveURL(/\/sign-in\/verify$/);

  await page.goto("/sign-in");
  await page.getByLabel("Your mobile number").fill("+91 98765 43210");
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page).toHaveURL(/\/sign-in\?error=rate_limited&wait=\d+$/);
  await expect(page.getByText("Too many codes were asked for.")).toBeVisible();
  expect((await backendState()).sms).toHaveLength(1);

  await page.goBack();
  await page.goto("/sign-in/verify");
  for (let i = 0; i < 5; i++) {
    await page.getByLabel("Code", { exact: true }).fill("000000");
    await page.getByRole("button", { name: "Sign in" }).click();
  }
  await expect(page.getByText("Too many wrong codes.")).toBeVisible();
});

test("a signed-in applicant can log out on this device", async ({ page, context }) => {
  await page.goto("/sign-in");
  await page.getByRole("link", { name: "Use email instead" }).click();
  await page.getByLabel("Your email address").fill("asha@example.com");
  await page.getByRole("button", { name: "Send code" }).click();
  const [mail] = (await backendState()).outbox;
  await page.getByLabel("Code", { exact: true }).fill(mail?.code ?? "");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Log out on this device" }).click();
  await expect(page).toHaveURL(/\/sign-in\?error=signed_out$/);
  expect((await context.cookies()).find((c) => c.name === "na_session")).toBeUndefined();
  await page.goto("/account");
  await expect(page).toHaveURL(/\/sign-in$/);
});

test("the sign-in page speaks Hindi on request and reports a bad number in Hindi, keeping the language", async ({ page }) => {
  await page.goto("/sign-in?lang=hi");
  await expect(page.getByRole("heading", { level: 1, name: "साइन इन करें" })).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel("आपका मोबाइल नंबर").fill("12345");
  await page.getByRole("button", { name: "कोड भेजें" }).click();
  await expect(page).toHaveURL(/\/sign-in\?error=invalid_identifier&lang=hi$/);
  await expect(page.getByText("10 अंकों का भारतीय मोबाइल नंबर लिखें।")).toBeVisible();
  await expect(page.getByLabel("आपका मोबाइल नंबर")).toHaveAttribute("aria-invalid", "true");
  expect((await backendState()).outbox).toEqual([]);
  await page.getByRole("link", { name: "English" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
});
