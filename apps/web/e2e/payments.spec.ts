import { expect, test, type Page } from "@playwright/test";
import { adultAccount, openApplications, startApplication } from "./support/apply";
import { APP, FAKE, GATEWAY, OFF_APP } from "./support/env";
import { expectAccessible, resetBackend } from "./support/helpers";
import { lookWhenShooting } from "./support/look";
import { handOver } from "./support/parent";

// R2-M6: the payer's pages. What is due, the checkout, the payment page (a stand-in on another site), the way back and the receipt.

type Row = { id: string; status: string; orderId: string | null };
const pay = async (what: Record<string, unknown> = {}): Promise<Row[]> =>
  ((await (await fetch(`${FAKE}/__test/payments`, { method: "POST", body: JSON.stringify(what) })).json()) as { rows: Row[] }).rows;
const unreachable = (on: boolean) => fetch(`${GATEWAY}/__ctl/down?on=${on ? 1 : 0}`);
const set = async (patch: Record<string, unknown>): Promise<void> => {
  await fetch(`${FAKE}/__test/application-set`, { method: "POST", body: JSON.stringify(patch) });
};

test.beforeEach(async () => {
  await resetBackend();
  await openApplications();
  await unreachable(false);
  await pay({ on: true });
});

const NUMBER = "NA-A27-000001";
const now = (page: Page) => page.locator('li[aria-current="step"]');
const payButton = (page: Page) => page.getByRole("button", { name: /^Pay ₹/ });
const clean = async (page: Page) => {
  await expectAccessible(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
};

/** An adult who has sent an application that carries a fee. */
async function feeDue(page: Page, contact?: string): Promise<void> {
  await adultAccount(page, contact);
  await startApplication(page);
  await set({ status: "submitted", feeCharged: true, number: NUMBER, submittedAt: "2026-12-18T05:00:00.000Z" });
}
async function toCheckout(page: Page): Promise<void> {
  await payButton(page).click();
  await expect(page).toHaveURL(/\/account\/payments\/checkout\?payment=/);
}
async function toGateway(page: Page): Promise<void> {
  await toCheckout(page);
  await page.getByRole("button", { name: "Go to the payment page" }).click();
  await expect(page.getByRole("heading", { name: "Test payment page" })).toBeVisible();
}
async function payThere(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`^${APP}/account/payments/[0-9a-f-]{36}$`));
}

