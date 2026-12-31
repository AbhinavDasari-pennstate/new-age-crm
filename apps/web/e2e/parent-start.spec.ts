import { expect, test } from "@playwright/test";
import { APP } from "./support/env";
import { backendState, expectAccessible, openParentPath, resetBackend } from "./support/helpers";
import { askForCode, childDetails, consent, declareAdult, enterCode, LINK, readyParent } from "./support/parent";

test.beforeEach(resetBackend);
test.beforeEach(async ({ page }, testInfo) => {
  if (!testInfo.project.metadata.lowEndAndroid) return;
  // The demo runs on the low-end Android profile: "mobile slow 4G", CPU 4x slowdown, 1.6 Mbps down, 750 Kbps up, 150 ms latency (as in the adult enquiry spec).
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 93_750 });
});

test("with no lawyer sign-off recorded the parent link is a closed page that gives the admissions office, and nothing is stored", async ({ page }) => {
  await page.goto(LINK);
  await expect(page.getByRole("heading", { level: 1, name: "Parent-led enquiries are not open yet" })).toBeVisible();
  await expect(page.getByRole("link", { name: "+91 98765 11111" })).toHaveAttribute("href", "tel:+919876511111");
  await expect(page.getByRole("link", { name: "admissions@newage.test" })).toHaveAttribute("href", "mailto:admissions@newage.test");
  await expect(page.getByRole("link", { name: "See the programmes" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send me a code" })).toHaveCount(0);
  await expectAccessible(page);

  // Asking for a code anyway (a hand-made POST) gets the closed page again, and no code and no row.
  const out = await page.request.post("/api/v1/parent/start", { form: { identifier: "meera@family.test", lang: "en", "cf-turnstile-response": "e2e-ok-token" }, headers: { origin: APP }, maxRedirects: 0 });
  expect(out.status()).toBe(303);
  expect(out.headers().location).toBe(`${APP}/parent/start`);
  const s = await backendState();
  expect(s.outbox).toHaveLength(0);
  expect(s.parent.parents).toEqual([]);
  expect(s.parent.children).toEqual([]);
  expect(s.parent.links).toEqual([]);

  // The page never gets to a later step by address either.
  for (const later of ["/parent/identify", "/parent/consent", "/parent/child"]) {
    await page.goto(later);
    await expect(page).toHaveURL(/\/parent\/start/);
  }
});

test("a parent opens the forwarded link, verifies, agrees and adds two children; no child exists before the last step; the switcher shows both", async ({ page }) => {
  test.setTimeout(240_000);
  await openParentPath();

  // Step 1: the link lands on the form. Looking at it stores nothing.
  await page.goto(LINK);
  await expect(page.getByRole("heading", { level: 1, name: "Start an enquiry for your child" })).toBeVisible();
  expect((await backendState()).parent.links).toEqual([]);
  await expectAccessible(page);
  await askForCode(page, "meera@family.test");
  let s = await backendState();
  // The link row holds a random id and a programme slug, nothing about anyone.
  expect(s.parent.links).toEqual([{ ref: "0123456789abcdef", hint: "bsc-physics" }]);
  expect(s.parent.children).toEqual([]);
  await expect(page.getByText(/We sent a code to /)).toBeVisible();
  expect(page.url()).not.toMatch(/meera|family/);
  await expectAccessible(page);

  // Step 2: the code makes the parent's account. There is still no child.
  await enterCode(page);
  await expect(page).toHaveURL(/\/parent\/identify/);
  s = await backendState();
  expect(s.parent.parents).toMatchObject([{ verified: false }]);
  expect(s.parent.children).toEqual([]);
  await expectAccessible(page);

  // A parent who skips ahead to the child form is sent back: nothing can be added before the consent step.
  await page.goto("/parent/child");
  await expect(page).toHaveURL(/\/parent\/consent|\/parent\/identify/);

  // Step 3: the parent is an adult (declaration, not stored). Still no child.
  await page.goto("/parent/identify");
  await declareAdult(page);
  await expect(page).toHaveURL(/\/parent\/consent/);
  s = await backendState();
  expect(s.parent.parents).toMatchObject([{ verified: true, method: "interim_declaration" }]);
  expect(s.parent.children).toEqual([]);
  expect(JSON.stringify(s)).not.toContain("Meera Rao");
  await expectAccessible(page);

  // Step 4: the consent choices. The page asks for them but writes nothing: the choices travel to the last step.
  await consent(page);
  await expect(page).toHaveURL(/\/parent\/child/);
  s = await backendState();
  expect(s.parent.children).toEqual([]);
  expect(s.consents).toEqual([]);
  await expectAccessible(page);

  // Step 5: the child's details. Only now the child, the owner link and the consent are written, together.
  await childDetails(page, "Maya");
  await expect(page).toHaveURL(/\/account\?added=/);
  await expect(page.getByRole("heading", { level: 1, name: "Your children" })).toBeVisible();
  await expect(page.getByText("Added. Maya is on your account")).toBeVisible();
  s = await backendState();
  expect(s.parent.children).toHaveLength(1);
  expect(s.parent.children[0]).toMatchObject({ firstName: "Maya", relation: "parent", programmeIds: ["33333333-3333-4333-8333-000000000001"], purposes: ["counselling_contact"] });
  expect(s.consents.map((c) => `${c.purpose}:${c.kind}`)).toEqual(["counselling_contact:given"]);
  await expectAccessible(page);

  // A second child, on the same verified account.
  await page.getByRole("link", { name: "Add another child" }).click();
  await consent(page, ["Contact me about my child's enquiry"]);
  await childDetails(page, "Arjun");
  await expect(page).toHaveURL(/\/account\?added=/);
  await expect(page.getByRole("navigation", { name: "Switch child" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Switch child" }).getByText("Maya")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Switch child" }).getByText("Arjun")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Switch child" }).locator('[aria-current="page"]')).toHaveText("Arjun");
  const arjunRef = await page.getByTestId("enquiry-ref").textContent();
  await page.getByRole("link", { name: "Maya" }).click();
  await expect(page.getByRole("navigation", { name: "Switch child" }).locator('[aria-current="page"]')).toHaveText("Maya");
  expect(await page.getByTestId("enquiry-ref").textContent()).not.toBe(arjunRef);
  await expectAccessible(page);
  s = await backendState();
  expect(s.parent.children.map((c) => c.firstName)).toEqual(["Maya", "Arjun"]);
  expect(new Set(s.parent.children.map((c) => c.ownerId)).size).toBe(1);

  // Withdrawing is for the child shown only, and keeps the record.
  await page.getByRole("button", { name: /Withdraw this consent: .*\(Maya\)/ }).click();
  await expect(page.getByText("Done. That consent is withdrawn.")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Switch child" }).locator('[aria-current="page"]')).toHaveText("Maya");
  s = await backendState();
  const [maya, arjun] = s.parent.children;
  expect(s.consents.filter((c) => c.leadId === maya?.leadId).map((c) => c.kind)).toEqual(["given", "withdrawn"]);
  expect(s.consents.filter((c) => c.leadId === arjun?.leadId).map((c) => c.kind)).toEqual(["given"]);
});

test("nothing is ticked for the parent, and a date of birth that is 18 or over for the child is refused with the typed words kept", async ({ page }) => {
  await openParentPath();
  await readyParent(page);
  // Nothing is ticked for the parent.
  for (const box of await page.getByRole("checkbox").all()) await expect(box).not.toBeChecked();
  for (const radio of await page.getByRole("radio").all()) await expect(radio).not.toBeChecked();
  await consent(page);
  await page.getByLabel("Your child's first name").fill("Ravi");
  await page.getByLabel("Day").fill("1");
  await page.getByLabel("Month").fill("1");
  await page.getByLabel("Year").fill("2000");
  await page.getByLabel("Your state").selectOption("Telangana");
  await page.getByRole("button", { name: "Add my child" }).click();
  await expect(page.getByText("This form is for children under 18")).toBeVisible();
  await expect(page.getByLabel("Your child's first name")).toHaveValue("Ravi");
  expect((await backendState()).parent.children).toEqual([]);
  await expectAccessible(page);
});

test("a person under 18 who says they are the parent is refused, and the account stays unverified", async ({ page }) => {
  await openParentPath();
  await askForCode(page, "meera@family.test");
  await enterCode(page);
  await declareAdult(page, { day: "1", month: "1", year: String(new Date().getFullYear() - 16) });
  await expect(page.getByText("You need to be 18 or over to start this for your child")).toBeVisible();
  const s = await backendState();
  expect(s.parent.parents).toMatchObject([{ verified: false }]);
  expect(s.parent.children).toEqual([]);
});

test("the parent path in Hindi, from the link to the consent notice", async ({ page }) => {
  await openParentPath();
  await page.goto(`${LINK}&lang=hi`);
  await expect(page.getByRole("heading", { level: 1, name: "अपने बच्चे के लिए पूछताछ शुरू करें" })).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel("आपका मोबाइल नंबर या ईमेल पता").fill("meera@family.test");
  await expect(page.locator('input[name="cf-turnstile-response"]')).toBeAttached();
  await page.getByRole("button", { name: "मुझे कोड भेजें" }).click();
  await expect(page).toHaveURL(/\/parent\/verify.*lang=hi/);
  await expectAccessible(page);
  const code = (await backendState()).outbox.at(-1)?.code ?? "";
  await page.getByLabel("कोड", { exact: true }).fill(code);
  await page.getByRole("button", { name: "पुष्टि करें और आगे बढ़ें" }).click();
  await expect(page).toHaveURL(/\/parent\/identify.*lang=hi/);
  await expect(page.getByRole("heading", { level: 1, name: "पुष्टि करें कि आप वयस्क हैं" })).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel("आपका पूरा नाम").fill("मीरा राव");
  await page.getByLabel("दिन").fill("1");
  await page.getByLabel("महीना").fill("1");
  await page.getByLabel("वर्ष").fill("1980");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "पुष्टि करें और आगे बढ़ें" }).click();
  await expect(page).toHaveURL(/\/parent\/consent.*lang=hi/);
  await expectAccessible(page);
});
