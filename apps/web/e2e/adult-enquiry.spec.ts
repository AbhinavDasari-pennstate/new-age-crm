import { expect, test, type Page } from "@playwright/test";
import { confirmWithCode, passAgeGate, recordRequests, sendDetails } from "./support/enquiry";
import { backendState, expectAccessible, publishNewNotice, resetBackend } from "./support/helpers";

test.beforeEach(resetBackend);
test.beforeEach(async ({ page }, testInfo) => {
  if (!testInfo.project.metadata.lowEndAndroid) return;
  // Lighthouse "mobile slow 4G": CPU 4x slowdown, 1.6 Mbps down, 750 Kbps up, 150 ms latency (the same as the smoke spec).
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 93_750 });
});

test("an adult enquires in under a minute: one account holder, one profile with the date of birth, consent rows only for what was ticked", async ({ page, context }) => {
  test.setTimeout(120_000);
  const started = Date.now();
  await page.goto("/programmes/bsc-physics");
  await page.getByRole("link", { name: "Enquire about this programme" }).click();
  await expect(page).toHaveURL(/\/enquire\?programme=bsc-physics$/);
  await passAgeGate(page);
  await sendDetails(page, { contact: "98765 43210", ticks: ["Contact me about my enquiry", "Send me updates by email"] });

  await expect(page).toHaveURL(/\/enquire\/verify$/);
  await expect(page.getByText("We sent a code to +91 98••• ••210.")).toBeVisible();
  // The number is one unbreakable piece, as on the sign-in code screen: its spaces are non-breaking.
  expect(await page.getByText("We sent a code to").textContent()).toContain("+91\u00a098•••\u00a0••210");
  expect(page.url()).not.toMatch(/9876543210|Asha|2000/);
  await confirmWithCode(page);

  await expect(page).toHaveURL(/\/account\?done=1$/);
  await expect(page.getByText("Thank you. Your enquiry is recorded")).toBeVisible();
  const ref = await page.getByTestId("enquiry-ref").textContent();
  expect(ref).toMatch(/^NA-\d{2}-\d{6}$/);
  // A reference is data: sans like the rest of the figures, not the serif of the headings.
  expect(await page.getByTestId("enquiry-ref").evaluate((el) => getComputedStyle(el).fontFamily)).not.toContain("Georgia");
  expect(await page.getByRole("heading", { level: 1 }).evaluate((el) => getComputedStyle(el).fontFamily)).toContain("Georgia");
  const elapsed = Date.now() - started;
  expect(elapsed, `took ${elapsed} ms`).toBeLessThan(60_000);

  const state = await backendState();
  expect(state.enquiries).toHaveLength(1);
  expect(state.enquiries[0]).toMatchObject({ firstName: "Asha", dob: "2000-05-05", source: "web_enquiry", ref, programmeIds: ["33333333-3333-4333-8333-000000000001"] });
  expect(state.consents.map((c) => `${c.purpose}:${c.kind}`).sort()).toEqual(["counselling_contact:given", "marketing_email:given"]);
  expect(state.consents.every((c) => c.noticeId === state.enquiries[0]?.noticeId)).toBe(true);

  // What the database was sent: the contact only as a blind index, a mask and ciphertext.
  expect(state.enquiryCalls).toHaveLength(1);
  const sent = JSON.stringify({ ...state.enquiryCalls[0], p_user_id: "uuid" });
  expect(sent).not.toMatch(/9876543210|98765 43210/);
  expect(state.enquiryCalls[0]).toMatchObject({ p_phone_masked: expect.stringMatching(/^98/), p_phone_enc: expect.stringMatching(/^\\x[0-9a-f]+$/), p_email_enc: null, p_dob_declared: "2000-05-05" });

  // The session is a signed, http-only cookie; the draft cookie is gone.
  const cookies = await context.cookies();
  expect(cookies.find((c) => c.name === "na_session")?.httpOnly).toBe(true);
  expect(cookies.find((c) => c.name === "na_enq")).toBeUndefined();
  await expectAccessible(page);

  // The notice promises the Data Protection Officer's details at the foot of every page, and this is where consent is withdrawn.
  await expect(page.getByText("Dr Meera Rao, Data Protection Officer")).toBeVisible();
  await expect(page.getByRole("link", { name: "Privacy notice" })).toBeVisible();
  await expect(page.getByText(/^ since \d{1,2} \w+ \d{4}, notice version 1$/).first()).toBeVisible();

  // The person sees the consent rows, and one is a new row when withdrawn.
  await expect(page.getByText("Send me updates by email", { exact: true })).toBeVisible();
  await expect(page.getByText("Send me updates by SMS", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Withdraw this consent: Send me updates by email" }).click();
  await expect(page.getByText("Done. That consent is withdrawn.")).toBeVisible();
  const after = await backendState();
  expect(after.consents.filter((c) => c.purpose === "marketing_email").map((c) => c.kind)).toEqual(["given", "withdrawn"]);
  await expect(page.getByRole("button", { name: /Withdraw this consent: Send me updates by email/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Withdraw this consent: Contact me/ })).toBeVisible();
});

test("an adult enquires in Hindi", async ({ page }) => {
  await page.goto("/enquire?lang=hi&programme=ma-english");
  await page.getByLabel("दिन").fill("5");
  await page.getByLabel("महीना").fill("5");
  await page.getByLabel("वर्ष").fill("2000");
  await page.getByRole("button", { name: "आगे बढ़ें" }).click();
  await expect(page.getByRole("heading", { name: /आपकी जानकारी का उपयोग कैसे करता है/ })).toBeVisible();
  await page.getByLabel("मेरी पूछताछ के बारे में मुझसे संपर्क करें").check();
  await page.getByLabel("पहला नाम").fill("आशा");
  await page.getByLabel("आपका राज्य").selectOption("Telangana");
  await page.getByLabel("आपका मोबाइल नंबर या ईमेल पता").fill("asha.rao@example.com");
  await expect(page.locator('input[name="cf-turnstile-response"]')).toBeAttached();
  await page.getByRole("button", { name: "मुझे कोड भेजें" }).click();
  await expect(page.getByRole("heading", { name: "अपना कोड लिखें" })).toBeVisible();
  const code = (await backendState()).outbox.at(-1)?.code ?? "";
  await page.getByLabel("कोड", { exact: true }).fill(code);
  await page.getByRole("button", { name: "मेरी पूछताछ पक्की करें" }).click();
  await expect(page.getByText("धन्यवाद। आपकी पूछताछ दर्ज हो गई है")).toBeVisible();
  await expect(page.getByRole("button", { name: /यह सहमति वापस लें/ })).toHaveCount(1);
  const state = await backendState();
  expect(state.enquiries[0]).toMatchObject({ firstName: "आशा", programmeIds: ["33333333-3333-4333-8333-000000000002"] });
  expect(state.consents.map((c) => c.purpose)).toEqual(["counselling_contact"]);
  expect(state.enquiryCalls[0]).toMatchObject({ p_email_enc: expect.stringMatching(/^\\x/), p_phone_enc: null });
  expect(JSON.stringify(state.enquiryCalls[0])).not.toMatch(/asha\.rao/);
});

test("without the counselling box the form is not sent, and a wrong code leaves everything unwritten", async ({ page }) => {
  await page.goto("/enquire");
  await passAgeGate(page);
  const seen = recordRequests(page);
  await page.getByLabel("First name").fill("Asha");
  await page.getByLabel("Your state").selectOption("Telangana");
  await page.getByLabel("Your mobile number or email address").fill("98765 43210");
  await page.getByRole("button", { name: "Send me a code" }).click();
  expect(seen.filter((r) => r.method === "POST")).toEqual([]);
  await page.getByLabel("Contact me about my enquiry").check();
  await page.getByRole("button", { name: "Send me a code" }).click();
  await expect(page).toHaveURL(/\/enquire\/verify$/);
  await page.getByLabel("Code", { exact: true }).fill("000000");
  await page.getByRole("button", { name: "Confirm my enquiry" }).click();
  await expect(page.getByText("That code is not right")).toBeVisible();
  expect((await backendState()).enquiries).toHaveLength(0);
});

test("a form refused after the date keeps what was typed and does not ask for the date again", async ({ page }) => {
  await page.goto("/enquire");
  await passAgeGate(page);
  await page.getByLabel("First name").fill("Asha");
  await page.getByLabel("Your state").selectOption("Kerala");
  await page.getByLabel("Contact me about my enquiry").check();
  await page.getByLabel("Your mobile number or email address").fill("12345");
  await page.getByRole("button", { name: "Send me a code" }).click();
  // The error is about one box, so it sits under that box, the box is marked and has the focus; nothing is announced at the top.
  const contact = page.getByLabel("Your mobile number or email address");
  await expect(contact).toHaveAttribute("aria-invalid", "true");
  await expect(contact).toHaveAccessibleDescription(/Enter a 10 digit Indian mobile number or an email address\./);
  await expect(contact).toBeFocused();
  await expect(page.locator("p[role=alert]")).toHaveCount(0);
  await expect(page.getByLabel("First name")).toHaveValue("Asha");
  await expect(page.getByLabel("Your state")).toHaveValue("Kerala");
  await expect(page.getByLabel("Contact me about my enquiry")).toBeChecked();
  expect(page.url()).not.toMatch(/Asha|12345|2000/);
});

test("when the notice changes before the code is confirmed, the form comes back with the details kept but no box ticked", async ({ page }) => {
  await page.goto("/enquire");
  await passAgeGate(page);
  await sendDetails(page, { contact: "98765 43210", ticks: ["Contact me about my enquiry", "Send me updates by email"] });
  await expect(page).toHaveURL(/\/enquire\/verify$/);
  await publishNewNotice();
  await confirmWithCode(page);

  await expect(page).toHaveURL(/\/enquire\?error=notice_changed/);
  expect((await backendState()).enquiries).toHaveLength(0);
  // What was typed is kept, but a tick given under the old words is not carried over to the new ones.
  await expect(page.getByLabel("First name")).toHaveValue("Asha");
  await expect(page.getByLabel("Contact me about my enquiry")).not.toBeChecked();
  await expect(page.getByLabel("Send me updates by email")).not.toBeChecked();
});

test("the heading says what the person is doing, and the privacy notice is a section under it", async ({ page }) => {
  await page.goto("/enquire");
  await passAgeGate(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Enquire about admission");
  await expect(page.getByRole("heading", { level: 2, name: "How New Age uses your details" })).toBeVisible();
  await page.goto("/enquire?programme=bsc-physics");
  await passAgeGate(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Enquire about BSc Physics");
  await page.goto("/enquire?lang=hi&programme=ma-english");
  await page.getByLabel("दिन").fill("5");
  await page.getByLabel("महीना").fill("5");
  await page.getByLabel("वर्ष").fill("2000");
  await page.getByRole("button", { name: "आगे बढ़ें" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("एमए अंग्रेज़ी के बारे में पूछें");
  // The Hindi notice spells the college as the header does, not in Latin letters.
  await expect(page.getByRole("heading", { level: 2, name: "न्यू एज आपकी जानकारी का उपयोग कैसे करता है" })).toBeVisible();
});

test("the sign-in page also carries the Data Protection Officer's details", async ({ page }) => {
  await page.goto("/sign-in?lang=hi");
  await expect(page.getByText("Dr Meera Rao, डेटा संरक्षण अधिकारी")).toBeVisible();
  await expect(page.getByRole("link", { name: "गोपनीयता सूचना" })).toBeVisible();
});

async function tabTo(page: Page, name: RegExp): Promise<void> {
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press("Tab");
    const label = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return "";
      const l = (el as HTMLInputElement).labels?.[0]?.textContent ?? "";
      return `${l} ${el.getAttribute("aria-label") ?? ""} ${el.textContent ?? ""}`.trim();
    });
    if (name.test(label)) return;
  }
  throw new Error(`Tab never reached ${name}`);
}

test("the labels in the margin fit in the widest fallback font, which is what a phone shows until the web font has arrived", async ({ page }) => {
  await page.goto("/enquire");
  await passAgeGate(page);
  await sendDetails(page, { contact: "98765 43210" });
  await confirmWithCode(page);
  await expect(page).toHaveURL(/\/account\?done=1$/);
  for (const url of ["/account", "/account?lang=hi"]) {
    await page.goto(url);
    // Verdana is wider than the faces a phone or a build machine falls back to, so a label that fits here fits there.
    await page.addStyleTag({ content: 'html { --font-sans: Verdana, "DejaVu Sans", sans-serif !important; }' });
    await expect(page.getByTestId("enquiry-ref")).toBeVisible();
    await expectAccessible(page);
  }
});

test("the whole enquiry can be done with the keyboard alone", async ({ page }) => {
  await page.goto("/enquire");
  await tabTo(page, /^Day/);
  await page.keyboard.type("5");
  await page.keyboard.press("Tab");
  await page.keyboard.type("5");
  await page.keyboard.press("Tab");
  await page.keyboard.type("2000");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("First name")).toBeVisible();
  await tabTo(page, /^Contact me about my enquiry/);
  await page.keyboard.press("Space");
  await tabTo(page, /^First name/);
  await page.keyboard.type("Asha");
  await tabTo(page, /^Your state/);
  await page.keyboard.type("Telangana");
  await tabTo(page, /^Your mobile number or email address/);
  await page.keyboard.type("98765 43210");
  await tabTo(page, /Send me a code/);
  await expect(page.locator('input[name="cf-turnstile-response"]')).toBeAttached();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/enquire\/verify$/);
  const code = (await backendState()).outbox.at(-1)?.code ?? "";
  await tabTo(page, /^Code/);
  await page.keyboard.type(code);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/account\?done=1$/);
  expect((await backendState()).enquiries).toHaveLength(1);
});
