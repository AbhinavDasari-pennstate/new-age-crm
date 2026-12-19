import fs from "node:fs";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { APP, TOTP_CODE } from "./support/env";
import { advanceClock, backendState, expectAccessible, freezeEnquiry, openParentPath, resetBackend, turnEighteen } from "./support/helpers";
import { confirmWithCode, passAgeGate, sendDetails } from "./support/enquiry";

test.beforeEach(resetBackend);

// Every screen the parent-led start, the claim at 18 and the staff identity check add, in light and dark, English and Hindi, at
// the width of the project (390 and 1440). Each is checked with axe, for sideways scroll, tap targets and clipped text. When
// SHOTS_DIR is set each is also saved as a picture, for a reviewer who did not build it. The forms are driven by field name, so
// the same steps run in both languages.
const SHOTS = process.env.SHOTS_DIR;
type Lang = "en" | "hi";
type Scheme = "light" | "dark";
const T = {
  en: { google: "Sign in with Google", code6: "6 digit code", go: "Continue", clear: "Clear and close the path" },
  hi: { google: "Google से साइन इन करें", code6: "6 अंकों का कोड", go: "आगे बढ़ें", clear: "हटाएँ और रास्ता बंद करें" },
};

// The words the last critic round asked for, in both languages; each is asserted where its screen is shot.
const W = {
  en: {
    waiting: "When they approve, the profile becomes yours on this page. If the request shows as open again, they could not confirm you: ask the admissions office.",
    claimOpen: "Your request is open. Choose how to confirm who you are.",
    linkedTitle: "Now deciding for themselves", linked: "took over their own profile", canPay: "You can still pay fees for them.",
    parentLabel: "Contact me about my child's enquiry", ownLabel: "Contact me about my enquiry",
    frozenAsk: "To keep it, your parent or guardian asks the admissions office for the link to start it.",
  },
  hi: {
    waiting: "मंज़ूरी मिलते ही प्रोफ़ाइल इसी पेज पर आपकी हो जाएगी। अगर अनुरोध फिर से खुला दिखे, तो वे आपकी पुष्टि नहीं कर सके: प्रवेश कार्यालय से पूछें।",
    claimOpen: "आपका अनुरोध खुला है। अपनी पहचान की पुष्टि का तरीका चुनें।",
    linkedTitle: "अब खुद फ़ैसला लेते हैं", linked: "अपनी प्रोफ़ाइल अपने नाम कर ली", canPay: "आप अब भी उनकी फ़ीस भर सकते हैं।",
    parentLabel: "मेरे बच्चे की पूछताछ के बारे में मुझसे संपर्क करें", ownLabel: "मेरी पूछताछ के बारे में मुझसे संपर्क करें",
    frozenAsk: "इसे बचाने के लिए आपके माता-पिता या अभिभावक प्रवेश कार्यालय से इसे शुरू करने का लिंक माँगें।",
  },
} as const;

