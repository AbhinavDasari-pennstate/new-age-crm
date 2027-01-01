import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { FAKE, TOTP_CODE } from "./env";

export const resetBackend = async (): Promise<void> => {
  await fetch(`${FAKE}/__test/reset`);
};
// Moves the sign-in gate's clock on, so a spec does not wait out the 30 second resend cooldown.
export const advanceClock = async (ms: number): Promise<void> => {
  await fetch(`${FAKE}/__test/advance?ms=${ms}`);
};
// The college publishes a new version of the privacy notice while a person is part way through the enquiry.
export const publishNewNotice = async (): Promise<void> => {
  await fetch(`${FAKE}/__test/new-notice`);
};
export type ParentChild = {
  leadId: string; ownerId: string; ref: string; firstName: string; lastName: string; dob: string; relation: string; programmeIds: string[]; purposes: string[];
  case: { status: string; claimant: string | null; recorded: { method: string; documentType: string; by: string } | null } | null; handedTo: string | null; formerParent: string | null; superseded: boolean;
};
export type BackendState = {
  parent: { path: { signoff: string | null; digilocker: string | null }; parents: { id: string; verified: boolean; method: string | null }[]; links: { ref: string; hint: string | null }[]; children: ParentChild[]; told: { to: string; leadId: string; kind: string }[]; audit: { action: string; actor: string; leadId: string | null }[] };
  analytics: { api_key: string; event: string; distinct_id: string; properties: Record<string, unknown> }[];
  glitchtip: { path: string; raw: string; header: Record<string, unknown>; items: { type: string; payload: unknown }[] }[];
  outbox: { to: string; code: string }[]; sms: { to: string; senderId: string; templateId: string; text: string }[]; logouts: string[]; invites: unknown[]; factors: unknown[];
  enquiries: { userId: string; leadId: string; ref: string; firstName: string; dob: string; source: string; noticeId: string; bidx: string; programmeIds: string[] }[];
  consents: { leadId: string; purpose: string; kind: "given" | "withdrawn"; noticeId: string; channel: string }[];
  forms: import("./fake-applications").FormsState;
  apply: import("./fake-applications").ApplyState;
  enquiryCalls: Record<string, unknown>[]; saves: { name: string; p: Record<string, unknown> }[]; programmes: { id: string; slug: string | null; name: string; listed: boolean }[];
  audit: { action: string; table: string; row_id: string | null; detail: Record<string, unknown> }[]; leads: Record<string, unknown>[]; timeline: Record<string, unknown>[]; tasks: Record<string, unknown>[];
  privacy: { requests: Record<string, unknown>[]; retention: { rule_key: string; period_days: number | null }[]; holds: string[] };
  inbound: { provider: string; event_id: string; kind: string; phone_bidx: string | null; payload_enc: string }[];
  sends: { id: string; lead_id: string; channel: string; status: string; cancel_code: string | null; vars_enc: string | null }[];
  templates: { id: string; code: string; name: string; channel: string; variable_count: number; active: boolean }[];
  inbox: { id: string; unread_count: number; selected_lead_id: string | null; assigned_to: string | null; messages: { id: string; direction: string; lead_id: string | null; picked: boolean }[]; pending: { id: string; status: string; lead_id: string | null; template_name: string | null; text_enc: string | null; vars_enc: string | null }[] }[];
  myday: { nba: { version: number; rules: { code: string; enabled: boolean }[]; params: Record<string, number>; note: string | null }[]; dismissals: { lead_id: string; staff_id: string; rule: string; version: number; reason: string }[]; pushes: { endpoint: string; staff_id: string; p256dh: string; auth: string; lang: string }[]; imports: { id: string; source: string; status: string; rows: number; to_create: number; created: number; dropped_dob: number; error_rows: { row: number; reason: string }[] }[] };
};
export const backendState = async (): Promise<BackendState> =>
  (await fetch(`${FAKE}/__test/state`)).json() as never;
