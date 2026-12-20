import { expect, type Page } from "@playwright/test";

const istInput = (hoursAgo: number): string => new Date(Date.now() + 330 * 60_000 - hoursAgo * 3_600_000).toISOString().slice(0, 16);

export async function openBreach(page: Page, o: { hoursAgo?: number; nature?: string; drill?: boolean } = {}): Promise<void> {
  await page.goto("/staff/breach");
  await page.getByLabel("When it was noticed (India time)").fill(istInput(o.hoursAgo ?? 0));
  await page.locator('textarea[name="nature"]').fill(o.nature ?? "A laptop holding an export of enquiries was lost.");
  await page.getByLabel("Contact details").check();
  await page.getByLabel("Names and identifiers").check();
  await page.getByLabel("People affected (best estimate)").fill(o.drill ? "1234567" : "120");
  await page.getByLabel("Of them, under 18").fill("14");
  await page.getByLabel("What has been done to contain it").fill("Access for the laptop was revoked.");
  if (o.drill) await page.getByLabel("This is a drill").check();
  await page.getByRole("button", { name: "Open the breach" }).click();
  await expect(page).toHaveURL(/\/staff\/breach\/[0-9a-f-]{36}\?done=opened$/);
}
