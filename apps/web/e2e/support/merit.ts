// What the Seat Matrix and merit list specs share: the seed of the fake database, the programmes of the fake college and the
// merit officer's sign-in.
import { expect, type Page } from "@playwright/test";
import type { MeritSeed, SeedApplicant } from "./fake-merit";
import { FAKE, TOTP_CODE } from "./env";
import { signInAsStaff } from "./helpers";

// A merit officer's home is the merit lists, so sign-in does not end on Staff home.
export async function signInMerit(page: Page): Promise<void> {
  await signInAsStaff(page, "merit@college.test");
  await expect(page).toHaveURL(/\/staff\/mfa$/);
  await page.getByLabel("6 digit code").fill(TOTP_CODE);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/staff\/merit$/);
}

export const PHYSICS = "33333333-3333-4333-8333-000000000001";
export const ENGLISH = "33333333-3333-4333-8333-000000000002";

export async function seedMeritSeats(seed: MeritSeed): Promise<void> {
  await fetch(`${FAKE}/__test/merit-seed`, { method: "POST", body: JSON.stringify(seed) });
}

export const meritStateNow = async (): Promise<{ lists: { run_id: string; published_at: string | null }[]; seats: { programme_id: string; quota: string; category: string; horizontal: string; sanctioned: number }[]; versions: { version: number; rules: Record<string, unknown> }[] }> =>
  (await fetch(`${FAKE}/__test/merit-state`)).json() as never;

export const LAST_YEAR = { id: "44444444-4444-4444-8444-000000000009", academic_year: "2026-27", opens_on: "2026-01-10", closes_on: "2026-06-30" };

const rules = { weights: { class_12: 40, entrance: 60 }, entrance_out_of: 800, tie_breaks: ["older" as const], conversions: [{ from: "st" as const, to: "gen" as const }] };
const person = (n: number, first: string, last: string, class_12: string, over: Partial<SeedApplicant> = {}): SeedApplicant => ({ programme: PHYSICS, number: `NA-27-0001${String(n).padStart(2, "0")}`, first, last, class_12, ...over });

/**
 * Physics before any score is in: six seats, nine people with their documents verified and three still being checked. The score file
 * below leaves one person without an entrance score, makes two people equal, and has one row for nobody and one with no score.
 * The one ST seat has no ST applicant, so the rules move it to general.
 */
export const LISTS: MeritSeed = {
  mine: [PHYSICS],
  seats: [
    { programme: PHYSICS, category: "gen", sanctioned: 2 },
    { programme: PHYSICS, category: "gen", horizontal: "women", sanctioned: 1 },
    { programme: PHYSICS, category: "obc_ncl", sanctioned: 1 },
    { programme: PHYSICS, category: "sc", sanctioned: 1 },
    { programme: PHYSICS, category: "st", sanctioned: 1 },
  ],
  rules: [{ programme: PHYSICS, rules }],
  checking: [{ programme: PHYSICS, count: 3 }],
  applicants: [
    person(1, "Aarav", "Menon", "94.40"),
    person(2, "Imran", "Shaikh", "91.00"),
    person(3, "Lakshmi", "Venkataraghavan", "70.00", { horizontals: ["women"] }),
    person(4, "Rohit", "Yadav", "70.00", { category: "obc_ncl" }),
    person(5, "Kavita", "Bairwa", "78.25", { category: "sc" }),
    person(6, "Nikhil", "Joshi", "82.00", { born: "2008-01-14" }),
    person(7, "Farah", "Ali", "82.00", { born: "2008-09-30" }),
    person(8, "Devansh", "Patel", "80.00", { said: "obc_ncl" }),
    person(9, "Sana", "Qureshi", "76.00"),
  ],
};
export const SCORE_FILE = [
  "Application Number,Score",
  "NA-27-000101,712", "NA-27-000102,668", "NA-27-000103,587.1234567", "NA-27-000104,500", "NA-27-000105,540",
  "NA-27-000106,575", "NA-27-000107,575", "NA-27-000108,498", "NA-27-000555,610", "NA-27-000109,", "",
].join("\n");
/** The same rules again as a new version: a draft made before it is no longer true. */
export const NEW_RULES: MeritSeed = { rules: [{ programme: PHYSICS, rules: { ...rules, weights: { class_12: 50, entrance: 50 } } }] };

/** Physics with general seats by category, 12 taken (3 of the ordinary general ones held by an offer) and listed on a published list, and English with none taken. */
export const COLLEGE: MeritSeed = {
  mine: [PHYSICS],
  seats: [
    { programme: PHYSICS, category: "gen", sanctioned: 20 },
    { programme: PHYSICS, category: "gen", horizontal: "women", sanctioned: 5 },
    { programme: PHYSICS, category: "obc_ncl", sanctioned: 12 },
    { programme: PHYSICS, category: "sc", sanctioned: 6 },
    { programme: PHYSICS, category: "st", sanctioned: 2 },
    { programme: PHYSICS, quota: "management", category: "gen", sanctioned: 5 },
    { programme: ENGLISH, category: "gen", sanctioned: 10 },
  ],
  published: [{ programme: PHYSICS, at: "2027-01-03T06:00:00Z", taken: { "gen:none": 8, "gen:women": 2, "st:none": 2 } }],
  allotted: [{ programme: PHYSICS, held: { "gen:none": 3 }, confirmed: { "gen:none": 5, "gen:women": 2, "st:none": 2 } }],
};
