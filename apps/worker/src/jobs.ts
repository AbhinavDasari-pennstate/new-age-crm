import { PostgrestTurning18Writer, Turning18Job, type DailyResult } from "@newage/core/parent";

// The daily jobs the worker can run, by name. A job takes its settings from the environment and reports what it did in one line
// of counts, never a name or a contact.
type Env = Record<string, string | undefined>;
export const JOBS = ["turning18"] as const;
export type JobName = (typeof JOBS)[number];

export function isJob(name: string | undefined): name is JobName {
  return (JOBS as readonly string[]).includes(name ?? "");
}

/**
 * The daily turning-18 run: open cases for children who are now 18, queue the notices and reminders, and erase frozen profiles on
 * their fifteenth day. Notices are only queued: delivery is the messaging milestone's (R1-M10), so nothing is sent from here and a
 * notice stays queued until a notifier exists. `on` is for a test or a catch-up run; it defaults to today (UTC).
 */
export async function runTurning18(env: Env, on?: string): Promise<DailyResult> {
  const baseUrl = env.SUPABASE_URL?.trim();
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const missing = [!baseUrl && "SUPABASE_URL", !serviceKey && "SUPABASE_SERVICE_ROLE_KEY"].filter(Boolean);
  if (!baseUrl || !serviceKey) throw new Error(`Missing configuration: ${missing.join(", ")}`);
  return new Turning18Job({ writer: new PostgrestTurning18Writer({ baseUrl, serviceKey }) }).run(on);
}

export async function runJob(name: string | undefined, env: Env, on?: string): Promise<string> {
  if (!isJob(name)) return `usage: worker <${JOBS.join("|")}> [YYYY-MM-DD]`;
  const r = await runTurning18(env, on);
  return `turning18: ${r.casesOpened} opened, ${r.reminders} reminders, ${r.erased} erased, ${r.queued} notices queued`;
}
