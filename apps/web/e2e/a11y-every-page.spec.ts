import { withdrawLink } from "@newage/core/privacy";
import { expect, test, type Page } from "@playwright/test";
import { routes } from "./support/a11y-routes";
import { openApplications } from "./support/apply";
import { openBreach } from "./support/breach";
import { campaignsState, seedCampaigns } from "./support/campaigns";
import { confirmWithCode, passAgeGate, sendDetails } from "./support/enquiry";
import { seed } from "./support/documents";
import { APP, FAKE, SESSION_SECRET } from "./support/env";
import { backendState, expectAccessible, openParentPath, resetBackend, seedApplications, seedMyDay, seedOverview, signInAndEnrol, signInAsStaff, turnEighteen } from "./support/helpers";
import { PARENT_CONV, seedParentWithTwoChildren } from "./support/inbox";
import { picture, seedCases, signInOfficer } from "./support/scrutiny";
import { seedPayments, signInAccounts } from "./support/payments-staff";
import { COLLEGE, PHYSICS, seedMeritSeats, signInMerit } from "./support/merit";
import { askForCode, childDetails, consent, declareAdult, enterCode, LINK } from "./support/parent";

test.beforeEach(resetBackend);

async function startEnquiry(page: Page) {
  await passAgeGate(page);
  await sendDetails(page, { contact: "98765 43210", ticks: ["Contact me about my enquiry", "Send me updates by email"] });
  await expect(page).toHaveURL(/\/enquire\/verify$/);
}

async function makePrivacyRequest(page: Page) {
  await page.goto("/enquire");
  await startEnquiry(page);
  await confirmWithCode(page);
  await expect(page).toHaveURL(/\/account\?done=1$/);
  await page.goto("/account/privacy");
  await page.getByLabel("I want to").selectOption({ label: "Correct something that is wrong" });
  await page.getByLabel("Tell us more").fill("My state is wrong");
  await page.getByRole("button", { name: "Send to the college" }).click();
  await expect(page.getByRole("status").first()).toHaveText("Your request has gone to the college. You can follow it below.");
  await page.context().clearCookies();
}

