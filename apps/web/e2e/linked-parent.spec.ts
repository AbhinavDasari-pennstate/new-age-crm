import { expect, test, type Browser, type Page } from "@playwright/test";
import { APP, FAKE } from "./support/env";
import { backendState, digilockerPerson, expectAccessible, openParentPath, resetBackend, turnEighteen } from "./support/helpers";
import { lookWhenShooting, shot } from "./support/look";
import { askForCode, childDetails, consent, enterCode } from "./support/parent";

// R2-M3: what a parent linked by an adult sees (fees due, payments, the offer and nothing else), and the adult ending that link.

test.beforeEach(resetBackend);

const facts = async (leadId: string, more: Record<string, unknown>): Promise<void> => {
  await fetch(`${FAKE}/__test/linked-facts`, { method: "POST", body: JSON.stringify({ leadId, fees_due: [], payments: [], offers: [], ...more }) });
};
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

/** A parent adds Maya, Maya turns 18 and takes the profile over with DigiLocker. */
async function handOver(page: Page, browser: Browser): Promise<{ student: Page; leadId: string }> {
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

test("the parent sees fees, payments and the offer; the adult removes their access without JavaScript", async ({ page, browser }, info) => {
  test.setTimeout(240_000);
  const { student, leadId } = await handOver(page, browser);

  await page.goto("/account");
  await expect(page.getByText("Nothing is due or paid yet, and there is no offer.")).toBeVisible();
  await lookWhenShooting(page, info, "linked-nothing");

  await facts(leadId, {
    fees_due: [{ purpose: "admission_fee", amount_paise: 4_500_000, due_at: "2026-12-30T05:00:00.000Z" }],
    payments: [{ purpose: "application_fee", amount_paise: 100_000, status: "captured", paid_at: "2026-12-10T05:00:00.000Z" }],
    offers: [{ programme: { en: "Bachelor of Science in Physics with Computational Methods", hi: "बीएससी भौतिकी, कम्प्यूटेशनल विधियों के साथ" }, status: "issued", issued_at: "2026-12-20T05:00:00.000Z", expires_at: "2026-12-30T05:00:00.000Z", has_letter: true }],
  });
  await page.goto("/account");
  const view = page.getByTestId("linked-view");
  await expect(view).toContainText("Admission fee ₹45,000");
  await expect(view).toContainText("Due by 30 December 2026.");
  await expect(view).toContainText("Application fee ₹1,000");
  await expect(view).toContainText("Waiting for an answer");
  await expect(view).toContainText("There is an offer letter. It cannot be opened here yet.");
  // Nothing to press but the office's number: nothing here can be paid, accepted or opened.
  await expect(view.getByRole("button")).toHaveCount(0);
  await expect(view.getByRole("link", { name: /letter|pay|accept/i })).toHaveCount(0);
  await expectAccessible(page);
  await noSideways(page);
  await lookWhenShooting(page, info, "linked-facts");

  await student.goto("/account");
  await expect(student.getByRole("heading", { name: "Your parent or guardian" })).toBeVisible();
  await expect(student.getByTestId("parent-keeps")).toContainText("your fees and payments and any offer");
  await lookWhenShooting(student, info, "linked-adult");
  await student.getByText("Remove their access").click();
  await expect(student.getByText("You cannot undo this here.")).toBeVisible();
  await expectAccessible(student);
  await shot(student, info, "linked-remove-open");

  const plain = await browser.newContext({ baseURL: APP, javaScriptEnabled: false });
  await plain.addCookies(await student.context().cookies());
  const still = await plain.newPage();
  await still.goto("/account");
  await still.getByText("Remove their access").click();
  await still.getByRole("button", { name: "Remove access" }).click();
  await expect(still).toHaveURL(/done=parent_removed/);
  await expect(still.getByRole("status").filter({ hasText: "Done. Your parent or guardian can no longer see anything here." })).toBeVisible();
  await expect(still.getByTestId("parent-keeps")).toHaveCount(0);
  await expect(still.getByText("Remove their access")).toHaveCount(0);

  await page.goto("/account");
  await expect(page.getByTestId("linked-view")).toHaveCount(0);
  await expect(page.getByText("Maya Rao")).toHaveCount(0);
});
