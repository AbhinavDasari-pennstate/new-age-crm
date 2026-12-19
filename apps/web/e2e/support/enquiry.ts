import { expect, type Page } from "@playwright/test";
import { backendState } from "./helpers";

// The adult enquiry as a person does it, in English. The Hindi spec uses its own words.
export const ADULT_DOB = { day: "5", month: "5", year: "2000" };

export async function passAgeGate(page: Page, dob = ADULT_DOB): Promise<void> {
  await page.getByLabel("Day").fill(dob.day);
  await page.getByLabel("Month").fill(dob.month);
  await page.getByLabel("Year").fill(dob.year);
  await page.getByRole("button", { name: "Continue" }).click();
}

export type Details = { first?: string; last?: string; state?: string; contact: string; ticks?: string[]; programme?: string };

export async function sendDetails(page: Page, d: Details): Promise<void> {
  await page.getByLabel("First name").fill(d.first ?? "Asha");
  await page.getByLabel("Last name").fill(d.last ?? "Rao");
  await page.getByLabel("Your state").selectOption(d.state ?? "Telangana");
  if (d.programme) await page.getByLabel("The programme you are interested in").selectOption({ label: d.programme });
  for (const t of d.ticks ?? ["Contact me about my enquiry"]) await page.getByLabel(t).check();
  await page.getByLabel("Your mobile number or email address").fill(d.contact);
  // The bot check fills its token a moment after the form shows; a person who is quicker is told to try again.
  await expect(page.locator('input[name="cf-turnstile-response"]')).toBeAttached();
  await page.getByRole("button", { name: "Send me a code" }).click();
}

export async function confirmWithCode(page: Page): Promise<void> {
  const code = (await backendState()).outbox.at(-1)?.code ?? "";
  expect(code).toMatch(/^\d{6}$/);
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Confirm my enquiry" }).click();
}

// Every request the page makes after this call, with its method, address and body, so a spec can say what was sent.
export function recordRequests(page: Page): { method: string; url: string; body: string | null }[] {
  const seen: { method: string; url: string; body: string | null }[] = [];
  page.on("request", (r) => seen.push({ method: r.method(), url: r.url(), body: r.postData() }));
  return seen;
}