test("an applicant pays from the account page through the payment page on another site and lands on the receipt", async ({ page }, info) => {
  test.setTimeout(240_000);
  await feeDue(page);
  await page.goto("/account");
  await expect(now(page)).toContainText("The application fee is due. You can pay it here.");
  await expect(now(page)).not.toContainText("cannot be paid here");
  await clean(page);
  await lookWhenShooting(page, info, "pay-step");

  await now(page).getByRole("link", { name: "Pay the fee" }).click();
  await expect(page.getByRole("navigation", { name: "Your pages" }).getByRole("link", { name: "Payments" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "To pay" })).toBeVisible();
  const main = page.locator("main");
  await expect(main).toContainText("Application fee ₹1,000");
  await expect(main).toContainText(`Application ${NUMBER}`);
  await clean(page);
  await lookWhenShooting(page, info, "pay-due");

  await toCheckout(page);
  const checkout = page.url();
  await expect(main).toContainText("A card number is typed there, not here, and the college never sees it.");
  // What goes to the gateway: the order, the amount, the college's name and our own addresses. Nothing of the person.
  const form = page.locator(`form[action="${GATEWAY}/v1/checkout/embedded"]`);
  expect(await form.locator('input[type="hidden"]').evaluateAll((all) => all.map((i) => (i as HTMLInputElement).name))).toEqual(["key_id", "order_id", "amount", "currency", "name", "description", "callback_url", "cancel_url"]);
  const sent = await form.innerHTML();
  for (const theirs of ["Asha", "Rao", "9876543210", "98765", "@", NUMBER]) expect(sent).not.toContain(theirs);
  await expect(form.locator('input[name="name"]')).toHaveValue("New Age");
  await clean(page);
  await lookWhenShooting(page, info, "pay-checkout");

  await page.getByRole("button", { name: "Go to the payment page" }).click();
  await payThere(page);
  await expect(page.getByRole("heading", { level: 1, name: "Fee receipt" })).toBeVisible();
  const receipt = page.getByTestId("receipt");
  for (const line of ["NA-R27-000001", "₹1,000", "Asha Rao", "The applicant", "UPI", NUMBER, "Application fee", "New Age"]) await expect(receipt).toContainText(line);
  await expect(receipt).not.toContainText("GST");
  await expect(page).toHaveTitle("NA-R27-000001");
  await expect(page.getByRole("button", { name: "Print or save" })).toBeVisible();
  await clean(page);
  await lookWhenShooting(page, info, "pay-receipt");
  await page.emulateMedia({ media: "print" });
  await expect(receipt).toBeVisible();
  await expect(page.getByRole("banner")).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Your pages" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Print or save" })).toBeHidden();
  await page.emulateMedia({ media: "screen" });

  await page.goto("/account");
  await expect(page.locator('li[data-step="fee_paid"]')).toHaveAttribute("data-state", "done");
  await page.goto("/account/payments");
  await expect(main).toContainText("Paid");
  await expect(main).toContainText("How it was paid: UPI");
  await expect(payButton(page)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Receipt NA-R27-000001" })).toBeVisible();
  await clean(page);
  await lookWhenShooting(page, info, "pay-paid");
  // Back to the checkout page: it is read again, and offers nothing for money already taken.
  await page.goto(checkout);
  await expect(main).toContainText("This fee is already paid.");
  await expect(page.getByRole("button", { name: "Go to the payment page" })).toHaveCount(0);
  await lookWhenShooting(page, info, "pay-checkout-paid");
  await page.getByRole("link", { name: "Back to Payments" }).click();
  await expect(page).toHaveURL(/\/account\/payments\?child=[0-9a-f-]+$/);
});

test("the whole way works without JavaScript", async ({ page, browser }) => {
  test.setTimeout(180_000);
  await feeDue(page);
  const plain = await browser.newContext({ baseURL: APP, javaScriptEnabled: false });
  await plain.addCookies(await page.context().cookies());
  const p = await plain.newPage();
  await p.goto("/account/payments");
  await toGateway(p);
  await payThere(p);
  await expect(p.getByTestId("receipt")).toContainText("NA-R27-000001");
  // The button needs a script, so there is none.
  await expect(p.getByRole("button", { name: "Print or save" })).toHaveCount(0);
  await plain.close();
});

test("the gateway cannot be reached, the person goes back, a payment fails, and each can be tried again", async ({ page }, info) => {
  test.setTimeout(240_000);
  await feeDue(page);
  await page.goto("/account/payments");
  await unreachable(true);
  await payButton(page).click();
  await expect(page).toHaveURL(/\/account\/payments\?error=gateway$/);
  await expect(page.getByRole("alert").filter({ hasText: "The payment page could not be reached. Nothing was taken." })).toBeVisible();
  await expect(payButton(page)).toBeVisible();
  await lookWhenShooting(page, info, "pay-unreachable");
  await unreachable(false);

  await toGateway(page);
  await page.getByRole("link", { name: "Go back" }).click();
  await expect(page).toHaveURL(`${APP}/account/payments`);
  await expect(payButton(page)).toBeVisible();

  await toGateway(page);
  await page.getByRole("button", { name: "Fail" }).click();
  await expect(page).toHaveURL(`${APP}/account/payments?error=not_done`);
  await expect(page.getByRole("alert").filter({ hasText: "The payment was not completed. If money left your account, wait a few minutes" })).toBeVisible();
  await lookWhenShooting(page, info, "pay-not-done");
  await expect(payButton(page)).toBeVisible();

  const id = (await pay()).at(-1)!.id;
  await page.goto(`/account/payments/${id}`);
  await expect(page.locator("main")).toContainText("We are confirming your payment. This can take a few minutes. You do not need to pay again.");
  await expect(page.getByRole("link", { name: "Look again" })).toHaveAttribute("href", `/account/payments/${id}`);
  await expect(payButton(page)).toHaveCount(0);
  await clean(page);
  await lookWhenShooting(page, info, "pay-confirming");

  // The webhook says the try was refused.
  await pay({ refused: id });
  await page.goto(`/account/payments/${id}`);
  await expect(page.locator("main")).toContainText("The payment did not go through. Either nothing was taken, or your bank will give it back.");
  await clean(page);
  await lookWhenShooting(page, info, "pay-failed");
  await page.getByRole("link", { name: "Pay again" }).click();
  await page.getByRole("button", { name: "Go to the payment page" }).click();
  await payThere(page);
  await expect(page.getByTestId("receipt")).toContainText("NA-R27-000001");
});

