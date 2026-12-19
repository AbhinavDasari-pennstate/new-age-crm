import { expect, test, type Browser, type Page } from "@playwright/test";
import { APP } from "./support/env";
import { backendState, digilockerPerson, expectAccessible, openParentPath, resetBackend, turnEighteen } from "./support/helpers";
import { askForCode, childDetails, consent, enterCode } from "./support/parent";

// DigiLocker as the pages and routes use it, against a stand-in for it that the fake backend hosts (the contract in
// core/parent/digilocker.ts). It proves the app keeps its side of that contract and checks who comes back; it proves nothing about
// the real DigiLocker, which is NOT VERIFIED (no partner approval exists).
test.beforeEach(resetBackend);

const otherPerson = async (browser: Browser, like: Page): Promise<Page> => (await browser.newContext({ baseURL: APP, viewport: like.viewportSize() })).newPage();

test("a parent proves they are an adult with DigiLocker: the date and the name are not kept, and a child's step is still locked until then", async ({ page }) => {
  await openParentPath("signoff-ref", "digilocker-approval-ref");
  await askForCode(page, "meera@family.test");
  await enterCode(page);
  await expect(page).toHaveURL(/\/parent\/identify/);
  // DigiLocker replaces the declaration; there is no form to type a date into.
  await expect(page.getByRole("button", { name: "Confirm with DigiLocker" })).toBeVisible();
  await expect(page.locator('input[name="declaration"]')).toHaveCount(0);
  await expectAccessible(page);
  await page.goto("/parent/consent");
  await expect(page).toHaveURL(/\/parent\/identify/);

  await page.getByRole("button", { name: "Confirm with DigiLocker" }).click();
  await expect(page).toHaveURL(/\/parent\/consent/);
  const s = await backendState();
  expect(s.parent.parents).toMatchObject([{ verified: true, method: "digilocker" }]);
  expect(JSON.stringify(s)).not.toContain("Meera Rao");
  expect(s.parent.children).toEqual([]);
});

test("DigiLocker saying the parent is under 18 gives no verification, and a callback nobody started is turned away", async ({ page }) => {
  await openParentPath("signoff-ref", "digilocker-approval-ref");
  await digilockerPerson("Young Person", `${new Date().getFullYear() - 16}-01-01`);
  await askForCode(page, "meera@family.test");
  await enterCode(page);
  await page.getByRole("button", { name: "Confirm with DigiLocker" }).click();
  await expect(page).toHaveURL(/\/parent\/identify\?error=not_adult/);
  await expect(page.getByText("You need to be 18 or over to start this for your child")).toBeVisible();
  expect((await backendState()).parent.parents).toMatchObject([{ verified: false }]);

  // A callback with no state cookie, and one with the wrong state, both go back to the start and verify nobody.
  await digilockerPerson("Meera Rao", "1980-01-01");
  const bare = await (await page.context().browser()!.newContext()).request.get(`${APP}/api/v1/digilocker/callback?code=dl-ok&state=made-up`, { maxRedirects: 0 });
  expect(bare.headers().location).toContain("/parent/start");
  const started = await page.request.post("/api/v1/digilocker/start", { form: { for: "parent", lang: "en" }, headers: { origin: APP }, maxRedirects: 0 });
  expect(started.headers().location).toContain("/digilocker/authorize");
  const wrong = await page.request.get("/api/v1/digilocker/callback?code=dl-ok&state=not-the-one", { maxRedirects: 0 });
  expect(wrong.headers().location).toContain("/parent/start");
  expect((await backendState()).parent.parents).toMatchObject([{ verified: false }]);
});

async function mayaIsEighteen(page: Page, browser: Browser): Promise<{ student: Page; ref: string; dob: string }> {
  await openParentPath("signoff-ref", "digilocker-approval-ref");
  await askForCode(page, "meera@family.test");
  await enterCode(page);
  await page.getByRole("button", { name: "Confirm with DigiLocker" }).click();
  await consent(page);
  await childDetails(page, "Maya");
  await expect(page).toHaveURL(/\/account\?added=/);
  const made = (await backendState()).parent.children[0]!;
  await turnEighteen(made.leadId);
  const child = (await backendState()).parent.children[0]!;
  const student = await otherPerson(browser, page);
  await student.goto("/claim");
  await student.getByLabel("Reference number").fill(child.ref);
  const [y = "", m = "", d = ""] = child.dob.split("-");
  await student.getByLabel("Day").fill(String(Number(d)));
  await student.getByLabel("Month").fill(String(Number(m)));
  await student.getByLabel("Year").fill(y);
  await student.getByLabel("Your own mobile number or email address").fill("maya@student.test");
  await expect(student.locator('input[name="cf-turnstile-response"]')).toBeAttached();
  await student.getByRole("button", { name: "Send me a code" }).click();
  const code = (await backendState()).outbox.at(-1)?.code ?? "";
  await student.getByLabel("Code", { exact: true }).fill(code);
  await student.getByRole("button", { name: "Confirm and continue" }).click();
  await expect(student).toHaveURL(/\/claim\/identify/);
  return { student, ref: child.ref, dob: child.dob };
}

test("turning 18 with DigiLocker: a match moves the profile at once; a different name or date moves nothing", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { student, dob } = await mayaIsEighteen(page, browser);
  await expectAccessible(student);

  // Someone else's papers (right date, wrong name): no match, nothing moved, the other way is still offered.
  await digilockerPerson("Somebody Else", dob);
  await student.getByRole("button", { name: "Confirm with DigiLocker" }).click();
  await expect(student).toHaveURL(/\/claim\/identify\?error=no_match/);
  await expect(student.getByText("The details DigiLocker gave do not match this profile")).toBeVisible();
  expect((await backendState()).parent.children[0]).toMatchObject({ handedTo: null, case: { status: "open" } });
  await expect(student.getByRole("button", { name: "Ask a counsellor instead" })).toBeVisible();

  // Her own: the name and the date match. The profile is hers in that one step, and the parent is told.
  await digilockerPerson("Maya Rao", dob);
  await student.getByRole("button", { name: "Confirm with DigiLocker" }).click();
  await expect(student).toHaveURL(/\/account/);
  const s = await backendState();
  expect(s.parent.children[0]).toMatchObject({ formerParent: s.parent.children[0]?.ownerId, superseded: true, case: { status: "handed_over" } });
  expect(s.parent.children[0]?.handedTo).not.toBeNull();
  expect(s.parent.told.map((t) => t.kind)).toEqual(["turning18_notice", "handover_done"]);
  await expect(student.getByTestId("enquiry-ref")).toBeVisible();
  await expect(student.getByText(/^Ended on \d{1,2} \w+ \d{4}, when the profile became yours$/)).toBeVisible();
});

// The long button labels once spilled out of their box on a 360 px phone (the narrowest common width), while 390 passed.
test("the claim page fits a 360 px phone: the buttons keep their words inside", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { student } = await mayaIsEighteen(page, browser);
  await student.setViewportSize({ width: 360, height: 740 });
  await student.goto("/claim/identify");
  await expect(student.getByRole("button", { name: "Ask a counsellor instead" })).toBeVisible();
  await expectAccessible(student);
  await student.goto("/claim/identify?lang=hi");
  await expect(student.getByRole("button", { name: "काउंसलर से जँचवाएँ" })).toBeVisible();
  await expectAccessible(student);
});
