import { sealSession, sessionPolicy, type SessionData } from "@newage/core/auth";
import { expect, test, type BrowserContext } from "@playwright/test";
import { APP, SESSION_SECRET } from "./support/env";
import { backendState, resetBackend } from "./support/helpers";

// The clock is the session cookie's own timestamps: a cookie that says the last activity was 31 minutes ago is
// one the idle rule must refuse, whatever the server's clock says. The rules themselves are unit tested with an
// injected clock (packages/core/src/auth/session.test.ts); this proves the guard in front of every signed-in page uses them.
const now = () => Math.floor(Date.now() / 1000);
// A staff token carries the provider it signed in with, as Supabase Auth puts it in app_metadata: staff pages refuse a session that did not come from college SSO.
const token = (aal = "aal2", provider?: string) => `e2e.${Buffer.from(JSON.stringify({ sub: "00000000-0000-4000-8000-0000000000a1", aal, exp: now() + 3600, ...(provider ? { app_metadata: { provider } } : {}) })).toString("base64url")}.sig`;

async function setSession(context: BrowserContext, kind: "staff" | "applicant", ago: { issued: number; active: number }, lang?: "hi"): Promise<void> {
  const data: SessionData = { kind, sub: "00000000-0000-4000-8000-0000000000a1", accessToken: token("aal2", kind === "staff" ? "google" : undefined), refreshToken: "rt-1", accessExp: now() + 3600, issuedAt: now() - ago.issued, lastActive: now() - ago.active, ...(lang ? { lang } : {}) };
  await context.addCookies([{ name: "na_session", value: sealSession(data, SESSION_SECRET), url: APP, httpOnly: true, sameSite: "Lax" }]);
}
const sessionCookie = async (context: BrowserContext) => (await context.cookies()).find((c) => c.name === "na_session");

test.beforeEach(resetBackend);

test("a staff session idle for 30 minutes is signed out", async ({ page, context }) => {
  await setSession(context, "staff", { issued: 3600, active: sessionPolicy.staff.idleSeconds + 60 });
  await page.goto("/staff");
  await expect(page).toHaveURL(/\/staff\/sign-in\?expired=idle$/);
  await expect(page.getByRole("status")).toContainText("no activity");
  expect(await sessionCookie(context)).toBeUndefined();
  expect((await backendState()).logouts).toHaveLength(1);
});

test("a staff session past its absolute limit is signed out even though the person was active a moment ago", async ({ page, context }) => {
  await setSession(context, "staff", { issued: sessionPolicy.staff.absoluteSeconds + 60, active: 5 });
  await page.goto("/staff/users");
  await expect(page).toHaveURL(/\/staff\/sign-in\?expired=absolute$/);
  await expect(page.getByRole("status")).toContainText("sign-in time is over");
  expect(await sessionCookie(context)).toBeUndefined();
});

test("an applicant session idle for 30 minutes and one past 7 days are both signed out", async ({ page, context }) => {
  await setSession(context, "applicant", { issued: 3600, active: sessionPolicy.applicant.idleSeconds + 60 });
  await page.goto("/account");
  await expect(page).toHaveURL(/\/sign-in\?expired=idle$/);
  await expect(page.getByRole("status")).toContainText("no activity");

  await setSession(context, "applicant", { issued: sessionPolicy.applicant.absoluteSeconds + 60, active: 5 });
  await page.goto("/account");
  await expect(page).toHaveURL(/\/sign-in\?expired=absolute$/);
  expect(await sessionCookie(context)).toBeUndefined();
});

test("an expired applicant session answers in the language the person chose", async ({ page, context }) => {
  await setSession(context, "applicant", { issued: 3600, active: sessionPolicy.applicant.idleSeconds + 60 }, "hi");
  await page.goto("/account");
  await expect(page).toHaveURL(/\/sign-in\?expired=idle&lang=hi$/);
  await expect(page.getByRole("status")).toContainText("कोई गतिविधि न होने");
});

test("a session just inside the idle limit stays signed in, and the visit moves the idle clock only", async ({ page, context }) => {
  const issued = 7200;
  await setSession(context, "staff", { issued, active: sessionPolicy.staff.idleSeconds - 60 });
  await page.goto("/staff");
  await expect(page).toHaveURL(/\/staff$/);
  const sealed = (await sessionCookie(context))?.value ?? "";
  const data = JSON.parse(Buffer.from(sealed.split(".")[0] ?? "", "base64url").toString()) as SessionData;
  expect(now() - data.lastActive).toBeLessThan(30);
  expect(Math.abs(now() - issued - data.issuedAt)).toBeLessThan(30);
});

test("a forged or changed cookie is not a session", async ({ page, context }) => {
  await context.addCookies([{ name: "na_session", value: "eyJraW5kIjoic3RhZmYifQ.AAAA", url: APP }]);
  await page.goto("/staff");
  await expect(page).toHaveURL(/\/staff\/sign-in$/);
  expect(await sessionCookie(context)).toBeUndefined();
});
