import { expect, test, type Page } from "@playwright/test";
import { openApplications, saved, startApplication, listening } from "./support/apply";
import { confirmWithCode, passAgeGate, sendDetails } from "./support/enquiry";
import { resetBackend, signInAndEnrol } from "./support/helpers";

test.beforeEach(resetBackend);

async function storage(page: Page) {
  return page.evaluate(async () => {
    const names = await caches.keys();
    const urls: string[] = [];
    for (const name of names) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const response = await cache.match(request);
        urls.push(new URL(request.url).pathname, new URL(response!.url).pathname);
      }
    }
    return { names, urls, databases: await indexedDB.databases() };
  });
}

for (const staff of [true, false]) {
  test((staff ? "staff" : "applicant") + " sign-out leaves only the offline page", async ({ page }) => {
    if (staff) {
      await signInAndEnrol(page, "ravi@college.test");
      await page.goto("/staff/my-day");
    } else {
      await page.goto("/enquire");
      await passAgeGate(page);
      await sendDetails(page, { contact: "98765 43210" });
      await expect(page).toHaveURL(/\/enquire\/verify$/);
      await confirmWithCode(page);
      await expect(page).toHaveURL(/\/account\?done=1$/);
    }
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    // An application form, typed into and saved, is not kept either.
    if (!staff) {
      await openApplications();
      await page.goto("/account");
      await startApplication(page);
      await listening(page);
      await page.getByLabel("Full name as on your certificates").fill("Asha Verma");
      await saved(page);
    }
    await page.goto("/programmes/bsc-physics");
    await expect.poll(async () => (await storage(page)).urls).toContain("/programmes/bsc-physics");
    await page.goto(staff ? "/staff/leads" : "/account/privacy");
    await expect(page).toHaveURL(staff ? /\/staff\/leads$/ : /\/account\/privacy$/);
    await page.evaluate(async () => {
      await fetch("/api/health");
      await caches.open("old-cache");
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("old-db");
        request.onsuccess = () => { request.result.close(); resolve(); };
        request.onerror = () => reject(request.error);
      });
    });
    const before = await storage(page);
    expect(before.databases).toHaveLength(1);
    for (const path of before.urls) expect(path).toMatch(/^\/(offline$|programmes\/|_next\/static\/|fonts\/|icons\/)/);

    await page.getByRole("button", { name: "Sign out on this device" }).click();
    await expect(page).toHaveURL(staff ? /\/staff\/sign-in\?error=signed_out$/ : /\/sign-in\?error=signed_out$/);
    await expect.poll(() => storage(page)).toEqual({ names: ["static-precache"], urls: ["/offline", "/offline"], databases: [] });
  });
}