test("paid twice shows one receipt and one payment being returned", async ({ page }, info) => {
  test.setTimeout(240_000);
  await feeDue(page);
  await page.goto("/account/payments");
  const second = await page.context().newPage();
  await second.goto(`${APP}/account/payments`);
  await toGateway(page);
  await toGateway(second);
  await payThere(page);
  await payThere(second);
  expect(second.url()).toBe(page.url());
  await second.close();

  await page.goto("/account/payments");
  const main = page.locator("main");
  await expect(main).toContainText("Being returned to you. It was paid twice.");
  await expect(page.getByRole("link", { name: /^Receipt / })).toHaveCount(1);
  await expect(payButton(page)).toHaveCount(0);
  await clean(page);
  await lookWhenShooting(page, info, "pay-twice");
  const twice = (await pay()).find((r) => r.status === "duplicate")!;
  await page.goto(`/account/payments/${twice.id}`);
  await expect(main).toContainText("This amount was paid twice. It is being returned to you.");
  await expect(page.getByTestId("receipt")).toHaveCount(0);
  await clean(page);
  await lookWhenShooting(page, info, "pay-returning");
});

test("a parent an adult still lets pay sees what is due and pays it, and learns nothing else", async ({ page, browser }, info) => {
  test.setTimeout(300_000);
  const { student, leadId } = await handOver(page, browser);
  await pay({ application: { leadId, by: "portal" } });

  await page.goto("/account");
  const view = page.getByTestId("linked-view");
  await expect(view).toContainText("Application fee ₹1,000");
  await expect(view.getByRole("button", { name: /^Pay ₹1,000/ })).toBeVisible();
  await expect(view).not.toContainText(/BSc|Physics|submitted|Fee paid/);
  await clean(page);
  await lookWhenShooting(page, info, "pay-linked");

  await page.goto(`/account/payments?child=${leadId}`);
  await expect(page.locator("main")).toContainText("Application fee ₹1,000");
  await expect(page.locator("main")).not.toContainText(/BSc|Physics/);
  await toGateway(page);
  await payThere(page);
  await expect(page.getByTestId("receipt")).toContainText("A parent or guardian");
  await expect(page.getByTestId("receipt")).toContainText("Maya Rao");
  await clean(page);
  await lookWhenShooting(page, info, "pay-receipt-parent");

  // The student reads the same payment as paid.
  await student.goto("/account/payments");
  await expect(student.locator("main")).toContainText("Paid");
  await expect(payButton(student)).toHaveCount(0);
  await student.context().close();
});