async function look(page: Page, lang: Lang, scheme: Scheme, name: string): Promise<void> {
  await expectAccessible(page);
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${test.info().project.name}__${lang}__${scheme}__${name}.png`), fullPage: true });
}

const person = async (browser: Browser, like: Page, scheme: Scheme): Promise<Page> => (await browser.newContext({ baseURL: APP, viewport: like.viewportSize(), colorScheme: scheme })).newPage();

async function staffIn(browser: Browser, like: Page, scheme: Scheme, lang: Lang, account: string): Promise<Page> {
  const page = await person(browser, like, scheme);
  await page.goto(`/staff/sign-in?lang=${lang}`);
  await page.getByRole("link", { name: T[lang].google }).click();
  await page.getByRole("link", { name: account }).click();
  await page.getByLabel(T[lang].code6).fill(TOTP_CODE);
  await page.getByRole("button", { name: T[lang].go }).click();
  await expect(page).toHaveURL(/\/staff$/);
  return page;
}

const submit = (page: Page) => page.locator('main form button[type="submit"]').first();
const lastCode = async (): Promise<string> => (await backendState()).outbox.at(-1)?.code ?? "";
const turnstile = (page: Page) => expect(page.locator('input[name="cf-turnstile-response"]')).toBeAttached();
const dobBoxes = async (page: Page, day: string, month: string, year: string): Promise<void> => {
  await page.locator('input[name="dob_day"]').fill(day);
  await page.locator('input[name="dob_month"]').fill(month);
  await page.locator('input[name="dob_year"]').fill(year);
};

for (const scheme of ["light", "dark"] as const) {
  for (const lang of ["en", "hi"] as const) {
    test(`every parent, claim and identity check screen in ${lang}, ${scheme}`, async ({ page, browser }) => {
      test.setTimeout(420_000);
      const q = lang === "hi" ? "&lang=hi" : "";
      const thisYear = new Date().getFullYear();
      await page.emulateMedia({ colorScheme: scheme });

      // The closed page, before any sign-off.
      await page.goto(`/parent/start?r=0123456789abcdef&p=bsc-physics${q}`);
      await look(page, lang, scheme, "p0-closed");
      await openParentPath();

      // The parent: link, code, adult declaration, consent, child.
      await page.goto(`/parent/start?r=0123456789abcdef&p=bsc-physics${q}`);
      await look(page, lang, scheme, "p1-start");
      await page.locator('input[name="identifier"]').fill("meera@family.test");
      await turnstile(page);
      await submit(page).click();
      await expect(page).toHaveURL(/\/parent\/verify/);
      await page.locator('input[name="code"]').fill("000000");
      await submit(page).click();
      await expect(page.locator('input[name="code"][aria-invalid="true"]')).toBeVisible();
      await look(page, lang, scheme, "p2-verify-error");
      await page.locator('input[name="code"]').fill(await lastCode());
      await submit(page).click();

      await expect(page).toHaveURL(/\/parent\/identify/);
      await look(page, lang, scheme, "p3-identify");
      await page.locator('input[name="name"]').fill("Meera Rao");
      await dobBoxes(page, "1", "1", String(thisYear - 16));
      await page.locator('input[name="declaration"]').check();
      await submit(page).click();
      await expect(page.locator('input[name="dob_day"]')).toBeVisible();
      await look(page, lang, scheme, "p3-identify-error");
      await page.locator('input[name="name"]').fill("Meera Rao");
      await dobBoxes(page, "1", "1", "1980");
      await page.locator('input[name="declaration"]').check();
      await submit(page).click();

      await expect(page).toHaveURL(/\/parent\/consent/);
      await look(page, lang, scheme, "p4-consent");
      await page.locator('input[name="relation"][value="parent"]').check();
      await page.locator('input[name="purpose"][value="counselling_contact"]').check();
      await submit(page).click();

      await expect(page).toHaveURL(/\/parent\/child/);
      await page.locator('input[name="first_name"]').fill("Maya");
      await page.locator('input[name="last_name"]').fill("Rao");
      await dobBoxes(page, "1", "1", "2000");
      await page.locator('select[name="state"]').selectOption("Telangana");
      await submit(page).click();
      await expect(page).toHaveURL(/\/parent\/child/);
      await look(page, lang, scheme, "p5-child-error");
      await dobBoxes(page, "5", "5", String(thisYear - 15));
      await page.locator('select[name="programme"]').selectOption({ index: 1 });
      await submit(page).click();

      await expect(page).toHaveURL(/\/account\?added=/);
      await look(page, lang, scheme, "p6-account-added");
      await page.locator('a[href^="/parent/consent"]').click();
      await page.locator('input[name="relation"][value="legal_guardian"]').check();
      await page.locator('input[name="purpose"][value="counselling_contact"]').check();
      await submit(page).click();
      await page.locator('input[name="first_name"]').fill("Arjun");
      await dobBoxes(page, "9", "9", String(thisYear - 12));
      await page.locator('select[name="state"]').selectOption("Telangana");
      await submit(page).click();
      await expect(page).toHaveURL(/\/account\?added=/);
      await look(page, lang, scheme, "p7-account-two-children");
      await page.locator('form[action="/api/v1/account/consent/withdraw"] button').first().click();
      await expect(page).toHaveURL(/withdraw=done/);
      await look(page, lang, scheme, "p8-account-withdrawn");

      // Maya turns 18: the parent is told on the account.
      const [maya] = (await backendState()).parent.children;
      await turnEighteen(maya!.leadId);
      await page.goto(`/account?child=${maya!.leadId}${q}`);
      await expect(page.getByTestId("turning18")).toBeVisible();
      await look(page, lang, scheme, "p9-account-turning18");

      // The student claims it with her own contact: a wrong date first (the same answer as an unknown reference), then the right one.
      const student = await person(browser, page, scheme);
      await student.goto(`/claim?${q.slice(1)}`);
      await look(student, lang, scheme, "s1-claim");
      const [mayaNow] = (await backendState()).parent.children;
      const claimWith = async (year: string, day: string, month: string): Promise<void> => {
        await student.locator('input[name="reference"]').fill(mayaNow!.ref);
        await dobBoxes(student, day, month, year);
        await student.locator('input[name="identifier"]').fill("maya@student.test");
        await turnstile(student);
        await submit(student).click();
        await expect(student).toHaveURL(/\/claim\/verify/);
        await student.locator('input[name="code"]').fill(await lastCode());
        await submit(student).click();
      };
      await claimWith("1990", "1", "1");
      await expect(student).toHaveURL(/\/claim\?/);
      await look(student, lang, scheme, "s1-claim-nomatch");
      await look(student, lang, scheme, "s1-claim-nomatch-again");
      const [y, m, d] = mayaNow!.dob.split("-");
      // The same contact may ask for another code after the resend wait.
      await advanceClock(31_000);
      await claimWith(y!, String(Number(d)), String(Number(m)));
      await expect(student).toHaveURL(/\/claim\/identify/);
      await look(student, lang, scheme, "s3-claim-identify");
      await student.locator('form[action="/api/v1/claim/staff"] button').click();
      await expect(student).toHaveURL(/\/account/);
      await expect(student.getByTestId("claim-status")).toContainText(W[lang].waiting);
      await look(student, lang, scheme, "s4-claim-status");

      // Staff: a counsellor records the check, a team lead approves.
      const cns = await staffIn(browser, page, scheme, lang, "ravi@college.test");
      await cns.goto(`/staff/claims`);
      await look(cns, lang, scheme, "t1-claims-record");
      await cns.locator('select[name="method"]').selectOption("in_person");
      await cns.locator('select[name="document_type"]').selectOption("aadhaar_card");
      await cns.locator('form[action="/staff/claims/action"] button[type="submit"]').first().click();
      await expect(cns.getByTestId("recorded")).toBeVisible();
      await look(cns, lang, scheme, "t2-claims-waiting");
      const tl = await staffIn(browser, page, scheme, lang, "tara@college.test");
      await tl.goto(`/staff/claims`);
      await look(tl, lang, scheme, "t3-claims-approve");
      await tl.locator('form[action="/staff/claims/action"] button[type="submit"]').first().click();
      await expect(tl.getByTestId("identity-check")).toHaveCount(0);
      await look(tl, lang, scheme, "t4-claims-approved");

      // After the handover: the parent keeps a name and a reference; the student sees her profile and chooses her own consents.
      await page.goto(`/account${q ? `?${q.slice(1)}` : ""}`);
      await expect(page.getByRole("heading", { name: W[lang].linkedTitle })).toBeVisible();
      await expect(page.getByText(W[lang].linked)).toBeVisible();
      await expect(page.getByText(W[lang].canPay)).toBeVisible();
      await look(page, lang, scheme, "p10-account-linked");
      await student.goto(`/account${q ? `?${q.slice(1)}` : ""}`);
      await expect(student.locator('form[action="/api/v1/account/consent/give"]')).toBeVisible();
      await expect(student.getByTestId("parent-keeps")).toBeVisible();
      await expect(student.getByText(W[lang].parentLabel, { exact: true })).toBeVisible();
      await look(student, lang, scheme, "s5-account-handed-over");
      await student.locator('form[action="/api/v1/account/consent/give"] input[name="purpose"]').first().check();
      await student.locator('form[action="/api/v1/account/consent/give"] button[type="submit"]').click();
      await expect(student).toHaveURL(/give=done/);
      await expect(student.getByTestId("parent-keeps")).toBeVisible();
      await expect(student.getByText(W[lang].parentLabel, { exact: true })).toHaveCount(0);
      await expect(student.getByText(W[lang].ownLabel, { exact: true }).first()).toBeVisible();
      await look(student, lang, scheme, "s6-account-given");

      // Setup: the administrator sees the parent path open, and closes it.
      const adm = await staffIn(browser, page, scheme, lang, "admin@college.test");
      await adm.goto(`/staff/setup/parent-path`);
      await look(adm, lang, scheme, "t5-setup-open");
      await adm.getByRole("button", { name: T[lang].clear }).click();
      await expect(adm.getByTestId("parent-path-state")).toBeVisible();
      await look(adm, lang, scheme, "t6-setup-closed");
    });
  }
}

// The screens the long walk above does not stop at: what a refusal looks like (with the office to ask), the DigiLocker steps, the
// consent error, a claim that is open and not yet sent for a check, a frozen profile and a second wrong try.
for (const scheme of ["light", "dark"] as const) {
  for (const lang of ["en", "hi"] as const) {
    test(`the refusals and the edge states in ${lang}, ${scheme}`, async ({ page, browser }) => {
      test.setTimeout(300_000);
      const q = lang === "hi" ? "&lang=hi" : "";
      const only = q ? `?${q.slice(1)}` : "";
      const thisYear = new Date().getFullYear();
      await page.emulateMedia({ colorScheme: scheme });

      // A refusal on the start page, and wrong tries on the claim page: each says who to ask and gives the office to ask.
      await openParentPath("e2e-signoff-ref", "e2e-digilocker-ref");
      await page.goto(`/parent/start?error=taken${q}`);
      await look(page, lang, scheme, "p1-start-taken");
      await page.goto(`/parent/start?error=rate_limited&wait=2400${q}`);
      await look(page, lang, scheme, "p1-start-rate-limited");
      await page.goto(`/claim?error=nomatch${q}`);
      await expect(page.locator('main a[href="tel:+919876511111"]')).toBeVisible();
      await look(page, lang, scheme, "s1-claim-nomatch-office");
      await page.goto(`/claim?error=rate_limited&wait=2400${q}`);
      await look(page, lang, scheme, "s1-claim-rate-limited");

      // The parent, with DigiLocker open: the code step, then the adult check by DigiLocker and what comes back when it fails.
      await page.goto(`/parent/start?r=0123456789abcdef${q}`);
      await page.locator('input[name="identifier"]').fill("meera@family.test");
      await turnstile(page);
      await submit(page).click();
      await expect(page).toHaveURL(/\/parent\/verify/);
      await look(page, lang, scheme, "p2-verify");
      await page.locator('input[name="code"]').fill(await lastCode());
      await submit(page).click();
      await expect(page).toHaveURL(/\/parent\/identify/);
      await expect(page.locator('form[action="/api/v1/digilocker/start"]')).toBeVisible();
      await look(page, lang, scheme, "p3-identify-digilocker");
      await page.goto(`/parent/identify?error=declined${q}`);
      await look(page, lang, scheme, "p3-identify-digilocker-declined");
      await page.goto(`/parent/identify?error=method_unavailable${q}`);
      await look(page, lang, scheme, "p3-identify-method-unavailable");

      // Without DigiLocker the declaration is used: the name that was typed survives a refusal, then the consent error, then a child.
      await openParentPath();
      await page.goto(`/parent/identify${only}`);
      await page.locator('input[name="name"]').fill("Meera Rao");
      await dobBoxes(page, "1", "1", String(thisYear - 16));
      await page.locator('input[name="declaration"]').check();
      await submit(page).click();
      await expect(page.locator('input[name="name"]')).toHaveValue("Meera Rao");
      await dobBoxes(page, "1", "1", "1980");
      await page.locator('input[name="declaration"]').check();
      await submit(page).click();
      await expect(page).toHaveURL(/\/parent\/consent/);
      await page.goto(`/parent/consent?error=counselling_required${q}`);
      await look(page, lang, scheme, "p4-consent-error");
      await page.locator('input[name="relation"][value="parent"]').check();
      await page.locator('input[name="purpose"][value="counselling_contact"]').check();
      await submit(page).click();
      await expect(page).toHaveURL(/\/parent\/child/);
      await page.locator('input[name="first_name"]').fill("Maya");
      await page.locator('input[name="last_name"]').fill("Rao");
      await dobBoxes(page, "5", "5", String(thisYear - 15));
      await page.locator('select[name="state"]').selectOption("Telangana");
      await page.locator('select[name="programme"]').selectOption({ index: 1 });
      await submit(page).click();
      await expect(page).toHaveURL(/\/account\?added=/);
      const [maya] = (await backendState()).parent.children;
      await turnEighteen(maya!.leadId);

      // The student: the code step, a wrong date (the typed reference stays), and the open claim before any check is asked for.
      const student = await person(browser, page, scheme);
      await openParentPath("e2e-signoff-ref", "e2e-digilocker-ref");
      const [mayaNow] = (await backendState()).parent.children;
      await student.goto(`/claim${only}`);
      const claimWith = async (ref: string, year: string, day: string, month: string): Promise<void> => {
        await student.locator('input[name="reference"]').fill(ref);
        await dobBoxes(student, day, month, year);
        await student.locator('input[name="identifier"]').fill("maya@student.test");
        await turnstile(student);
        await submit(student).click();
        await expect(student).toHaveURL(/\/claim\/verify/);
      };
      await claimWith(mayaNow!.ref, "1990", "1", "1");
      await look(student, lang, scheme, "s2-claim-verify");
      await student.locator('input[name="code"]').fill(await lastCode());
      await submit(student).click();
      await expect(student).toHaveURL(/\/claim\?/);
      await expect(student.locator('input[name="reference"]')).toHaveValue(mayaNow!.ref);
      await advanceClock(31_000);
      const [y, m, d] = mayaNow!.dob.split("-");
      await claimWith(mayaNow!.ref, y!, String(Number(d)), String(Number(m)));
      await student.locator('input[name="code"]').fill(await lastCode());
      await submit(student).click();
      await expect(student).toHaveURL(/\/claim\/identify/);
      await expect(student.locator('form[action="/api/v1/digilocker/start"]')).toBeVisible();
      await look(student, lang, scheme, "s3-claim-identify-digilocker");
      await student.goto(`/claim/identify?error=no_match${q}`);
      await look(student, lang, scheme, "s3-claim-identify-no-match");
      await student.goto(`/claim/identify?error=declined${q}`);
      await look(student, lang, scheme, "s3-claim-identify-declined");
      await student.goto(`/account${only}`);
      await expect(student.getByTestId("claim-status")).toContainText(W[lang].claimOpen);
      await expect(student.getByTestId("claim-status")).not.toContainText("DigiLocker");
      await look(student, lang, scheme, "s4-claim-open");

      // A profile on hold: an adult enquiry whose date of birth, once checked, shows under 18 and that no parent owns.
      const adult = await person(browser, page, scheme);
      await adult.goto("/enquire");
      await passAgeGate(adult);
      await sendDetails(adult, { contact: "98765 43210" });
      await confirmWithCode(adult);
      await expect(adult).toHaveURL(/\/account\?done=1/);
      await freezeEnquiry();
      await adult.goto(`/account${only}`);
      await expect(adult.getByText(W[lang].frozenAsk)).toBeVisible();
      await expect(adult.locator('main a[href="tel:+919876511111"]')).toBeVisible();
      await look(adult, lang, scheme, "s7-account-frozen");
    });
  }
}
