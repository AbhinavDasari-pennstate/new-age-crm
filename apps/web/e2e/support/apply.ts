import { expect, type Page } from "@playwright/test";
import { FAKE } from "./env";
import { confirmWithCode, passAgeGate, sendDetails } from "./enquiry";
import { backendState } from "./helpers";

// What the two application specs share: applications open with the sample form, and an adult who is signed in and has
// started one.

export const openApplications = async (): Promise<void> => {
  await fetch(`${FAKE}/__test/apply-seed`);
};

export async function adultAccount(page: Page, contact = "98765 43210"): Promise<void> {
  await page.goto("/enquire");
  await passAgeGate(page);
  await sendDetails(page, { contact });
  await confirmWithCode(page);
  await expect(page).toHaveURL(/\/account\?done=1/);
}

/** From the account page: agree, pick BSc Physics, and land on the first section. */
export async function startApplication(page: Page): Promise<string> {
  await page.getByRole("link", { name: "Start your application" }).click();
  await page.getByRole("checkbox", { name: /process my application/ }).check();
  await page.getByLabel("First choice").selectOption({ label: "BSc Physics" });
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "About you" })).toBeVisible();
  return /application\/([0-9a-f-]+)/.exec(page.url())![1]!;
}

/** The autosave script is listening on this page. */
export const listening = (page: Page) => expect(page.locator('form[data-autosave="on"]')).toBeAttached();
export const saved = (page: Page) => expect(page.getByTestId("save-status")).toHaveText("Saved");

/** A stored answer of the fake database, by key: the profile's fields, or the application's own questions. */
export async function stored(key: string): Promise<unknown> {
  const { apply } = await backendState();
  const app = apply.apps[0];
  return app ? ((apply.profiles[app.leadId] ?? {})[key] ?? app.answers[key]) : undefined;
}
