import { expect, type Page } from "@playwright/test";
import { FAKE, TOTP_CODE } from "./env";
import { signInAsStaff } from "./helpers";

// What the staff payment specs share.
export const seedPayments = async (what: Record<string, unknown>): Promise<void> => {
  await fetch(`${FAKE}/__test/payments`, { method: "POST", body: JSON.stringify(what) });
};

/** The accounts officer's home is Payments, not Staff home. */
export async function signInAccounts(page: Page): Promise<void> {
  await signInAsStaff(page, "accounts@college.test");
  await expect(page).toHaveURL(/\/staff\/mfa$/);
  await page.getByLabel("6 digit code").fill(TOTP_CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/staff\/payments$/);
}
