import { expect, test, type Page } from "@playwright/test";
import { adultAccount, listening, openApplications, saved, startApplication, stored } from "./support/apply";
import { resetBackend } from "./support/helpers";
import { lookWhenShooting, shot } from "./support/look";

// R2-M2: what a person types into the application form is never lost without the page saying so, and never written to the
// device or put in an address.

test.beforeEach(async () => {
  await resetBackend();
  await openApplications();
});

const slow = async (page: Page): Promise<void> => {
  // Lighthouse "mobile slow 4G", as in adult-enquiry.spec.ts.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 93_750 });
};

const name = (page: Page) => page.getByLabel("Full name as on your certificates");
const nationality = (page: Page) => page.getByLabel("Nationality");

test("half a section filled, the page reloaded in the middle of typing and the tab closed: every answer is there, and Continue lands on the same field", async ({ page, context }, info) => {
  test.setTimeout(150_000);
  if (info.project.metadata.lowEndAndroid) await slow(page);
  await adultAccount(page);
  await startApplication(page);
  await listening(page);

  await name(page).fill("Asha Verma");
  await page.getByLabel("Gender").selectOption("female");
  await nationality(page).pressSequentially("Indian");
  // No wait: the last keys are younger than the 700 ms pause.
  await page.reload();
  await expect(name(page)).toHaveValue("Asha Verma");
  await expect(page.getByLabel("Gender")).toHaveValue("female");
  await expect(nationality(page)).toHaveValue("Indian");

  await listening(page);
  await page.getByLabel("State of domicile").pressSequentially("Telangana");
  await saved(page);
  await shot(page, info, "application-saved");
  await page.close();
  const again = await context.newPage();
  if (info.project.metadata.lowEndAndroid) await slow(again);
  await again.goto("/account");
  await again.getByRole("link", { name: "Continue the application" }).click();
  await expect(again.getByLabel("State of domicile")).toBeFocused();
  await expect(again.getByLabel("State of domicile")).toHaveValue("Telangana");
  await expect(name(again)).toHaveValue("Asha Verma");
});

test("a save that fails is said and tried again; offline is said and sent when the connection returns", async ({ page, context }, info) => {
  test.setTimeout(90_000);
  await adultAccount(page);
  await startApplication(page);
  await lookWhenShooting(page, info, "application-section");
  await listening(page);
  const status = page.getByTestId("save-status");

  let failed = 0;
  await page.route("**/api/v1/application/save", (route) => (failed++ === 0 ? route.abort() : route.continue()));
  await name(page).fill("Asha Verma");
  await expect(status).toHaveText("Not saved yet. Trying again when you are online.");
  await expect(status).toHaveText("Saved", { timeout: 15_000 });
  expect(await stored("legal_name")).toBe("Asha Verma");

  await context.setOffline(true);
  await nationality(page).fill("Indian");
  await expect(status).toHaveText("Not saved yet. Trying again when you are online.");
  if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/${info.project.name}-application-offline.png`, fullPage: true });
  // Moving on while offline keeps the person on the page with what they typed.
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(nationality(page)).toHaveValue("Indian");
  await expect(page.getByRole("heading", { level: 1, name: "About you" })).toBeVisible();
  await context.setOffline(false);
  await expect(status).toHaveText("Saved", { timeout: 15_000 });
  expect(await stored("nationality")).toBe("Indian");
});

test("a refused answer is said under its field once the person leaves it, and a session that ended says so with a way back", async ({ page }, info) => {
  await adultAccount(page);
  await startApplication(page);
  await page.getByRole("button", { name: "All sections" }).or(page.getByText("All sections")).click();
  await shot(page, info, "application-all-sections");
  await page.getByRole("button", { name: /^Family/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Family" })).toBeVisible();
  await listening(page);

  const phone = page.getByLabel("Father's phone");
  await phone.pressSequentially("98765");
  await page.waitForTimeout(1200);
  await expect(page.getByText("Enter a 10 digit mobile number.")).toHaveCount(0);
  // Refused already, and still being typed: it is not scolded, and not called saved either.
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-state", "idle");
  await phone.blur();
  await expect(page.getByText("Not saved. Enter a 10 digit mobile number.")).toBeVisible();
  await expect(phone).toHaveAttribute("aria-invalid", "true");
  if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/${info.project.name}-application-refused.png`, fullPage: true });
  // The button does not walk past it.
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(phone).toBeFocused();
  await phone.fill("98765 43210");
  await phone.blur();
  await saved(page);
  await expect(page.getByText("Enter a 10 digit mobile number.")).toHaveCount(0);

  await page.route("**/api/v1/application/save", (route) => route.fulfill({ status: 401, contentType: "application/json", body: '{"code":"session"}' }));
  await page.getByLabel("Mother's name").fill("Sunita Verma");
  await expect(page.getByTestId("save-status")).toContainText("You have been signed out.");
  await expect(page.getByRole("link", { name: "Sign in again (opens a new tab)" })).toHaveAttribute("target", "_blank");
  await expect(page.getByLabel("Mother's name")).toHaveValue("Sunita Verma");
  if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/${info.project.name}-application-signed-out.png`, fullPage: true });
});

test("nothing typed is written to the device or put in an address", async ({ page }) => {
  await adultAccount(page);
  await startApplication(page);
  await listening(page);
  const urls: string[] = [];
  page.on("request", (r) => urls.push(decodeURIComponent(r.url())));
  await name(page).fill("Zephyrine Quill");
  await saved(page);
  await nationality(page).pressSequentially("Atlantean");
  await page.reload();
  await expect(nationality(page)).toHaveValue("Atlantean");
  await listening(page);
  await page.getByLabel("State of domicile").pressSequentially("Lemuria");
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Family" })).toBeVisible();

  const kept = await page.evaluate(async () => {
    const out: string[] = [JSON.stringify(localStorage), JSON.stringify(sessionStorage), document.cookie];
    for (const key of await caches.keys()) {
      for (const request of await (await caches.open(key)).keys()) {
        out.push(request.url, await (await (await caches.open(key)).match(request))!.text());
      }
    }
    for (const db of await indexedDB.databases()) out.push(`database:${db.name}`);
    return out.join("\n");
  });
  for (const word of ["Zephyrine", "Atlantean", "Lemuria"]) {
    expect(kept).not.toContain(word);
    expect(urls.join("\n")).not.toContain(word);
    expect(page.url()).not.toContain(word);
  }
  expect(kept).not.toContain("database:");
});
