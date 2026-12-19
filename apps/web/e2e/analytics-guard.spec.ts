import { leaksIn, piiCorpus } from "@newage/core/pii-corpus";
import { expect, test } from "@playwright/test";
import { APP, FAKE, TOTP_CODE } from "./support/env";
import { recordRequests } from "./support/enquiry";
import { backendState, resetBackend, seedAuthenticator, signInAsStaff } from "./support/helpers";

// Roadmap R1-M2: the public enquiry page and a minor's pages send nothing to the analytics host with an identifier, and set no
// cookie. Analytics here is sent by the server, so the browser must never talk to the analytics host at all. The staff run is
// the control: it shows the analytics server receives events when it should, so an empty result below means something.
// There is no minor's profile page yet; /parent/start is the page a parent opens for a minor's enquiry. The never-list in
// packages/core/src/observability/analytics.test.ts holds the addresses of the profile pages that come later.
test.beforeEach(resetBackend);

const corpus = piiCorpus();
const ANALYTICS_HOST = `${FAKE}/__analytics`;
const PUBLIC = ["/", "/enquire", "/enquire/verify", "/enquire/taken", "/parent/start?r=0123456789abcdef&p=bsc-physics", "/programmes", "/privacy"];

test("the public enquiry page and the parent's page send nothing to the analytics host and set no cookie", async ({ page, context }) => {
  const seen = recordRequests(page);
  const setCookies: string[] = [];
  page.on("response", async (res) => {
    const h = (await res.allHeaders())["set-cookie"];
    if (h) setCookies.push(`${res.url()}: ${h}`);
  });
  for (const p of PUBLIC) await page.goto(`${p}${p.includes("?") ? "&" : "?"}lang=en`, { waitUntil: "networkidle" });
  expect(seen.length).toBeGreaterThan(PUBLIC.length);
  expect(seen.filter((r) => r.url.startsWith(ANALYTICS_HOST) || !r.url.startsWith(APP))).toEqual([]);
  expect(setCookies).toEqual([]);
  expect(await context.cookies()).toEqual([]);
  expect((await backendState()).analytics).toEqual([]);
});

test("a staff page view reaches the college's analytics server from the server, with a pseudonymous id and nothing else", async ({ page }) => {
  await seedAuthenticator();
  const seen = recordRequests(page);
  await signInAsStaff(page);
  await page.getByLabel("6 digit code").fill(TOTP_CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/staff$/);
  await page.goto("/staff/users");
  await page.goto("/staff/setup");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();

  await expect.poll(async () => new Set((await backendState()).analytics.map((e) => e.properties.route)).size, { timeout: 15_000 }).toBe(3);
  const events = (await backendState()).analytics;
  expect(new Set(events.map((e) => e.properties.route))).toEqual(new Set(["/staff", "/staff/users", "/staff/setup"]));
  for (const e of events) {
    expect(e.event).toBe("staff.page_viewed");
    expect(e.api_key).toBe("e2e-analytics-key");
    expect(e.distinct_id).toMatch(/^[0-9a-f]{32}$/);
    expect(Object.keys(e.properties).sort()).toEqual(["$lib", "$process_person_profile", "route"]);
  }
  expect(new Set(events.map((e) => e.distinct_id)).size).toBe(1);
  // The pseudonym is not the account id or the email, and no personal data is in what was sent.
  const sent = JSON.stringify(events);
  expect(sent).not.toContain("0000000000a1");
  expect(sent).not.toContain("admin@college.test");
  expect(leaksIn(sent, corpus)).toEqual([]);
  // The browser sent nothing to the analytics host: the server did.
  expect(seen.filter((r) => r.url.startsWith(ANALYTICS_HOST))).toEqual([]);
});

test("the staff sign-in and authenticator pages are not tracked", async ({ page }) => {
  await signInAsStaff(page);
  await expect(page).toHaveURL(/\/staff\/mfa$/);
  await page.goto("/staff/sign-in");
  await page.waitForLoadState("networkidle");
  expect((await backendState()).analytics).toEqual([]);
});
