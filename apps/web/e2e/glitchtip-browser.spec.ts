import { leaksIn, piiCorpus } from "@newage/core/pii-corpus";
import { expect, test } from "@playwright/test";
import { APP } from "./support/env";
import { recordRequests } from "./support/enquiry";
import { backendState, resetBackend } from "./support/helpers";

// Roadmap R1-M2: an error thrown in the browser arrives at the college's error tracker with no request body and no local
// variables. The tracker here is the fake backend (a stand-in for GlitchTip, which is not deployed); what is checked is
// the bytes the real browser SDK sent from a real page.
test.beforeEach(resetBackend);

const corpus = piiCorpus();
const MESSAGE = `Could not save ${corpus.names[0]} ${corpus.phones[0]} ${corpus.emails[0]} born ${corpus.dobs[1]}: ${corpus.whatsapp[0]}`;

test("a page that does not fail sends nothing to the error tracker", async ({ page }) => {
  const seen = recordRequests(page);
  await page.goto("/enquire?lang=en", { waitUntil: "networkidle" });
  await page.goto("/programmes?lang=en", { waitUntil: "networkidle" });
  expect(seen.filter((r) => r.url.includes("__glitchtip"))).toEqual([]);
  // Not even the address is asked for until something fails, and the page carries no tag that holds it.
  expect(seen.filter((r) => r.url.includes("/api/v1/error-tracking"))).toEqual([]);
  expect(await page.locator('meta[name="newage-error-tracking"]').count()).toBe(0);
  expect((await backendState()).glitchtip).toEqual([]);
});

test("an error in the browser is sent with no message, no request body, no local variables and no person", async ({ page }) => {
  const seen = recordRequests(page);
  await page.goto("/enquire?lang=en&src=google", { waitUntil: "networkidle" });
  // A person has typed their birth date into the page, and the error message carries their details.
  await page.getByLabel("Day").fill("14");
  await page.getByLabel("Month").fill("3");
  await page.getByLabel("Year").fill("2006");
  await page.evaluate((message) => {
    const person = { name: "Priya Sharma", phone: "9876543210" };
    setTimeout(() => {
      const local = person.phone;
      throw new Error(`${message} ${local}`);
    }, 0);
  }, MESSAGE);

  await expect.poll(async () => (await backendState()).glitchtip.length, { timeout: 20_000 }).toBeGreaterThanOrEqual(1);
  const envelopes = (await backendState()).glitchtip;
  const raw = envelopes.map((e) => e.raw).join("\n");
  expect(leaksIn(raw, corpus)).toEqual([]);
  expect(raw).not.toContain("src=google");
  const events = envelopes.flatMap((e) => e.items.filter((i) => i.type === "event").map((i) => i.payload as Record<string, any>)); // eslint-disable-line @typescript-eslint/no-explicit-any
  expect(events).toHaveLength(1);
  const e = events[0]!;
  expect(e.exception.values[0].value).toBe("[message withheld]");
  expect(e.exception.values[0].stacktrace.frames.length).toBeGreaterThan(0);
  expect(e.environment).toBe("test");
  expect(e.release).toBe("sha-e2e0e2e");
  expect(e.request).toEqual({ method: "GET", url: `${APP}/enquire` });
  for (const banned of ["vars", "data", "cookies", "headers", "query_string", "user", "extra", "breadcrumbs", "context_line", "pre_context", "post_context"]) expect(JSON.stringify(e), banned).not.toContain(`"${banned}"`);
  expect(envelopes.flatMap((x) => x.items.map((i) => i.type))).toEqual(["event"]);
  // The address came from the server after the first error, once.
  expect(seen.filter((r) => r.url === `${APP}/api/v1/error-tracking`)).toHaveLength(1);
});