async function visit(page: Page, path: string) {
  switch (path) {
    case "/sign-in/verify":
      await page.getByLabel("Your mobile number").fill("98765 43210");
      await expect(page.locator('input[name="cf-turnstile-response"]')).toBeAttached();
      await page.getByRole("button", { name: "Send code" }).click();
      return;
    case "/staff/mfa":
      return signInAsStaff(page);
    case "/enquire/verify":
      return startEnquiry(page);
    case "/account":
      return confirmWithCode(page);
    case "/account/documents":
      await seed({ applications: [{}], documents: [{ type: "class_10" }, { type: "photo", scanStatus: "refused", scanNote: "locked" }] });
      break;
    case "/account/apply":
      await openApplications();
      await page.goto("/account");
      return page.getByRole("link", { name: "Start the application" }).click();
    case "/account/application/[id]":
      await page.getByRole("checkbox", { name: /process my application/ }).check();
      await page.getByLabel("First choice").selectOption({ label: "BSc Physics" });
      return page.getByRole("button", { name: "Start" }).click();
    case "/account/application/[id]/check":
      return page.getByRole("button", { name: "Check and send" }).click();
    // Without a payment of their own these two say that nothing was found; payments.spec.ts reads them with one.
    case "/account/payments/checkout":
      path = "/account/payments/checkout?payment=00000000-0000-4000-8000-000000000999";
      break;
    case "/account/payments/[id]":
      path = "/account/payments/00000000-0000-4000-8000-000000000999";
      break;
    case "/privacy/withdraw": {
      const enquiryRef = (await backendState()).enquiries[0]!.ref;
      await page.context().clearCookies();
      path = withdrawLink({ baseUrl: APP, secret: SESSION_SECRET, enquiryRef, purpose: "marketing_email" });
      break;
    }
    case "/parent/start":
      await openParentPath();
      path = LINK;
      break;
    case "/parent/verify":
      return askForCode(page, "meera@family.test");
    case "/parent/identify":
    case "/claim/identify":
      return enterCode(page);
    case "/parent/consent":
      return declareAdult(page);
    case "/parent/child":
      return consent(page);
    case "/claim":
      await childDetails(page, "Maya");
      await expect(page).toHaveURL(/\/account\?added=/);
      await turnEighteen((await backendState()).parent.children[0]!.leadId);
      await page.context().clearCookies();
      break;
    case "/claim/verify": {
      const child = (await backendState()).parent.children[0]!;
      const [year, month, day] = child.dob.split("-");
      await page.getByLabel("Reference number").fill(child.ref);
      await page.getByLabel("Day").fill(String(Number(day)));
      await page.getByLabel("Month").fill(String(Number(month)));
      await page.getByLabel("Year").fill(year!);
      await page.getByLabel("Your own mobile number or email address").fill("maya@student.test");
      await expect(page.locator('input[name="cf-turnstile-response"]')).toBeAttached();
      await page.getByRole("button", { name: "Send me a code" }).click();
      return;
    }
    case "/staff/claims":
      await page.getByRole("button", { name: "Ask a counsellor instead" }).click();
      await expect(page).toHaveURL(/\/account$/);
      await page.context().clearCookies();
      await signInAndEnrol(page, "ravi@college.test");
      break;
    case "/staff/setup/forms/[programmeId]":
      path = "/staff/setup/forms/33333333-3333-4333-8333-000000000001";
      break;
    case "/programmes/[slug]":
      path = "/programmes/bsc-physics";
      break;
    case "/staff/payments/[id]": {
      await seedPayments({ taken: { number: "NA-A27-000011", method: "card" } });
      const { rows } = (await (await fetch(`${FAKE}/__test/payments`, { method: "POST", body: "{}" })).json()) as { rows: { id: string }[] };
      path = `/staff/payments/${rows[0]!.id}`;
      break;
    }
    case "/staff/scrutiny/[id]":
      return page.getByRole("link", { name: "Start with the oldest" }).click();
    case "/staff/setup/templates/[id]":
      path = `/staff/setup/templates/${(await backendState()).templates[0]!.id}`;
      break;
    case "/staff/leads/[id]":
      return page.getByRole("link", { name: /Asha Rao/ }).click();
    case "/staff/campaigns/[id]":
      path = `/staff/campaigns/${(await campaignsState())[0]!.id}`;
      break;
    case "/staff/inbox/[id]":
      path = `/staff/inbox/${PARENT_CONV}`;
      break;
    case "/staff/seat-matrix/[programme]":
      path = `/staff/seat-matrix/${PHYSICS}`;
      break;
    case "/staff/merit/[programme]":
      path = `/staff/merit/${PHYSICS}`;
      break;
    case "/staff/breach/[id]":
      return openBreach(page, { drill: true });
    case "/staff/privacy/[id]":
      path = `/staff/privacy/${(await backendState()).privacy.requests[0]!.id}`;
      break;
  }
  expect((await page.goto(path))?.ok()).toBe(true);
}

for (const colorScheme of ["light", "dark"] as const) {
  for (const [group, paths] of Object.entries(routes)) {
    test(`${group} pages in ${colorScheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      if (group === "ravi") {
        await seedMyDay();
        await seedParentWithTwoChildren();
      }
      if (group === "director") await seedOverview();
      if (group === "director") await seedApplications();
      if (group === "director" || group === "merit") await seedMeritSeats(COLLEGE);
      // The merit officer's home is the merit lists, not Staff home.
      if (group === "merit") await signInMerit(page);
      if (group === "accounts") {
        await seedPayments({ on: true, applicants: [{ number: "NA-A27-000011", name: "Asha Rao" }] });
        await signInAccounts(page);
      }
      if (group === "dpo") await makePrivacyRequest(page);
      if (group === "marketing") await seedCampaigns("states");
      if (group === "officer") {
        await seedCases([{ name: "Asha Verma", number: "NA-27-000102", hoursAgo: 30, documents: [{ type: "class_10", bytes: await picture(page, ["Marks"]) }] }]);
        await signInOfficer(page);
      }
      if (["admin", "director", "ravi", "dpo", "marketing"].includes(group)) await signInAndEnrol(page, `${group}@college.test`);

      for (const path of paths) {
        await test.step(path, async () => {
          await visit(page, path);
          const pattern = path.replace("[id]", "[0-9a-f-]{36}").replace("[programmeId]", "[0-9a-f-]{36}").replace("[programme]", "[0-9a-f-]{36}").replace("[slug]", "bsc-physics");
          await expect(page).toHaveURL((url) => new RegExp(`^${pattern}$`).test(url.pathname));
          await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
          await expectAccessible(page);
        });
      }
    });
  }
}
