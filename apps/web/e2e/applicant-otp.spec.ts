import { expect, test } from "@playwright/test";
import { FAKE } from "./support/env";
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
  // R1-M6 replaced the signed-in placeholder with the applicant's home; someone who signed in without enquiring is invited to.
  await expect(page.getByRole("heading", { name: "Your enquiry" })).toBeVisible();
  await expect(page.getByText("You do not have an enquiry yet.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Make an enquiry" })).toBeVisible();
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

test("the code screen says when the code went on WhatsApp because the text message did not go through", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Your mobile number").fill("98765 43210");
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page).toHaveURL(/\/sign-in\/verify$/);
  await expect(page.getByText("We sent a code to +91 98••• ••210.")).toBeVisible();
  // The number is one unbreakable piece: its spaces are non-breaking, so "+91" never ends one line while the rest starts the next.
  expect(await page.getByText("We sent a code to").textContent()).toContain("+91\u00a098•••\u00a0••210");
  await expect(page.getByText("on WhatsApp")).toHaveCount(0);
  // The hook notes it on the request when the fallback takes the code; the screen reads the note.
  expect(await (await fetch(`${FAKE}/__test/otp-whatsapp?phone=${encodeURIComponent("+919876543210")}`)).json()).toEqual({ ok: true });
  await page.reload();
  await expect(page.getByText("The text message did not go through, so we sent the code to +91 98••• ••210 on WhatsApp.")).toBeVisible();
  await expectAccessible(page);
  await page.goto("/sign-in/verify?lang=hi");
  await expect(page.getByText("टेक्स्ट संदेश नहीं पहुँच सका, इसलिए हमने +91 98••• ••210 पर WhatsApp से कोड भेजा है।")).toBeVisible();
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

test("a signed-in applicant can sign out on this device", async ({ page, context }) => {
  await page.goto("/sign-in");
  await page.getByRole("link", { name: "Use email instead" }).click();
  await page.getByLabel("Your email address").fill("asha@example.com");
  await page.getByRole("button", { name: "Send code" }).click();
  const [mail] = (await backendState()).outbox;
  await page.getByLabel("Code", { exact: true }).fill(mail?.code ?? "");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: "Sign out on this device" }).click();
  await expect(page).toHaveURL(/\/sign-in\?error=signed_out$/);
  await expect(page.getByRole("status")).toContainText("You are signed out on this device.");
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

test("the sign-in page makes no promise about where a number is used, only that a code is sent to it", async ({ page }) => {
  await page.goto("/sign-in");
  await expect(page.getByText("We send a one-time code to this number.")).toBeVisible();
  await expect(page.getByText(/used only to sign you in|only to send you/)).toHaveCount(0);
  await page.getByRole("link", { name: "Use email instead" }).click();
  await expect(page.getByText("We send a one-time code to this address.")).toBeVisible();
  await page.goto("/sign-in?lang=hi");
  await expect(page.getByText("हम इस नंबर पर एक बार का कोड भेजेंगे।")).toBeVisible();
  await expect(page.getByText(/सिर्फ़ साइन इन के लिए|सिर्फ़ एक बार का कोड भेजने/)).toHaveCount(0);
});

test("a number that is refused stays in the field, in either language, and never rides in the address", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Your mobile number").fill("987654321");
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page).toHaveURL(/\/sign-in\?error=invalid_identifier$/);
  await expect(page.getByText("Enter a 10 digit Indian mobile number.")).toBeVisible();
  await expect(page.getByLabel("Your mobile number")).toHaveValue("987654321");
  expect(page.url()).not.toContain("987654321");
  await page.getByLabel("Your mobile number").fill("9876543210");
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page).toHaveURL(/\/sign-in\/verify$/);

  await page.goto("/sign-in?lang=hi");
  await expect(page.getByLabel("आपका मोबाइल नंबर")).toHaveValue("");
  await page.getByLabel("आपका मोबाइल नंबर").fill("987654321");
  await page.getByRole("button", { name: "कोड भेजें" }).click();
  await expect(page.getByText("10 अंकों का भारतीय मोबाइल नंबर लिखें।")).toBeVisible();
  await expect(page.getByLabel("आपका मोबाइल नंबर")).toHaveValue("987654321");
});

test("the code page can ask for the code again, and the same cooldown holds", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Your mobile number").fill("9876543210");
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page).toHaveURL(/\/sign-in\/verify$/);
  await expectAccessible(page);
  await page.getByRole("button", { name: "Send the code again" }).click();
  await expect(page).toHaveURL(/\/sign-in\/verify\?resend=rate_limited&wait=\d+$/);
  await expect(page.getByRole("status")).toContainText("Too many codes were asked for.");
  expect((await backendState()).sms).toHaveLength(1);
  await page.getByLabel("Code", { exact: true }).fill("000000");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("That code is not right")).toBeVisible();

  await page.goto("/sign-in/verify?lang=hi");
  await expect(page.getByRole("button", { name: "कोड दोबारा भेजें" })).toBeVisible();
  await page.getByRole("button", { name: "कोड दोबारा भेजें" }).click();
  await expect(page.getByRole("status")).toContainText("बहुत ज़्यादा कोड माँगे गए हैं।");
});
