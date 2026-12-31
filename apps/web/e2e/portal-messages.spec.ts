import { expect, test, type Page } from "@playwright/test";
import { adultAccount } from "./support/apply";
import { FAKE } from "./support/env";
import { backendState, expectAccessible, openParentPath, resetBackend } from "./support/helpers";
import { lookWhenShooting } from "./support/look";
import { sealMessage } from "./support/messaging";
import { childDetails, consent, readyParent } from "./support/parent";

// R2-M3: the thread between the college and the person, read only, newest last.

test.beforeEach(resetBackend);

const add = async (o: { leadId: string; direction: "inbound" | "outbound"; text?: string; broken?: boolean; ago: number }): Promise<void> => {
  const body_enc = o.broken ? "\\x00ff" : await sealMessage(o.text!, o.leadId);
  await fetch(`${FAKE}/__test/message-add`, { method: "POST", body: JSON.stringify({ leadId: o.leadId, direction: o.direction, kind: "whatsapp", body_enc, subject_id: o.leadId, delivery_status: null, ago: o.ago }) });
};
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
const DAY = 86_400_000;

test("an applicant reads the thread by day, told in words who wrote, and a line that cannot be opened says so", async ({ page }, info) => {
  test.setTimeout(120_000);
  await adultAccount(page);
  await page.getByRole("navigation", { name: "Your pages" }).getByRole("link", { name: "Messages" }).click();
  await expect(page.getByText("No messages yet.")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Your pages" }).locator('[aria-current="page"]')).toHaveText("Messages");

  const leadId = (await backendState()).enquiries[0]!.leadId;
  await add({ leadId, direction: "inbound", text: "My number is [Aadhaar removed]. When does the hostel open?", ago: 3 * DAY });
  await add({ leadId, direction: "outbound", text: `The hostel opens on 1 August. ${"averylongwordwithoutanyspace".repeat(4)}`, ago: DAY });
  await add({ leadId, direction: "outbound", broken: true, ago: 60_000 });
  await page.reload();
  const lines = page.getByTestId("message");
  await expect(lines).toHaveCount(3);
  await expect(lines.nth(0)).toContainText("You");
  await expect(lines.nth(0)).toContainText("[Aadhaar removed]");
  await expect(lines.nth(1)).toContainText("The college");
  await expect(lines.nth(2)).toContainText("This message could not be opened.");
  await expect(page.getByRole("heading", { level: 2 })).toHaveCount(3);
  await expect(page.locator("main textarea, main input")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "admissions@newage.test" })).toBeVisible();
  await expectAccessible(page);
  await noSideways(page);
  await lookWhenShooting(page, info, "messages");
  await page.goto("/account/messages?lang=hi");
  await expect(lines.nth(0)).toContainText("[आधार हटाया गया]");
});

test("a parent with two children reads one child's thread at a time", async ({ page }) => {
  test.setTimeout(150_000);
  await openParentPath();
  await readyParent(page);
  await consent(page);
  await childDetails(page, "Maya");
  await expect(page).toHaveURL(/\/account\?added=/);
  await page.getByRole("link", { name: "Add another child" }).click();
  await consent(page);
  await childDetails(page, "Kiran");
  await expect(page).toHaveURL(/\/account\?added=/);
  const [maya, kiran] = (await backendState()).parent.children;
  await add({ leadId: maya!.leadId, direction: "outbound", text: "About Maya", ago: DAY });
  await add({ leadId: kiran!.leadId, direction: "outbound", text: "About Kiran", ago: DAY });

  // The link from the second child's account page keeps that child.
  await page.getByRole("navigation", { name: "Your pages" }).getByRole("link", { name: "Messages" }).click();
  await expect(page.getByTestId("message")).toContainText("About Kiran");
  await expect(page.getByText("About Maya")).toHaveCount(0);
  await page.getByRole("navigation", { name: "Switch child" }).getByRole("link", { name: "Maya" }).click();
  await expect(page.getByTestId("message")).toContainText("About Maya");
  await expect(page.getByText("About Kiran")).toHaveCount(0);
});
