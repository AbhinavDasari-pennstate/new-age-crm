import { expect, type Browser, type Page } from "@playwright/test";
import { APP } from "./env";
import { backendState, digilockerPerson, openParentPath, turnEighteen } from "./helpers";

// The parent-led start as a parent does it, in English. Each step is its own function, so a spec can stop and look at what the
// database holds in between: before the last step no child row exists.
export const LINK = "/parent/start?r=0123456789abcdef&p=bsc-physics";
const YEAR = new Date().getFullYear();

export async function askForCode(page: Page, contact: string, link = LINK): Promise<void> {
  await page.goto(link);
  await page.getByLabel("Your mobile number or email address").fill(contact);
  await expect(page.locator('input[name="cf-turnstile-response"]')).toBeAttached();
  await page.getByRole("button", { name: "Send me a code" }).click();
  await expect(page).toHaveURL(/\/parent\/verify/);
}

export async function enterCode(page: Page): Promise<void> {
  const code = (await backendState()).outbox.at(-1)?.code ?? "";
  expect(code).toMatch(/^\d{6}$/);
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Confirm and continue" }).click();
}

export async function declareAdult(page: Page, dob = { day: "1", month: "1", year: "1980" }): Promise<void> {
  await expect(page).toHaveURL(/\/parent\/identify/);
  await page.getByLabel("Your full name").fill("Meera Rao");
  await page.getByLabel("Day").fill(dob.day);
  await page.getByLabel("Month").fill(dob.month);
  await page.getByLabel("Year").fill(dob.year);
  await page.getByLabel("I am the parent or legal guardian").check();
  await page.getByRole("button", { name: "Confirm and continue" }).click();
}

export async function consent(page: Page, ticks: string[] = ["Contact me about my child's enquiry"]): Promise<void> {
  await expect(page).toHaveURL(/\/parent\/consent/);
  await page.getByLabel("Parent", { exact: true }).check();
  for (const t of ticks) await page.getByLabel(t).check();
  await page.getByRole("button", { name: "Agree and add my child" }).click();
}

export async function childDetails(page: Page, first: string, last = "Rao"): Promise<void> {
  await expect(page).toHaveURL(/\/parent\/child/);
  await page.getByLabel("Your child's first name").fill(first);
  await page.getByLabel("Your child's last name").fill(last);
  await page.getByLabel("Day").fill("5");
  await page.getByLabel("Month").fill("5");
  await page.getByLabel("Year").fill(String(YEAR - 15));
  await page.getByLabel("Your state").selectOption("Telangana");
  await page.getByLabel("The programme your child is interested in").selectOption({ label: "BSc Physics" });
  await page.getByRole("button", { name: "Add my child" }).click();
}

/** A parent who has confirmed a contact and that they are an adult, standing at the consent step. */
export async function readyParent(page: Page, contact = "meera@family.test"): Promise<void> {
  await askForCode(page, contact);
  await enterCode(page);
  await declareAdult(page);
  await expect(page).toHaveURL(/\/parent\/consent/);
}

/** A parent adds Maya, Maya turns 18 and takes the profile over with DigiLocker. */
export async function handOver(page: Page, browser: Browser): Promise<{ student: Page; leadId: string }> {
  await openParentPath("signoff-ref", "digilocker-approval-ref");
  await askForCode(page, "meera@family.test");
  await enterCode(page);
  await page.getByRole("button", { name: "Confirm with DigiLocker" }).click();
  await consent(page);
  await childDetails(page, "Maya");
  await expect(page).toHaveURL(/\/account\?added=/);
  await turnEighteen((await backendState()).parent.children[0]!.leadId);
  const child = (await backendState()).parent.children[0]!;
  const student = await (await browser.newContext({ baseURL: APP })).newPage();
  await student.goto("/claim");
  await student.getByLabel("Reference number").fill(child.ref);
  const [y = "", m = "", d = ""] = child.dob.split("-");
  await student.getByLabel("Day").fill(String(Number(d)));
  await student.getByLabel("Month").fill(String(Number(m)));
  await student.getByLabel("Year").fill(y);
  await student.getByLabel("Your own mobile number or email address").fill("maya@student.test");
  await expect(student.locator('input[name="cf-turnstile-response"]')).toBeAttached();
  await student.getByRole("button", { name: "Send me a code" }).click();
  await student.getByLabel("Code", { exact: true }).fill((await backendState()).outbox.at(-1)?.code ?? "");
  await student.getByRole("button", { name: "Confirm and continue" }).click();
  await expect(student).toHaveURL(/\/claim\/identify/);
  await digilockerPerson("Maya Rao", child.dob);
  await student.getByRole("button", { name: "Confirm with DigiLocker" }).click();
  await expect(student).toHaveURL(/\/account/);
  return { student, leadId: child.leadId };
}
