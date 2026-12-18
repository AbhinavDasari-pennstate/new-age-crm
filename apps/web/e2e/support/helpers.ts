import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { FAKE } from "./env";

export const resetBackend = async (): Promise<void> => {
  await fetch(`${FAKE}/__test/reset`);
};
export const backendState = async (): Promise<{ outbox: { to: string; code: string }[]; sms: { to: string; senderId: string; templateId: string; text: string }[]; logouts: string[]; invites: unknown[]; factors: unknown[] }> =>
  (await fetch(`${FAKE}/__test/state`)).json() as never;
export const seedAuthenticator = async (): Promise<void> => {
  await fetch(`${FAKE}/__test/seed-factor`);
};

// Basic accessibility: no axe violations, nothing wider than the screen, and every control at least 44 px tall.
export async function expectAccessible(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, "page scrolls sideways").toBeLessThanOrEqual(0);
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("button, input:not([type=hidden]), select, a[href]")]
      .filter((el) => el.getBoundingClientRect().height < 44 && !el.closest("p, li, td"))
      .map((el) => `${el.tagName} ${el.textContent?.trim().slice(0, 20) ?? ""} ${Math.round(el.getBoundingClientRect().height)}px`),
  );
  expect(small, "controls under 44 px").toEqual([]);
}

export async function signInAsStaff(page: Page, account = "admin@college.test", provider = "Google"): Promise<void> {
  await page.goto("/staff/sign-in");
  await page.getByRole("link", { name: `Sign in with ${provider}` }).click();
  await page.getByRole("link", { name: account }).click();
}
