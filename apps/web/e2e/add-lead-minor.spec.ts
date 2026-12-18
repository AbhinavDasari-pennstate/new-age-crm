import { expect, test } from "@playwright/test";
import { APP } from "./support/env";
import { backendState, expectAccessible, resetBackend, signInAndEnrol } from "./support/helpers";

test.beforeEach(resetBackend);

const yearsAgo = (n: number): string => new Date(Date.now() - n * 365.25 * 86_400_000).toISOString().slice(0, 10);

// R1-M8 acceptance: a minor's date of birth stores nothing and shows the parent-start link.
test("a date of birth under 18 stores nothing and shows the link for the parent", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  const before = await backendState();

  await page.goto("/staff/leads/new");
  await expect(page.getByText("We ask this first.")).toBeVisible();
  await expect(page.getByLabel("First name")).toHaveCount(0); // no form until the date is given
  await expectAccessible(page);
  await page.getByLabel("Date of birth").fill(yearsAgo(16));
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByRole("heading", { name: "Under 18: nothing was stored", level: 1 })).toBeVisible();
  await expect(page.getByTestId("parent-link")).toContainText("/start/parent?src=staff");
  await expect(page.getByLabel("First name")).toHaveCount(0);
  await expectAccessible(page);

  // Not a lead, not a timeline line, not an audit row.
  const after = await backendState();
  expect(after.leads).toHaveLength(before.leads.length);
  expect(after.timeline).toHaveLength(before.timeline.length);
  expect(after.audit).toHaveLength(before.audit.length);

  // A hand-made post that carries a minor's details is turned away the same way, and stores nothing either.
  const res = await page.request.post("/staff/leads/action", { form: { intent: "create", dob: yearsAgo(15), first_name: "Kid", phone: "9876543210", source: "walk-in" }, maxRedirects: 0, headers: { origin: APP } });
  expect(res.headers().location).toContain("/staff/leads/new?minor=1");
  const last = await backendState();
  expect(last.leads).toHaveLength(before.leads.length);
  expect(last.audit).toHaveLength(before.audit.length);
});

test("an adult lead is saved with the phone encrypted, and the counsellor can reveal it with one audit row", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto(`/staff/leads/new?dob=${yearsAgo(20)}`);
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

  await page.getByRole("button", { name: "Reveal phone" }).click();
  await expect(page.getByTestId("revealed")).toHaveText("+919876543210");
  expect((await backendState()).audit.filter((a) => a.action === "privileged_read")).toEqual([expect.objectContaining({ table: "lead_contact", detail: { kind: "contact_read", field: "phone" } })]);
});
