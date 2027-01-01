import { expect, test, type Page } from "@playwright/test";
import { backendState, resetBackend, signInAndEnrol } from "./support/helpers";

test.beforeEach(resetBackend);

// The browser would ask a push service on the internet for a subscription. The page is given a made-up one instead (random keys made when
// the page loads, so no key-shaped value sits in the source); what is proved is what the app does with it.
// The notification permission is made up too: what a browser answers depends on the browser (the headless Chromium on CI answers "denied"
// whatever the context grants), so the test says what the browser answers. It starts at "default" and a click on Turn on grants it.
// The page and worker share the fake subscription through a cookie, outside worker cache cleanup.
function fakePush() {
  if (typeof window !== "undefined") {
    let permission: NotificationPermission = "default";
    Object.defineProperty(Notification, "permission", { configurable: true, get: () => permission });
    Notification.requestPermission = async () => {
      if (permission === "default") permission = "granted";
      return permission;
    };
  }
  const bytes = (n: number): ArrayBuffer => crypto.getRandomValues(new Uint8Array(n)).buffer as ArrayBuffer;
  const keys = { p256dh: bytes(65), auth: bytes(16) };
  const sub = {
    endpoint: "https://push.example.test/e2e-device",
    getKey: (name: "p256dh" | "auth") => keys[name],
    unsubscribe: async () => {
      await cookieStore.delete("e2e-subscribed");
      return true;
    },
  } as unknown as PushSubscription;
  PushManager.prototype.subscribe = async () => {
    await cookieStore.set("e2e-subscribed", "1");
    return sub;
  };
  PushManager.prototype.getSubscription = async () => (await cookieStore.get("e2e-subscribed")) ? sub : null;
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(fakePush);
});

test("a counsellor turns reminders on for this device and off again", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/my-day");
  await page.getByRole("button", { name: "Turn on reminders on this device" }).click();
  await expect(page.getByText("Reminders are on for this device.")).toBeVisible();

  // One root registration loads the push-only script for staff reminders.
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.getRegistration("/staff/"))?.scope);
  expect(scope).toBe(new URL("/", page.url()).href);
  const root = await (await page.request.get("/sw.js")).text();
  expect(root).toContain('importScripts("/staff-sw.js")');
  const script = await (await page.request.get("/staff-sw.js")).text();
  expect(script).toContain('addEventListener("push"');
  expect(script).not.toContain('addEventListener("fetch"');

  let state = await backendState();
  expect(state.myday.pushes).toHaveLength(1);
  expect(state.myday.pushes[0]).toMatchObject({ endpoint: "https://push.example.test/e2e-device", staff_id: "00000000-0000-4000-8000-0000000000a3", lang: "en" });
  expect(state.myday.pushes[0]?.p256dh).toHaveLength(87);

  await page.getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByRole("button", { name: "Turn on reminders on this device" })).toBeVisible();
  state = await backendState();
  expect(state.myday.pushes).toEqual([]);
});

test("sign-out removes this device's reminder subscription", async ({ page, context }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/my-day");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  const worker = context.serviceWorkers().find((w) => new URL(w.url()).pathname === "/sw.js");
  if (!worker) throw new Error("Missing root worker");
  await worker.evaluate(fakePush);
  const subscribed = () => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration("/");
    if (!registration) throw new Error("Missing root registration");
    return Boolean(await registration.pushManager.getSubscription());
  });
  await page.getByRole("button", { name: "Turn on reminders on this device" }).click();
  await expect(page.getByText("Reminders are on for this device.")).toBeVisible();
  expect(await subscribed()).toBe(true);
  await page.getByRole("button", { name: "Sign out on this device" }).click();
  await expect(page).toHaveURL(/\/staff\/sign-in\?error=signed_out$/);
  expect(await subscribed()).toBe(false);
});

// A shared phone: the session runs out, nobody signs out, and the reminder subscription is still in the browser.
const TURN_ON = "Turn on reminders on this device";
async function ravisRemindersOnAndSessionGone(page: Page): Promise<void> {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/my-day");
  await page.getByRole("button", { name: TURN_ON }).click();
  await expect(page.getByText("Reminders are on for this device.")).toBeVisible();
  await page.context().clearCookies({ name: "na_session" });
}
const subscribedInBrowser = (page: Page) => page.evaluate(async () => Boolean(await cookieStore.get("e2e-subscribed")));

test("the next person on a shared phone sees reminders off, and the earlier person's reminder is gone", async ({ page }) => {
  await ravisRemindersOnAndSessionGone(page);
  await signInAndEnrol(page, "tl@college.test");
  await page.goto("/staff/my-day");
  await expect(page.getByRole("button", { name: TURN_ON })).toBeVisible();
  await expect(page.getByText("Reminders are on for this device.")).toHaveCount(0);
  expect((await backendState()).myday.pushes).toEqual([]);
  expect(await subscribedInBrowser(page)).toBe(false);
});

test("a person with no My Day ends the earlier person's reminder from their home page", async ({ page }) => {
  await ravisRemindersOnAndSessionGone(page);
  await signInAndEnrol(page, "dpo@college.test");
  await expect.poll(async () => (await backendState()).myday.pushes).toEqual([]);
  await expect.poll(() => subscribedInBrowser(page)).toBe(false);
});

test("the same person signing in again keeps their reminders", async ({ page }) => {
  await ravisRemindersOnAndSessionGone(page);
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/my-day");
  await expect(page.getByText("Reminders are on for this device.")).toBeVisible();
  expect((await backendState()).myday.pushes).toHaveLength(1);
  expect(await subscribedInBrowser(page)).toBe(true);
});

test("reminders can be retried if the root worker is missing", async ({ page }) => {
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/my-day");
  await page.evaluate(() => { navigator.serviceWorker.getRegistration = async () => undefined; });
  const turnOn = page.getByRole("button", { name: "Turn on reminders on this device" });
  await turnOn.click();
  await expect(page.getByText("Reminders could not be turned on. Try again in a moment.")).toBeVisible();
  await expect(turnOn).toBeEnabled();
});

test("a browser that blocks notifications is told so and is offered no button", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Notification, "permission", { configurable: true, get: () => "denied" });
  });
  await signInAndEnrol(page, "ravi@college.test");
  await page.goto("/staff/my-day");
  await expect(page.getByText("Notifications are blocked in this browser.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Turn on reminders on this device" })).toHaveCount(0);
  expect((await backendState()).myday.pushes).toEqual([]);
});
