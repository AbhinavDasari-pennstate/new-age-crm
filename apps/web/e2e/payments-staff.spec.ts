import { readFile } from "node:fs/promises";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { APP } from "./support/env";
import { expectAccessible, resetBackend, signInAndEnrol } from "./support/helpers";
import { lookWhenShooting } from "./support/look";
import { signInMerit } from "./support/merit";
import { seedPayments, signInAccounts } from "./support/payments-staff";

// R2-M6: the staff's payment pages. Who records cannot check, the amount is never typed, a team leader or counsellor sees no money, the morning
// after a mismatch the accounts officer and the director cannot miss it, and the file names nobody.

const ASHA = { number: "NA-A27-000011", name: "Asha Rao" };
const DEV = { number: "NA-A27-000012", name: "Dev Kumar" };
const MEERA = { number: "NA-A27-000013", name: "Meera Iyer" };

test.beforeEach(async () => {
  await resetBackend();
  await seedPayments({ on: true, applicants: [ASHA, DEV, MEERA] });
});

const clean = async (page: Page) => {
  await expectAccessible(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
};
const main = (page: Page) => page.locator("main");
const other = async (browser: Browser, javaScriptEnabled = true): Promise<Page> => (await browser.newContext({ baseURL: APP, javaScriptEnabled })).newPage();
/** The director is not on Payments by default, and has no Payments on a phone bar: Staff home leads there. */
async function director(page: Page): Promise<void> {
  await signInAndEnrol(page, "director@college.test");
}
async function record(page: Page, number: string, draft: string): Promise<void> {
  await page.goto("/staff/payments/new");
  await page.getByLabel("Application number").fill(number);
  await page.getByRole("button", { name: "Find the application" }).click();
  await page.getByLabel("How it came").selectOption({ label: "Demand draft" });
  await page.getByLabel("Draft or transfer number").fill(draft);
  await page.getByLabel("Bank").fill("State Bank of India");
}
const save = (page: Page) => page.getByRole("button", { name: "Record the payment" }).click();

test("one person records a demand draft, cannot check it, and a second person approves it", async ({ page, browser }, info) => {
  test.setTimeout(300_000);
  await signInAccounts(page);
  await expect(main(page)).toContainText("No payments yet.");
  await clean(page);
  await lookWhenShooting(page, info, "staff-pay-empty");
  await page.getByRole("link", { name: "Record an office payment" }).click();
  await clean(page);
  await lookWhenShooting(page, info, "staff-pay-new");
  await page.getByLabel("Application number").fill("NA-A27-999999");
  await page.getByRole("button", { name: "Find the application" }).click();
  await expect(main(page)).toContainText("No application has that number.");

  await record(page, ASHA.number, "12");
  await expect(main(page)).toContainText("For Asha Rao, application NA-A27-000011");
  await expect(page.getByRole("heading", { name: "Details" })).toBeVisible();
  await expect(main(page)).toContainText("₹1,000");
  // The amount is read, never typed.
  expect(await page.locator('input[name*="amount"]').count()).toBe(0);
  await clean(page);
  await lookWhenShooting(page, info, "staff-pay-new-found");
  // Photographing reloads the page, so the form is filled again.
  await record(page, ASHA.number, "12");
  await save(page);
  await expect(page).toHaveURL(/\/staff\/payments\/new\?found=1&error=reference$/);
  await expect(page.getByLabel("Draft or transfer number")).toHaveValue("12");
  await expect(page.getByLabel("Bank")).toHaveValue("State Bank of India");
  await expect(main(page)).toContainText("Write the draft number: 6 to 20 letters or digits.");
  await clean(page);
  await lookWhenShooting(page, info, "staff-pay-new-refused");

  await page.getByLabel("Draft or transfer number").fill("004512 7781");
  await save(page);
  await expect(page).toHaveURL(/\/staff\/payments\/[0-9a-f-]{36}\?done=recorded$/);
  const address = new URL(page.url()).pathname;
  await expect(main(page)).toContainText("Recorded. It now waits for a second person to check it.");
  await expect(main(page)).toContainText("You recorded this, so somebody else has to check it.");
  await expect(main(page)).toContainText("Recorded on");
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await clean(page);
  await lookWhenShooting(page, info, "staff-pay-own");
  // A forged check of one's own payment is refused by the database, whatever the page offered.
  const forged = await page.request.post("/staff/payments/action", { form: { intent: "check", payment_id: address.split("/").at(-1)!, ok: "1" }, headers: { origin: APP }, maxRedirects: 0 });
  expect(forged.headers().location).toContain("error=own");

  // The same draft cannot be recorded twice, and the application says one is waiting.
  await page.goto("/staff/payments/new");
  await page.getByLabel("Application number").fill(ASHA.number);
  await page.getByRole("button", { name: "Find the application" }).click();
  await expect(main(page)).toContainText("an office payment is already waiting for its check.");
  await lookWhenShooting(page, info, "staff-pay-new-waiting");

  const second = await other(browser);
  await director(second);
  await expect(second.getByRole("link", { name: "Payments: 1 waiting for you" })).toBeVisible();
  await second.goto(address);
  await expect(main(second)).toContainText("Approving says that demand draft 0045127781 on State Bank of India, received on");
  await expect(main(second)).toContainText("for ₹1,000, is in the office and is for this application.");
  await clean(second);
  await lookWhenShooting(second, info, "staff-pay-check");
  await second.getByRole("button", { name: "Refuse" }).click();
  await expect(main(second)).toContainText("To refuse, write a note of at least 3 letters.");
  await lookWhenShooting(second, info, "staff-pay-check-note");
  await second.getByRole("button", { name: "Approve" }).click();
  await expect(main(second)).toContainText("Approved. The fee now counts as paid.");
  await expect(second.getByTestId("receipt")).toContainText("NA-R27-000001");
  await expect(second.getByTestId("receipt")).toContainText("Asha Rao");
  await clean(second);
  await lookWhenShooting(second, info, "staff-pay-paid");
  await second.context().close();
});

test("money waiting for its check is still approved after the person's record is closed, naming nobody", async ({ page, browser }, info) => {
  test.setTimeout(300_000);
  await signInAccounts(page);
  await record(page, MEERA.number, "004512 7799");
  await save(page);
  await expect(page).toHaveURL(/\?done=recorded$/);
  await seedPayments({ closed: [MEERA.number] });

  const closed = "Name not shown: this person's record is closed";
  const whose = /Meera|Iyer|NA-A27-000013/;
  const second = await other(browser);
  await director(second);
  await second.goto("/staff/payments?state=to_check");
  await expect(main(second)).toContainText(closed);
  await expect(main(second)).not.toContainText(whose);
  await main(second).getByRole("link", { name: closed }).click();
  await expect(main(second)).toContainText("Approving says that demand draft 0045127799");
  await expect(main(second)).toContainText("for ₹1,000, is in the office.");
  await expect(main(second)).not.toContainText("for this application");
  await expect(main(second)).toContainText(closed);
  await expect(main(second)).not.toContainText(whose);
  await clean(second);
  await lookWhenShooting(second, info, "staff-pay-check-closed");

  await second.getByRole("button", { name: "Approve" }).click();
  await expect(main(second)).toContainText("Approved. The fee now counts as paid.");
  await expect(main(second)).not.toContainText("cannot be shown");
  await expect(main(second)).not.toContainText(whose);
  await expect(second.getByRole("link", { name: "Back to Payments" })).toBeVisible();
  await clean(second);
  await lookWhenShooting(second, info, "staff-pay-closed-done");
  await second.context().close();
});

test("the whole way works without JavaScript, and an online payment taken meanwhile is said", async ({ page, browser }, info) => {
  test.setTimeout(240_000);
  await signInAccounts(page);
  const plain = await other(browser, false);
  await plain.context().addCookies(await page.context().cookies());
  await record(plain, DEV.number, "UTR1234567");
  await plain.getByLabel("How it came").selectOption({ label: "Bank transfer" });
  await save(plain);
  await expect(main(plain)).toContainText("You recorded this, so somebody else has to check it.");
  const address = new URL(plain.url()).pathname;

  // The payer pays online while the second person has the page open: the approval is answered, and only refusing is left.
  const second = await other(browser, false);
  await director(second);
  await second.goto(address);
  await seedPayments({ taken: { number: DEV.number, method: "upi" } });
  await second.getByRole("button", { name: "Approve" }).click();
  await expect(main(second)).toContainText("Another payment of this fee is already on record. Refuse this one, with a note.");
  await expect(second.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await expect(main(second)).not.toContainText("Approving says");
  // Opened again, the other payment is on the page and the database answers the same.
  await second.goto(address);
  await second.getByRole("button", { name: "Approve" }).click();
  await expect(main(second)).toContainText("Another payment of this fee is already on record. Refuse this one, with a note.");
  await expect(second.getByRole("button", { name: "Approve" })).toHaveCount(0);
  // The picture needs scripts: the same page in a browser that has them.
  const seeing = await other(browser);
  await seeing.context().addCookies(await second.context().cookies());
  await seeing.goto(second.url());
  await lookWhenShooting(seeing, info, "staff-pay-already-paid");
  await seeing.context().close();
  await second.getByLabel("Note (needed to refuse)").fill("Paid online; draft to be returned");
  await second.getByRole("button", { name: "Refuse" }).click();
  await expect(main(second)).toContainText("Refused. Nothing was taken in.");
  await expect(main(second)).toContainText("Refused at the check");
  await second.goto("/staff/payments");
  await expect(main(second)).toContainText("Paid");
  await expect(main(second)).toContainText("Refused at the check");
  await second.context().close();
  await plain.context().close();
});

test("the morning after a mismatch the accounts officer and the director cannot miss it; nobody else sees it", async ({ page, browser }, info) => {
  test.setTimeout(300_000);
  // Large sums, so that the picture shows "In brief" holding them: ₹48,75,000 taken and ₹12,50,000 on its way back.
  await seedPayments({ taken: { number: ASHA.number, method: "card", amount: 487_500_000, returning: 125_000_000 } });
  await signInAccounts(page);
  await page.goto("/staff/payments/checks");
  await expect(main(page)).toContainText("No night has been checked against the payment gateway.");
  await lookWhenShooting(page, info, "staff-pay-checks-never");

  const day = (back: number) => new Date(Date.now() + 330 * 60_000 - back * 86_400_000).toISOString().slice(0, 10);
  const night = (back: number, gaps: number) => ({ day: day(back), status: "done", gateway_count: 2, gateway_paise: 250_000, our_count: gaps ? 1 : 2, our_paise: gaps ? 100_000 : 250_000, recovered: 0, gaps });
  await seedPayments({
    nights: [night(1, 1), night(3, 0)],
    gaps: [{ id: "00000000-0000-4000-8000-00000000a001", kind: "unknown_payment", gateway_payment_id: "pay_Lost00000001", payment_id: null, application_number: null, gateway_paise: 150_000, our_paise: null, found_at: new Date().toISOString() }],
  });
  await page.goto("/staff/payments");
  await expect(main(page)).toContainText("The nightly check found 1 thing to look into.");
  // The count is beside Payments in the sidebar; on a phone the accounts officer lands on the list, where the line above says it.
  if (info.project.name === "desktop-1440") await expect(page.getByRole("link", { name: /^Payments\s*1/ })).toBeVisible();
  await expect(main(page)).toContainText("₹48,75,000");
  await expect(main(page)).toContainText("₹12,50,000");
  // "In brief": no amount takes two lines or runs into its label, and the labels of a column start at one edge.
  const figures = await main(page).locator("section[aria-labelledby=brief] dl > div").evaluateAll((all) => all.map((d) => {
    const dt = d.querySelector("dt")!.getBoundingClientRect();
    const dd = d.querySelector("dd")!;
    const amount = document.createRange();
    amount.selectNodeContents(document.createTreeWalker(dd, NodeFilter.SHOW_TEXT).nextNode()!);
    return { column: Math.round(d.getBoundingClientRect().left), label: Math.round(dt.left), lines: new Set([...amount.getClientRects()].map((r) => Math.round(r.top))).size, overlap: amount.getBoundingClientRect().right > dt.left };
  }));
  expect(figures.filter((f) => f.lines !== 1 || f.overlap)).toEqual([]);
  for (const column of new Set(figures.map((f) => f.column))) expect(new Set(figures.filter((f) => f.column === column).map((f) => f.label)).size).toBe(1);
  await clean(page);
  await lookWhenShooting(page, info, "staff-pay-list");

  await page.getByRole("link", { name: "See the nightly checks" }).click();
  await expect(main(page)).toContainText("A payment we do not know");
  await expect(main(page)).toContainText("pay_Lost00000001");
  await expect(main(page)).toContainText("₹1,500");
  await expect(main(page)).toContainText("The check did not run.");
  await clean(page);
  await lookWhenShooting(page, info, "staff-pay-checks");

  const boss = await other(browser);
  await director(boss);
  await expect(boss.getByRole("link", { name: "Payments: 1 waiting for you" })).toBeVisible();
  await boss.goto("/staff/payments");
  await expect(main(boss)).toContainText("The nightly check found 1 thing to look into.");
  await boss.context().close();

  await page.getByLabel("What was done (to close it)").fill("ok");
  await page.getByRole("button", { name: "Close it" }).click();
  await page.getByLabel("What was done (to close it)").fill("Returned from the dashboard");
  await page.getByRole("button", { name: "Close it" }).click();
  await expect(page).toHaveURL(/\/staff\/payments\/checks\?done=closed$/);
  await expect(main(page)).toContainText("Nothing to look into.");
  await page.getByText("Closed recently").click();
  await expect(main(page)).toContainText("Returned from the dashboard");
  await clean(page);
  await lookWhenShooting(page, info, "staff-pay-checks-closed");

  for (const who of ["tl@college.test", "merit@college.test"]) {
    const p = await other(browser);
    if (who.startsWith("tl")) await signInAndEnrol(p, who);
    else await signInMerit(p);
    await p.goto("/staff/payments/checks");
    await expect(main(p)).toContainText("Your roles do not include this page.");
    await expect(main(p)).not.toContainText(/pay_Lost|₹/);
    await p.context().close();
  }
});

test("the merit officer reads amounts but records and downloads nothing; a counsellor and a team leader see no money at all", async ({ page, browser }, info) => {
  test.setTimeout(240_000);
  await seedPayments({ taken: { number: ASHA.number, method: "card" } });
  await signInMerit(page);
  await page.goto("/staff/payments");
  await expect(main(page)).toContainText("₹1,000");
  await expect(page.getByRole("link", { name: "Record an office payment" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Download the list" })).toHaveCount(0);
  await expect(main(page)).not.toContainText("In brief");
  await clean(page);
  await lookWhenShooting(page, info, "staff-pay-list-merit");

  for (const who of ["ravi@college.test", "tl@college.test"]) {
    const p = await other(browser);
    await signInAndEnrol(p, who);
    await p.goto("/staff/payments");
    await expect(main(p)).toContainText("Asha Rao");
    await expect(main(p)).toContainText("Paid");
    for (const word of [/₹/, /NA-R27/, /Card/, /Settled/, /Not charged/, /In brief/]) await expect(main(p)).not.toContainText(word);
    await expect(p.getByLabel("How it came")).toHaveCount(0);
    await clean(p);
    if (who.startsWith("ravi")) await lookWhenShooting(p, info, "staff-pay-list-cut");
    // A filter by how it came, written by hand, answers nothing and names nothing.
    await p.goto("/staff/payments?channel=office");
    await expect(main(p)).toContainText("Those filters cannot be used.");
    await p.goto("/staff/payments");
    await main(p).getByRole("link", { name: /Asha Rao/ }).click();
    await expect(main(p)).toContainText("Paid");
    for (const word of [/₹/, /NA-R27/, /Card/, /receipt/i]) await expect(main(p)).not.toContainText(word);
    await clean(p);
    if (who.startsWith("ravi")) await lookWhenShooting(p, info, "staff-pay-one-cut");
    await p.context().close();
  }
});

test("the administrator sets the fees, is told who is waiting, and a wrong amount stays on the page", async ({ page }, info) => {
  test.setTimeout(240_000);
  await signInAndEnrol(page, "admin@college.test");
  await page.goto("/staff/setup");
  await main(page).getByRole("link", { name: "Fees" }).click();
  await expect(page).toHaveURL(/\/staff\/setup\/fees$/);
  await expect(main(page)).toContainText("3 applications are waiting for this fee.");
  await expect(main(page)).toContainText("Online payment is on, set by your technical team.");
  await expect(main(page)).toContainText("Receipts show no tax, set by your technical team.");
  await clean(page);
  await lookWhenShooting(page, info, "staff-pay-fees");
  const first = page.locator('form[action="/staff/setup/fees/action"]').first();
  await first.getByLabel("Application fee (₹)").fill("about 500");
  await first.getByRole("button").click();
  await expect(main(page)).toContainText("Write an amount from 0 to 10,00,000 rupees, in figures.");
  await expect(first.getByLabel("Application fee (₹)")).toHaveValue("about 500");
  await clean(page);
  await lookWhenShooting(page, info, "staff-pay-fees-refused");
  await first.getByLabel("Application fee (₹)").fill("0");
  await first.getByLabel("Admission fee (₹)").fill("45,000");
  await first.getByRole("button").click();
  await expect(main(page)).toContainText("Fees saved. The applications that were waiting");
  await expect(first.getByLabel("Admission fee (₹)")).toHaveValue("45000");
});

test("a draft whose seat is gone when it is checked is a result: the office returns the money, and the page says why", async ({ page }, info) => {
  test.setTimeout(240_000);
  await seedPayments({ seats: [{ number: MEERA.number, method: "dd", amount: 5_000_000, status: "created", seatGone: true }] });
  await signInAccounts(page);
  await page.goto("/staff/payments?state=to_check");
  await main(page).getByRole("link", { name: /Meera Iyer/ }).click();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(main(page)).toContainText("This payment did not get a seat. The office has to return the whole amount itself: the payment gateway cannot.");
  await expect(main(page)).not.toContainText("That did not work");
  await expect(main(page)).toContainText("To be returned by the office");
  await expect(main(page)).toContainText("₹50,000 to be returned. Owed since ");
  await expect(main(page)).toContainText("Why: this payment did not get a seat.");
  await expect(main(page)).toContainText("The office has to return this itself.");
  await expect(main(page)).not.toContainText("Waiting to be sent");
  // Money on its way back is not a paid fee: its number is there, no receipt to print.
  await expect(main(page)).toContainText("NA-R27-");
  await expect(main(page)).not.toContainText("Print or save");
  await clean(page);
  await lookWhenShooting(page, info, "staff-pay-no-seat");
  await page.goto("/staff/payments");
  await expect(main(page)).toContainText("To be returned by the office");
  await clean(page);
  await lookWhenShooting(page, info, "staff-pay-list-by-hand");
});

test("the balance of a dearer seat is approved beside the payment of the first one", async ({ page }) => {
  await seedPayments({ seats: [
    { number: MEERA.number, method: "upi", amount: 5_000_000, status: "captured" },
    { number: MEERA.number, method: "dd", amount: 1_000_000, status: "created", balance: true },
  ] });
  await signInAccounts(page);
  await page.goto("/staff/payments?state=to_check");
  await main(page).getByRole("link", { name: /Meera Iyer/ }).click();
  await expect(main(page)).toContainText("₹50,000");
  await expect(main(page)).not.toContainText("Another payment of this fee is already on record.");
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(main(page)).toContainText("Approved");
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
});

test("money going back says why: paid twice, no seat, or a cheaper seat", async ({ page }, info) => {
  test.setTimeout(240_000);
  await seedPayments({
    taken: { number: ASHA.number, method: "card", returning: 100_000 },
    seats: [
      { number: DEV.number, method: "upi", amount: 5_000_000, status: "captured_no_seat" },
      { number: MEERA.number, method: "upi", amount: 5_000_000, status: "captured", part: { paise: 1_000_000, returned: false } },
    ],
  });
  await signInAccounts(page);
  const open = async (who: string, state: RegExp) => {
    await page.goto("/staff/payments");
    await main(page).locator("li").filter({ hasText: who }).filter({ hasText: state }).getByRole("link").click();
  };
  await open("Asha Rao", /Being returned/);
  await expect(main(page)).toContainText("Why: it was paid twice.");
  await open("Dev Kumar", /Being returned/);
  await expect(main(page)).toContainText("Why: this payment did not get a seat.");
  await expect(main(page)).toContainText("Waiting to be sent");
  await lookWhenShooting(page, info, "staff-pay-no-seat-online");
  await open("Meera Iyer", /Paid/);
  await expect(main(page)).toContainText("₹10,000, Waiting to be sent");
  await expect(main(page)).toContainText("Why: the new seat costs less.");
  await clean(page);
  await lookWhenShooting(page, info, "staff-pay-part");
});

test("the four seat disagreements are on the checks page with what to do, and no category or count", async ({ page }, info) => {
  test.setTimeout(240_000);
  const gap = (n: number, kind: string, over: Record<string, unknown> = {}) =>
    ({ id: `00000000-0000-4000-8000-00000000b00${n}`, kind, gateway_payment_id: null, payment_id: null, application_number: null, gateway_paise: null, our_paise: null, found_at: new Date().toISOString(), ...over });
  await seedPayments({ gaps: [
    gap(1, "seat_over", { programme: { en: "BSc Physics", hi: "बीएससी भौतिकी" }, academic_year: "2027-28" }),
    gap(2, "seat_no_payment", { application_number: ASHA.number }),
    gap(3, "payment_no_seat", { application_number: DEV.number, our_paise: 5_000_000 }),
    gap(4, "seat_twice", { application_number: MEERA.number }),
  ] });
  await signInAccounts(page);
  await page.goto("/staff/payments/checks");
  // Seats are checked with no gateway night at all.
  await expect(main(page)).toContainText("Seats and admission payments are checked every night.");
  for (const words of ["More seats taken than there are", "BSc Physics, intake 2027-28", "A confirmed seat with no payment covering it", "Admission money with no seat", "Amount: ₹50,000", "One person on two seats"]) {
    await expect(main(page)).toContainText(words);
  }
  await expect(main(page)).not.toContainText("Gateway:");
  for (const word of [/categor/i, /\bEWS\b/, /\bOBC\b/, /\bSC\b/, /\bST\b/, /General/, /श्रेणी/]) await expect(main(page)).not.toContainText(word);
  await clean(page);
  await lookWhenShooting(page, info, "staff-pay-checks-seats");
  await seedPayments({ nights: [{ day: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), status: "done", gateway_count: 0, gateway_paise: 0, our_count: 0, our_paise: 0, recovered: 0, gaps: 0 }] });
  await page.goto("/staff/payments/checks");
  await expect(main(page)).toContainText("These nights compare with the payment gateway. Seats are checked every night too");
  await lookWhenShooting(page, info, "staff-pay-checks-seats-nights");
});

test("the file of the days chosen names nobody", async ({ page }) => {
  test.setTimeout(180_000);
  await seedPayments({ taken: { number: ASHA.number, method: "card" } });
  await signInAccounts(page);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download the list" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^payments-\d{4}-\d{2}-01-to-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = await readFile(await download.path(), "utf8");
  expect(text).toContain("NA-A27-000011");
  expect(text).toContain("1000.00");
  expect(text).not.toMatch(/Asha|Rao|@|9876/);
});
