// What the Seat Matrix specs share: the seed of the fake database and the programmes of the fake college.
import type { MeritSeed } from "./fake-merit";
import { FAKE } from "./env";

export const PHYSICS = "33333333-3333-4333-8333-000000000001";
export const ENGLISH = "33333333-3333-4333-8333-000000000002";

export async function seedMeritSeats(seed: MeritSeed): Promise<void> {
  await fetch(`${FAKE}/__test/merit-seed`, { method: "POST", body: JSON.stringify(seed) });
}

export const meritStateNow = async (): Promise<{ seats: { programme_id: string; quota: string; category: string; horizontal: string; sanctioned: number }[]; versions: { version: number; rules: Record<string, unknown> }[] }> =>
  (await fetch(`${FAKE}/__test/merit-state`)).json() as never;

export const LAST_YEAR = { id: "44444444-4444-4444-8444-000000000009", academic_year: "2026-27", opens_on: "2026-01-10", closes_on: "2026-06-30" };

/** Physics with general seats by category, two of the general ones taken by a published list, and English with none taken. */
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
};
