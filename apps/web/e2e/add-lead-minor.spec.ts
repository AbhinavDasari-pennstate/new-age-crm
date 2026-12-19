import { expect, test, type Page } from "@playwright/test";
import { APP } from "./support/env";
import { backendState, expectAccessible, resetBackend, signInAndEnrol } from "./support/helpers";

test.beforeEach(resetBackend);

const yearsAgo = (n: number): string => new Date(Date.now() - n * 365.25 * 86_400_000).toISOString().slice(0, 10);

// The date of birth goes into the same Day, Month and Year boxes as the public enquiry. It is read in the browser: nothing is posted.
async function enterDob(page: Page, iso: string, words = { day: "Day", month: "Month", year: "Year", next: "Continue" }): Promise<void> {
  const [y, m, d] = iso.split("-") as [string, string, string];
  await page.getByLabel(words.day, { exact: true }).fill(String(Number(d)));
  await page.getByLabel(words.month, { exact: true }).fill(String(Number(m)));
  await page.getByLabel(words.year, { exact: true }).fill(y);
  await page.getByRole("button", { name: words.next }).click();
}

// R1-M8 acceptance: a minor's date of birth stores nothing and gives the link the parent opens (R1-M6's /parent/start).
test("a date of birth under 18 stores nothing and gives the link for the parent, to send by WhatsApp, SMS or copy", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signInAndEnrol(page, "ravi@college.test");
  const before = await backendState();

  await page.goto("/staff/leads/new");
  await expect(page.getByText("We ask this first.")).toBeVisible();
  await expect(page.getByLabel("First name")).toHaveCount(0); // no form until the date is given
  await expectAccessible(page);
  const posts: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET") posts.push(r.url()); });
  await enterDob(page, yearsAgo(16));

  await expect(page.getByRole("heading", { name: "Under 18: nothing was stored", level: 2 })).toBeVisible();
  const link = page.getByLabel("Link for the parent");
  await expect(link).toHaveValue(/\/parent\/start\?r=[0-9a-f]{16}$/);
  await expect(page.getByLabel("First name")).toHaveCount(0);
  expect(page.url()).not.toContain("dob");
  expect(posts, "the date of birth is never sent anywhere").toEqual([]);
  await expectAccessible(page);

  const href = await link.inputValue();
  await expect(page.getByRole("link", { name: "WhatsApp" })).toHaveAttribute("href", `https://wa.me/?text=${encodeURIComponent(`Please open this link to start an admission enquiry for your child: ${href}`)}`);
  await expect(page.getByRole("link", { name: "SMS" })).toHaveAttribute("href", /^sms:\?body=/);
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByText("Link copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(href);

  // The link opens: it is R1-M6's page, not a dead address.
  const res = await page.goto(href);
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Parent-led enquiries are not open yet" })).toBeVisible();

  // Not a lead, not a timeline line, not an audit row.
  const after = await backendState();
  expect(after.leads).toHaveLength(before.leads.length);
  expect(after.timeline).toHaveLength(before.timeline.length);
  expect(after.audit).toHaveLength(before.audit.length);

  // A hand-made post that carries a minor's details is turned away the same way, and stores nothing either.
  const forged = await page.request.post("/staff/leads/action", { form: { intent: "create", dob: yearsAgo(15), first_name: "Kid", phone: "9876543210", source: "walk-in" }, maxRedirects: 0, headers: { origin: APP } });
  expect(forged.headers().location).toContain("/staff/leads/new?error=minor");
  expect(forged.headers()["set-cookie"] ?? "").not.toContain("na_lead_draft");
  const last = await backendState();
  expect(last.leads).toHaveLength(before.leads.length);
  expect(last.audit).toHaveLength(before.audit.length);
});

test("in Hindi the date boxes, the message to the parent and the buttons are Hindi", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/leads/new?lang=hi");
  await expect(page.getByLabel("दिन", { exact: true })).toBeVisible();
  await enterDob(page, yearsAgo(16), { day: "दिन", month: "महीना", year: "साल", next: "आगे बढ़ें" });
  await expect(page.getByRole("link", { name: "WhatsApp" })).toHaveAttribute("href", /text=.*%E0%A4%95%E0%A5%83%E0%A4%AA%E0%A4%AF%E0%A4%BE/);
  await expect(page.getByLabel("अभिभावक के लिए लिंक")).toHaveValue(/lang=hi/);
});

