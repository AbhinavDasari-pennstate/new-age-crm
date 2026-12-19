import { expect, test } from "@playwright/test";
import { APP } from "./support/env";
import { backendState, expectAccessible, resetBackend, signInAndEnrol } from "./support/helpers";

test.beforeEach(resetBackend);

// R1-M8 acceptance: log a call, schedule a follow-up, change stage with a sub-reason. Each shows on the register (the timeline)
// and leaves an audit row. The audit rows come from the fake backend, which mirrors what supabase/tests/database/lead_actions.test.sql
// proves against the real tables.
test("a counsellor logs a call, schedules a follow-up and changes the stage with a reason", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");

  await page.goto("/staff/leads");
  await expect(page.getByRole("link", { name: /Asha Rao/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Vikram Shah/ })).toBeVisible();
  // A counsellor sees the leads they own and nobody else's.
  await expect(page.getByText("Imran Khan")).toHaveCount(0);
  await expect(page.getByText("Neha Iyer")).toHaveCount(0);
  await expectAccessible(page);

  await page.getByRole("link", { name: /Asha Rao/ }).click();
  await expect(page).toHaveURL(/\/staff\/leads\/[0-9a-f-]{36}$/);
  await expect(page.getByText("NA-26-000001").first()).toBeVisible();
  await expectAccessible(page);

  // The record leads with the register and one row of actions under the name. No form is open until its button is pressed, and one opens at a time.
  await expect(page.getByLabel("What happened")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Register" })).toBeVisible();
  await expect(page.getByLabel("Reason for revealing")).toHaveCount(0);

  // 1. Log a call. The note is sealed before it leaves the server and opened again for the register.
  await page.getByRole("button", { name: "Log a call" }).click();
  await expect(page.getByRole("button", { name: "Log a call" })).toHaveAttribute("aria-expanded", "true");
  await page.getByLabel("What happened").selectOption("call");
  await page.getByLabel("Outcome").selectOption("connected");
  await page.getByLabel("Minutes").fill("4");
  await page.getByLabel("What was said").fill("Wants the evening batch");
  await page.getByRole("button", { name: "Add to register" }).click();
  await expect(page.getByRole("status")).toContainText("Added to the register.");
  await expect(page.getByText("Call, Spoke to them, 4 minutes")).toBeVisible();
  await expect(page.getByText("Wants the evening batch")).toBeVisible();
  const afterCall = await backendState();
  const callLine = afterCall.timeline.find((l) => l.kind === "call");
  expect(callLine?.body_enc, "the note is stored as ciphertext").toMatch(/^\\x[0-9a-f]+$/);
  expect(JSON.stringify(afterCall.timeline)).not.toContain("evening batch");
  expect(afterCall.audit).toContainEqual({ action: "insert", table: "interactions", row_id: callLine?.id, detail: { kind: "call" } });

  // 2. Schedule a follow-up (the time is filled in with tomorrow, same time). Opening it closes the call form.
  await page.getByRole("button", { name: "Schedule follow-up" }).click();
  await expect(page.getByLabel("What happened")).toHaveCount(0);
  await page.getByLabel("What to do").fill("Send the fee sheet");
  await page.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("The follow-up is scheduled.");
  await expect(page.getByText("Follow-up scheduled")).toBeVisible();
  await expect(page.getByRole("region", { name: "Follow-up" }).getByText("Send the fee sheet")).toBeVisible();
  const afterFollow = await backendState();
  expect(afterFollow.tasks).toHaveLength(1);
  expect(afterFollow.audit.some((a) => a.table === "tasks" && a.action === "insert")).toBe(true);

  // 3. Change the stage. A stage with reasons will not move without one.
  // The strip is the way forward: the closed stage is not a step on it (it is still a choice in the stage form).
  await expect(page.getByRole("list", { name: "Stages" }).getByRole("listitem")).toHaveText(["New", "Contacted", "Qualified"]);
  await expect(page.getByText("Stage 1 of 3")).toBeAttached(); // the long form on a desk, "Stage 1/3" on a phone
  await expect(page.getByText("Stage 1/3")).toBeAttached();
  await expect(page.getByRole("listitem").filter({ hasText: "New" }).first()).toHaveAttribute("aria-current", "step");
  await page.getByRole("button", { name: "Change stage" }).click();
  await page.getByLabel("Move to stage").selectOption({ label: "Lost" });
  await page.getByRole("button", { name: "Save stage" }).click();
  await expect(page.getByRole("status")).toContainText("Choose a reason for this stage.");
  await page.getByRole("button", { name: "Change stage" }).click();
  await page.getByLabel("Move to stage").selectOption({ label: "Lost" });
  await page.locator('select[name="sub_reason"]').selectOption({ label: "Fees too high" });
  await page.getByRole("button", { name: "Save stage" }).click();
  await expect(page.getByRole("status")).toContainText("The stage was changed.");
  await expect(page.getByText("Moved to Lost, Fees too high (from New)")).toBeVisible();
  const afterStage = await backendState();
  expect(afterStage.audit).toContainEqual(expect.objectContaining({ action: "update", table: "leads", detail: { stage: "lost", sub_reason: "fees" } }));
  expect(afterStage.timeline.map((l) => l.kind)).toEqual(expect.arrayContaining(["call", "follow_up", "stage_change"]));
  await expectAccessible(page);

  // The lead has left the pipeline, so its open follow-up went with it: cancelled, not done (it is not counted as on time), and gone
  // from the record, the Follow-ups page and the overdue figure.
  await expect(page.getByText("No follow-up is scheduled.")).toBeVisible();
  expect((await backendState()).tasks.map((t) => t.status)).toEqual(["cancelled"]);
  await page.goto("/staff/follow-ups?view=upcoming");
  await expect(page.getByText("Nothing here.")).toBeVisible();
});