// The college records its lawyer sign-off, as Setup does. With none recorded the parent path is closed.
export const openParentPath = async (signoff = "e2e-signoff-ref", digilocker = ""): Promise<void> => {
  await fetch(`${FAKE}/__test/parent-path?signoff=${encodeURIComponent(signoff)}&digilocker=${encodeURIComponent(digilocker)}`);
};
// The handover at 18 retires what a parent agreed to for the first enquiry: its consents stay in the ledger but are no longer in force.
export const retireConsents = async (): Promise<void> => {
  await fetch(`${FAKE}/__test/retire-consents`);
};
// What the daily turning-18 job does for one child.
export const turnEighteen = async (leadId: string): Promise<void> => {
  await fetch(`${FAKE}/__test/turn-18?lead=${leadId}`);
};
// The first adult enquiry's verified date of birth shows under 18 and no parent owns it: the profile is frozen.
export const freezeEnquiry = async (): Promise<void> => {
  await fetch(`${FAKE}/__test/freeze`);
};
// The person the DigiLocker stand-in will vouch for.
export const digilockerPerson = async (name: string, dob: string): Promise<void> => {
  await fetch(`${FAKE}/__test/digilocker?name=${encodeURIComponent(name)}&dob=${dob}`);
};
export const seedMyDay = async (): Promise<void> => {
  await fetch(`${FAKE}/__test/myday-seed`);
};
// Targets on the stages (the real defaults have none) and a first call on two profiles, for the Overview.
export const seedOverview = async (): Promise<void> => {
  await fetch(`${FAKE}/__test/overview-seed`);
};
// A period with no message in it, on the Communications page.
export const noMessages = async (): Promise<void> => {
  await fetch(`${FAKE}/__test/communications-empty`);
};
// Three applications on the seeded leads, for the staff list (support/fake-applications.ts).
export const seedApplications = async (): Promise<void> => {
  await fetch(`${FAKE}/__test/applications-seed`);
};
// The same college with no enquiry in it at all: the Overview of a period where nobody has enquired.
export const seedOverviewEmpty = async (): Promise<void> => {
  await fetch(`${FAKE}/__test/overview-empty`);
};
export const clearStages = async (): Promise<void> => {
  await fetch(`${FAKE}/__test/clear-stages`);
};
export const addThirdDuplicate = async (): Promise<void> => {
  await fetch(`${FAKE}/__test/third-duplicate`);
};
export const seedAuthenticator = async (): Promise<void> => {
  await fetch(`${FAKE}/__test/seed-factor`);
};

// Basic accessibility: no axe violations, nothing wider than the screen, and every control at least 44 px tall.
export async function expectAccessible(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, "page scrolls sideways").toBeLessThanOrEqual(0);
  const small = await page.evaluate(() => {
    const found: string[] = [];
    for (const el of document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea")) {
      const own = el.getBoundingClientRect();
      // Skip what is not rendered, and the skip link, which is a 1px clip until focused.
      if (own.width <= 1 || own.height <= 1) continue;
      // A text field's target is its visible box, which may be a wrapper around the input.
      const box = el.tagName === "INPUT" ? (el.closest("label, div") ?? el).getBoundingClientRect() : own;
      if (box.width < 44 || box.height < 44) found.push(`${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute("aria-label") || el.getAttribute("name") || "").trim().slice(0, 30)}" ${Math.round(box.width)}x${Math.round(box.height)}`);
    }
    return found;
  });
  expect(small, "tap targets under 44px").toEqual([]);
  // Nothing may spill out of its box: a narrow margin column with a long word in it breaks mid-word and the rest lands on the page colour.
  const clipped = await page.evaluate(() =>
    [...document.querySelectorAll("body *")]
      // A row that is meant to scroll sideways (the quick tabs on a phone) is not a spill.
      .filter((el) => !["INPUT", "SELECT", "TEXTAREA", "svg"].includes(el.tagName) && !["auto", "scroll"].includes(getComputedStyle(el).overflowX) && el.clientWidth > 1 && el.scrollWidth > el.clientWidth + 1 && (el.textContent ?? "").trim() !== "")
      .map((el) => `${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 30)}"`),
  );
  expect(clipped, "text spills out of its box").toEqual([]);
  // Nothing may push the page wider than the screen: a long unbroken line is the usual cause.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), "page scrolls sideways").toBeLessThanOrEqual(0);
}

export async function signInAsStaff(page: Page, account = "admin@college.test", provider = "Google"): Promise<void> {
  await page.goto("/staff/sign-in");
  await page.getByRole("link", { name: `Sign in with ${provider}` }).click();
  await page.getByRole("link", { name: account }).click();
}

// College sign-in, then the authenticator step, so the session is at the second factor and can write.
export async function signInAndEnrol(page: Page, account = "admin@college.test"): Promise<void> {
  await signInAsStaff(page, account);
  await expect(page).toHaveURL(/\/staff\/mfa$/);
  await page.getByLabel("6 digit code").fill(TOTP_CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  // Marketing's home is Communications; everybody else these specs sign in lands on Staff home.
  await expect(page).toHaveURL(/^(marketing|executive)@/.test(account) ? /\/staff\/communications$/ : /\/staff$/);
}