test("an adult lead is saved with the phone encrypted, and the counsellor can reveal it with one audit row", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/leads/new");
  await enterDob(page, yearsAgo(20));
  await expect(page.getByLabel("First name")).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel("First name").fill("Farah");
  await page.getByLabel("Last name").fill("Khan");
  await page.getByLabel("Phone number").fill("98765 43210");
  await page.getByLabel("Email").fill("Farah.Khan@Example.com");
  await page.getByRole("button", { name: "Save lead" }).click();

  await expect(page).toHaveURL(/\/staff\/leads\/[0-9a-f-]{36}\?done=created$/);
  await expect(page.getByRole("status")).toContainText("The lead was added.");
  await expect(page.getByText("98xxxxxx10")).toBeVisible();
  const state = await backendState();
  expect(JSON.stringify(state.leads)).not.toContain("9876543210");
  expect(JSON.stringify(state.leads)).not.toContain("farah.khan@example.com");

  // No reason field until a reveal is pressed, and none at all for a counsellor on their own lead.
  await expect(page.getByLabel("Reason for revealing")).toHaveCount(0);
  await page.getByRole("button", { name: "Reveal and call" }).click();
  await expect(page.getByTestId("revealed")).toContainText("+919876543210");
  await expect(page.getByTestId("revealed")).toHaveAttribute("href", "tel:+919876543210");
  await expect(page.getByRole("link", { name: "WhatsApp" })).toHaveAttribute("href", "https://wa.me/919876543210");
  expect((await backendState()).audit.filter((a) => a.action === "privileged_read")).toEqual([expect.objectContaining({ table: "lead_contact", detail: { kind: "contact_read", field: "phone" } })]);
});

test("a save that is refused comes back to the form with everything typed kept, and none of it in the address", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/leads/new");
  await enterDob(page, yearsAgo(22));
  await page.getByLabel("First name").fill("Farah");
  await page.getByLabel("Last name").fill("Khan");
  await page.getByLabel("State").fill("Kerala");
  await page.getByLabel("City").fill("Kochi");
  await page.getByLabel("Programme of interest").selectOption({ label: "MA English" });
  await page.getByLabel("How did they reach us?").selectOption("referral");
  await page.getByLabel("Assign by the rules now").uncheck();
  await page.getByRole("button", { name: "Save lead" }).click(); // no phone and no email

  await expect(page).toHaveURL(/\/staff\/leads\/new\?error=contact_required$/);
  await expect(page.getByRole("status")).toContainText("phone number or an email");
  await expect(page.getByLabel("First name")).toHaveValue("Farah"); // the form is open again, and nothing typed is lost
  await expect(page.getByLabel("Last name")).toHaveValue("Khan");
  await expect(page.getByLabel("State")).toHaveValue("Kerala");
  await expect(page.getByLabel("City")).toHaveValue("Kochi");
  await expect(page.getByLabel("Programme of interest")).toHaveValue(/33333333-3333-4333-8333-000000000002$/);
  await expect(page.getByLabel("How did they reach us?")).toHaveValue("referral");
  await expect(page.getByLabel("Assign by the rules now")).not.toBeChecked();
  expect(page.url()).not.toMatch(/Farah|Khan|2004|dob/);
  await expectAccessible(page);
  expect((await backendState()).leads.some((l) => l.first_name === "Farah")).toBe(false);

  // The same page again after a fix saves the lead.
  await page.getByLabel("Phone number").fill("98765 43210");
  await page.getByRole("button", { name: "Save lead" }).click();
  await expect(page).toHaveURL(/\/staff\/leads\/[0-9a-f-]{36}\?done=created$/);
  await expect(page.getByRole("status")).toContainText("The lead was added.");
});

test("a refusal for a minor leaves no draft: the form that follows is empty", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/leads/new");
  await enterDob(page, yearsAgo(22));
  await page.getByLabel("First name").fill("Farah");
  await page.getByRole("button", { name: "Save lead" }).click(); // refused: a draft is kept
  await expect(page.getByLabel("First name")).toHaveValue("Farah");
  // A stale page then posts a minor's date: nothing is kept for the minor, and the older draft is not shown on the minor's page.
  const forged = await page.request.post("/staff/leads/action", { form: { intent: "create", dob: yearsAgo(15), first_name: "Kid", phone: "9876543210", source: "walk-in" }, maxRedirects: 0, headers: { origin: APP } });
  await page.goto(String(forged.headers().location));
  await expect(page.getByRole("status")).toContainText("under 18");
  await expect(page.getByLabel("First name")).toHaveCount(0);
});
