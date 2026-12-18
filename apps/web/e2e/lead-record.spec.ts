import { expect, test } from "@playwright/test";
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

  // 1. Log a call. The note is sealed before it leaves the server and opened again for the register.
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

  // 2. Schedule a follow-up (the time is filled in with tomorrow, same time).
  await page.getByLabel("What to do").fill("Send the fee sheet");
  await page.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("The follow-up is scheduled.");
  await expect(page.getByText("Follow-up scheduled")).toBeVisible();
  await expect(page.getByText("Send the fee sheet").first()).toBeVisible();
  const afterFollow = await backendState();
  expect(afterFollow.tasks).toHaveLength(1);
  expect(afterFollow.audit.some((a) => a.table === "tasks" && a.action === "insert")).toBe(true);

  // 3. Change the stage. A stage with reasons will not move without one.
  await page.locator("summary").filter({ hasText: "Change stage" }).click();
  await page.getByLabel("Move to stage").selectOption({ label: "Lost" });
  await page.getByRole("button", { name: "Change stage" }).click();
  await expect(page.getByRole("status")).toContainText("Choose a reason for this stage.");
  await page.locator("summary").filter({ hasText: "Change stage" }).click();
  await page.getByLabel("Move to stage").selectOption({ label: "Lost" });
  await page.locator('select[name="sub_reason"]').selectOption({ label: "Fees too high" });
  await page.getByRole("button", { name: "Change stage" }).click();
  await expect(page.getByRole("status")).toContainText("The stage was changed.");
  await expect(page.getByText("Moved to Lost, Fees too high (from New)")).toBeVisible();
  const afterStage = await backendState();
  expect(afterStage.audit).toContainEqual(expect.objectContaining({ action: "update", table: "leads", detail: { stage: "lost", sub_reason: "fees" } }));
  expect(afterStage.timeline.map((l) => l.kind)).toEqual(expect.arrayContaining(["call", "follow_up", "stage_change"]));
  await expectAccessible(page);

  // The follow-up shows on the Follow-ups page, and marking it done leaves the list and the register.
  await page.goto("/staff/follow-ups?view=upcoming");
  await expect(page.getByText("Asha Rao")).toBeVisible();
  await expect(page.getByText("Send the fee sheet")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Mark done" }).click();
  await expect(page.getByRole("status")).toContainText("The follow-up is done.");
  await expect(page.getByText("Nothing here.")).toBeVisible();
  expect((await backendState()).audit.some((a) => a.table === "tasks" && a.action === "update")).toBe(true);
});

test("a counsellor cannot open another counsellor's lead", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  const { leads } = await backendState();
  const theirs = leads.find((l) => l.first_name === "Imran");
  await page.goto(`/staff/leads/${String(theirs?.id)}`);
  await expect(page.getByText("This lead was not found, or it is not yours to see.")).toBeVisible();
  await expect(page.getByText("Imran")).toHaveCount(0);
});