test("while online payment is off nothing offers to pay, and a forged post is refused", async ({ page }, info) => {
  test.setTimeout(180_000);
  await feeDue(page);
  await page.goto("/account/payments");
  const app = await page.locator('input[name="app"]').inputValue();
  // The database says on, the server has no gateway: the page reads as off.
  await page.goto(`${OFF_APP}/account/payments`);
  await expect(page.locator("main")).toContainText("ask the admissions office how to pay");
  await expect(payButton(page)).toHaveCount(0);
  const forged = (base: string, origin: string) => page.request.post(`${base}/api/v1/payments/start`, { form: { app, purpose: "application_fee" }, headers: { origin }, maxRedirects: 0 });
  expect((await forged(OFF_APP, OFF_APP)).headers().location).toBe(`${OFF_APP}/account/payments?error=off`);

  await pay({ on: false });
  await page.goto("/account/payments");
  await expect(page.locator("main")).toContainText("Application fee ₹1,000");
  await expect(page.locator("main")).toContainText("ask the admissions office how to pay");
  await expect(page.getByRole("link", { name: "+91 98765 11111" })).toBeVisible();
  await expect(payButton(page)).toHaveCount(0);
  await clean(page);
  await lookWhenShooting(page, info, "pay-off");
  await page.goto("/account");
  await expect(now(page)).toContainText("cannot be paid here yet");
  expect((await forged(APP, APP)).headers().location).toBe(`${APP}/account/payments?error=off`);
  expect((await forged(APP, "https://evil.test")).status()).toBe(403);
  expect(await pay()).toEqual([]);
  await page.goto("/account/payments?error=off");
  await expect(page.getByRole("alert").filter({ hasText: "Online payment is not open." })).toBeVisible();
});

test("money the college has or waits for is never called due, and an offer's fee waits for the answer", async ({ page }, info) => {
  test.setTimeout(300_000);
  await adultAccount(page);
  await page.goto("/account/payments");
  await expect(page.locator("main")).toContainText("Nothing to pay, and no payments yet.");
  await clean(page);
  await lookWhenShooting(page, info, "pay-nothing");

  await page.goto("/account");
  await startApplication(page);
  await set({ status: "submitted", feeCharged: true, number: NUMBER, submittedAt: "2026-12-18T05:00:00.000Z" });
  await pay({ office: { method: "bank_transfer" } });
  await page.goto("/account/payments");
  const main = page.locator("main");
  await expect(page.getByRole("heading", { name: "Being confirmed" })).toBeVisible();
  await expect(main).toContainText("The office is checking a payment it recorded. You do not need to pay again.");
  // The payment waited for is on the page once, in the row that says so.
  await expect(main).toContainText("How it was paid: Bank transfer");
  await expect(main.getByText("₹1,000")).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "Payments made" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "To pay" })).toHaveCount(0);
  await expect(payButton(page)).toHaveCount(0);
  await clean(page);
  await lookWhenShooting(page, info, "pay-office");
  await page.goto("/account");
  await expect(now(page)).toContainText("A payment of this fee is being confirmed.");
  await expect(now(page)).not.toContainText(/due/i);
  await lookWhenShooting(page, info, "pay-step-confirming");

  const later = new Date(Date.now() + 9 * 86_400_000).toISOString();
  await set({ status: "offer_issued", feeCharged: false, dates: { offer_at: "2026-12-20T05:00:00.000Z", offer_expires_at: later } });
  await pay({ offer: { amount: 4_500_000, status: "issued", expiresAt: later } });
  await page.goto("/account/payments");
  await expect(main).toContainText("Admission fee ₹45,000");
  await expect(main).toContainText("Accept the offer before paying this.");
  await expect(payButton(page)).toHaveCount(0);
  await clean(page);
  await lookWhenShooting(page, info, "pay-accept-first");

  await set({ status: "accepted" });
  await pay({ offer: { amount: 4_500_000, status: "accepted", expiresAt: later } });
  await page.goto("/account/payments");
  await expect(page.getByRole("button", { name: /^Pay ₹45,000/ })).toBeVisible();
  await pay({ offer: { amount: 4_500_000, status: "accepted", expiresAt: "2026-12-21T05:00:00.000Z" } });
  await page.goto("/account/payments");
  await expect(main).toContainText("The time to pay this has passed.");
  await expect(payButton(page)).toHaveCount(0);
  await lookWhenShooting(page, info, "pay-expired");

  // Paid, though an admission fee moves the application nowhere yet: the account page must not ask for it again.
  await pay({ offer: { amount: 4_500_000, status: "accepted", expiresAt: later } });
  await page.goto("/account/payments");
  await toGateway(page);
  await payThere(page);
  await page.goto("/account");
  await expect(now(page)).toHaveAttribute("data-step", "fee_received");
  await expect(now(page)).toContainText("There is nothing to pay for this fee.");
  await expect(now(page)).not.toContainText(/is due|cannot be paid/);
});