// Mark done is the way to finish a follow-up while the lead is still being worked.
test("a follow-up is marked done from the Follow-ups page and leaves the list and the register", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/leads");
  await page.getByRole("link", { name: /Asha Rao/ }).click();
  await page.getByRole("button", { name: "Schedule follow-up" }).click();
  await page.getByLabel("What to do").fill("Send the fee sheet");
  await page.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("The follow-up is scheduled.");
  await page.goto("/staff/follow-ups?view=upcoming");
  await expect(page.getByText("Asha Rao")).toBeVisible();
  await expect(page.getByText("Send the fee sheet")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Mark done" }).click();
  await expect(page.getByRole("status")).toContainText("The follow-up is done.");
  await expect(page.getByText("Nothing here.")).toBeVisible();
  expect((await backendState()).tasks.map((t) => t.status)).toEqual(["done"]);
  expect((await backendState()).audit.some((a) => a.table === "tasks" && a.action === "update")).toBe(true);
});

// A lead moved to a closed stage keeps no open follow-up; one moved to an open stage keeps it.
test("a move to a closed stage cancels the open follow-up and a move to an open stage keeps it", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  const lead = (await backendState()).leads.find((l) => l.first_name === "Asha");
  const due = new Date(Date.now() + 330 * 60_000 + 3 * 3_600_000).toISOString().slice(0, 16);
  const made = await page.request.post("/staff/leads/action", { form: { intent: "schedule", lead: String(lead?.id), when: due, note: "Check the documents" }, maxRedirects: 0, headers: { origin: APP } });
  expect(made.status()).toBe(303);
  expect(made.headers().location ?? "").toContain("done=scheduled");
  await page.goto(`/staff/leads/${lead?.id}`);
  await expect(page.getByRole("region", { name: "Follow-up" }).getByText("Check the documents")).toBeVisible();

  await page.getByRole("button", { name: "Change stage" }).click();
  await page.getByLabel("Move to stage").selectOption({ label: "Contacted" });
  await page.locator('select[name="sub_reason"]').selectOption({ label: "Interested" });
  await page.getByRole("button", { name: "Save stage" }).click();
  await expect(page.getByRole("status")).toContainText("The stage was changed.");
  await expect(page.getByRole("region", { name: "Follow-up" }).getByText("Check the documents")).toBeVisible();
  expect((await backendState()).tasks.map((t) => t.status)).toEqual(["open"]);

  await page.getByRole("button", { name: "Change stage" }).click();
  await page.getByLabel("Move to stage").selectOption({ label: "Lost" });
  await page.locator('select[name="sub_reason"]').selectOption({ label: "Fees too high" });
  await page.getByRole("button", { name: "Save stage" }).click();
  await expect(page.getByRole("status")).toContainText("The stage was changed.");
  await expect(page.getByText("No follow-up is scheduled.")).toBeVisible();
  expect((await backendState()).tasks.map((t) => t.status)).toEqual(["cancelled"]);
});

test("a counsellor cannot open another counsellor's lead", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  const { leads } = await backendState();
  const theirs = leads.find((l) => l.first_name === "Imran");
  await page.goto(`/staff/leads/${String(theirs?.id)}`);
  await expect(page.getByText("This lead was not found, or it is not yours to see.")).toBeVisible();
  await expect(page.getByText("Imran")).toHaveCount(0);
});

// Review item 2: the details form used to send an empty programme list whenever its checkboxes were not shown, dropping every interest.
test("saving the details keeps the programmes unless a box is changed", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/leads");
  await page.getByRole("link", { name: /Asha Rao/ }).click();
  const programmes = async () => String((await backendState()).leads.find((l) => l.first_name === "Asha")?.programme_ids);

  await page.locator("summary").filter({ hasText: "Details" }).click();
  await expect(page.getByLabel("BSc Physics")).toBeChecked();
  await page.getByLabel("City").fill("Thrissur");
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByRole("status")).toContainText("The details were saved.");
  await expect.poll(async () => (await backendState()).leads.find((l) => l.first_name === "Asha")?.city).toBe("Thrissur");
  expect(await programmes()).toBe("33333333-3333-4333-8333-000000000001");

  await page.locator("summary").filter({ hasText: "Details" }).click();
  await page.getByLabel("MA English").check();
  await page.getByRole("button", { name: "Save details" }).click();
  await expect.poll(programmes).toBe("33333333-3333-4333-8333-000000000001,33333333-3333-4333-8333-000000000002");

  await page.locator("summary").filter({ hasText: "Details" }).click();
  await page.getByLabel("BSc Physics").uncheck();
  await page.getByLabel("MA English").uncheck();
  await page.getByRole("button", { name: "Save details" }).click();
  await expect.poll(programmes).toBe(""); // taking every box off is a real change, and is kept
});
