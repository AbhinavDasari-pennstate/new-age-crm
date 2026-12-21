import { expect, test } from "@playwright/test";
import { resetBackend, signInAndEnrol } from "./support/helpers";
import { shot } from "./support/look";

test.beforeEach(resetBackend);

test("staff sees a banner on disconnection and a bilingual page on offline navigation", async ({ page, context }, info) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/my-day");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  const notice = "Offline. Showing nothing personal until you reconnect.";
  const staff = page.getByRole("heading", { name: "My Day", exact: true });
  await expect(staff).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByRole("status").filter({ hasText: notice })).toBeVisible();
  await expect(page.getByRole("link", { name: "Try again" })).toBeVisible();
  await shot(page, info, "offline-banner");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, info, "offline-banner-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(staff).toBeHidden();
  await context.setOffline(false);
  await expect(staff).toBeVisible();
  await context.setOffline(true);
  await expect(staff).toBeHidden();
  await page.goto("/staff/inbox");
  await expect(page.getByRole("heading", { name: "You are offline.", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "आप ऑफ़लाइन हैं।", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "फिर कोशिश करें" })).toBeVisible();
  await shot(page, info, "offline-page-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, info, "offline-page-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await context.setOffline(false);
  await page.getByRole("link", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Inbox", exact: true }).first()).toBeVisible();
});

test("install waits for a second visit and respects Not now", async ({ page }, info) => {
  const offer = async (visit: string, path = "/") => {
    await page.goto(path);
    await page.waitForFunction((value) => localStorage.getItem("app-visits") === value, visit);
    await expect.poll(() => page.evaluate(() => window.dispatchEvent(new Event("beforeinstallprompt", { cancelable: true })))).toBe(false);
  };
  const install = page.getByRole("button", { name: "Install the app" });
  await offer("1");
  await expect(install).toHaveCount(0);
  await offer("2");
  await expect(install).toBeVisible();
  await shot(page, info, "install-line");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, info, "install-line-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await offer("2", "/?lang=hi");
  await expect(page.getByRole("button", { name: "ऐप इंस्टॉल करें" })).toBeVisible();
  await shot(page, info, "install-line-hi");
  await signInAndEnrol(page, "ravi@college.test");
  await offer("2", "/staff/my-day");
  await expect(install).toBeVisible();
  await shot(page, info, "install-line-staff");
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(install).toHaveCount(0);
  await offer("dismissed");
  await expect(install).toHaveCount(0);
});