test("somebody who is not the payer learns nothing", async ({ page, browser }, info) => {
  test.setTimeout(180_000);
  await feeDue(page);
  await page.goto("/account/payments");
  await toCheckout(page);
  const id = new URL(page.url()).searchParams.get("payment")!;

  const other = await (await browser.newContext({ baseURL: APP })).newPage();
  await adultAccount(other, "98765 43211");
  for (const path of [`/account/payments/${id}`, `/account/payments/checkout?payment=${id}`, "/account/payments/00000000-0000-4000-8000-000000000999", "/account/payments/nonsense", "/account/payments/checkout"]) {
    await other.goto(path);
    await expect(other.getByRole("heading", { name: "Nothing was found" })).toBeVisible();
    await expect(other.locator("main")).not.toContainText(/₹|NA-A27/);
  }
  await lookWhenShooting(other, info, "pay-not-found");
  await other.goto("/account/payments");
  await expect(other.locator("main")).toContainText("Nothing to pay, and no payments yet.");
  await other.context().close();
});

test("a payment that got no seat never reads as paid; the waitlist is named only when it is so; a difference going back is said", async ({ page }, info) => {
  test.setTimeout(300_000);
  await feeDue(page);
  await pay({ seats: [
    { number: NUMBER, method: "upi", amount: 5_000_000, status: "captured_no_seat", onWaitlist: true },
    { number: NUMBER, method: "dd", amount: 4_500_000, status: "captured_no_seat" },
    { number: NUMBER, method: "card", amount: 6_000_000, status: "captured", part: { paise: 1_000_000, returned: false } },
    { number: NUMBER, method: "netbanking", amount: 5_000_000, status: "refunded", onWaitlist: true },
  ] });
  await page.goto("/account/payments");
  const main = page.locator("main");
  await expect(main).toContainText("The last seat was gone before this payment reached the college. The whole amount is being returned.");
  await expect(main).toContainText("This application is among those at the front of the waitlist.");
  await expect(main).toContainText("This payment did not get a seat. The admissions office has to return the whole amount.");
  await expect(main).toContainText("₹10,000 of this is being returned, because the new seat costs less.");
  // Money that is back still says why.
  await expect(main).toContainText("This payment did not get a seat. The whole amount was returned.");
  // The payment that has a seat offers its receipt, and the one that is back a receipt that says so. Money on its way back offers none.
  await expect(main.getByRole("link", { name: /^Receipt / })).toHaveCount(2);
  await clean(page);
  await lookWhenShooting(page, info, "pay-no-seat-list");

  const rows = await pay();
  const lost = rows.find((r) => r.status === "captured_no_seat")!;
  await page.goto(`/account/payments/${lost.id}`);
  await expect(main.getByRole("status")).toContainText("The last seat was gone before this payment reached the college.");
  await expect(main.getByRole("status")).toContainText("front of the waitlist");
  await expect(main).not.toContainText("Fee receipt");
  await expect(main).not.toContainText("Paid");
  await expect(payButton(page)).toHaveCount(0);
  await clean(page);
  await lookWhenShooting(page, info, "pay-no-seat-return");
  await page.goto(`/account/payments/checkout?payment=${lost.id}`);
  await expect(main).toContainText("A payment of this fee did not get a seat. Do not pay it again.");
  await clean(page);
  await lookWhenShooting(page, info, "pay-no-seat-checkout");
});

test("a difference the gateway has returned is on the receipt", async ({ page }, info) => {
  await feeDue(page);
  await pay({ seats: [{ number: NUMBER, method: "upi", amount: 6_000_000, status: "captured", part: { paise: 1_000_000, returned: true } }] });
  await page.goto("/account/payments");
  await expect(page.locator("main")).toContainText("₹10,000 of this was returned, because the new seat costs less.");
  await page.getByRole("link", { name: /^Receipt / }).click();
  await expect(page.getByTestId("receipt")).toContainText("Returned in part");
  await expect(page.getByTestId("receipt")).toContainText("₹10,000 on ");
  await clean(page);
  await lookWhenShooting(page, info, "pay-part-receipt");
});
