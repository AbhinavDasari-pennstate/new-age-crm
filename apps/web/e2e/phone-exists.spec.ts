import { expect, test } from "@playwright/test";
import { ADULT_DOB, confirmWithCode, passAgeGate, recordRequests, sendDetails } from "./support/enquiry";
import { advanceClock, backendState, resetBackend } from "./support/helpers";

test.beforeEach(resetBackend);

async function enquire(page: import("@playwright/test").Page, first: string, contact: string): Promise<void> {
  await page.goto("/enquire");
  await passAgeGate(page, ADULT_DOB);
  await sendDetails(page, { first, contact });
  await expect(page).toHaveURL(/\/enquire\/verify$/);
  await confirmWithCode(page);
}

test("a phone number that already has an enquiry shows the same generic screen as a fresh one, with no name and no account", async ({ browser }) => {
  const first = await browser.newContext();
  const a = await first.newPage();
  await enquire(a, "Asha", "98765 43210");
  await expect(a).toHaveURL(/\/account\?done=1$/);
  expect((await backendState()).enquiries).toHaveLength(1);
  await first.close();

  // The start step, which every visitor sees, answers a taken number and a fresh one with the same page and the same words.
  const answers: string[] = [];
  for (const contact of ["98765 43210", "91234 56789"]) {
    await advanceClock(60_000);
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    await p.goto("/enquire");
    await passAgeGate(p);
    const seen = recordRequests(p);
    await sendDetails(p, { first: "Someone", contact });
    await expect(p).toHaveURL(/\/enquire\/verify$/);
    answers.push((await p.getByRole("main").innerText()).replace(/\+91\s\d\d•••\s••\d+/, "NUMBER"));
    const html = await p.content();
    expect(html).not.toMatch(/Asha|NA-\d\d-\d{6}/);
    expect(seen.map((r) => r.url).join(" ")).not.toMatch(/Asha/);
    await ctx.close();
  }
  expect(answers[0]).toBe(answers[1]);

  // After the code, a number that is taken reaches a screen that names nobody and starts no session.
  await advanceClock(60_000);
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await enquire(p, "Second", "98765 43210");
  await expect(p).toHaveURL(/\/enquire\/taken$/);
  await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
  const body = await p.content();
  expect(body).not.toMatch(/Asha|NA-\d\d-\d{6}|Second/);
  const cookies = await ctx.cookies();
  expect(cookies.map((c) => c.name)).not.toContain("na_session");
  expect(cookies.map((c) => c.name)).not.toContain("na_enq");
  const state = await backendState();
  expect(state.enquiries).toHaveLength(1);
  expect(state.consents.filter((c) => c.kind === "given").length).toBe(1);
  // The person is told what to do, not who holds the number.
  await expect(p.getByRole("link", { name: "Sign in" })).toBeVisible();
  await ctx.close();
});
