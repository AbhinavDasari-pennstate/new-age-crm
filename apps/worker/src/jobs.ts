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
 * their fifteenth day. Notices are only queued: delivery is the messaging milestone's (R1-M10), so no notifier is given and nothing is
 * sent from here. A notifier given later still gets nothing until the written clearance is recorded in the database
 * (app.settings.handover_notices_ref). `on` is for a test or a catch-up run; it defaults to today (UTC).
 */
export async function runTurning18(env: Env, on?: string): Promise<DailyResult> {
  const baseUrl = env.SUPABASE_URL?.trim();
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const missing = [!baseUrl && "SUPABASE_URL", !serviceKey && "SUPABASE_SERVICE_ROLE_KEY"].filter(Boolean);
  if (!baseUrl || !serviceKey) throw new Error(`Missing configuration: ${missing.join(", ")}`);
  return new Turning18Job({ writer: new PostgrestTurning18Writer({ baseUrl, serviceKey }) }).run(on);
}

/** What a run reports: the usage text for a name that is no job, or the counts the job returned. */
export type JobReport = { usage: string } | { job: JobName; result: DailyResult };

export async function runJob(name: string | undefined, env: Env, on?: string): Promise<JobReport> {
  if (!isJob(name)) return { usage: `usage: worker <${JOBS.join("|")}> [YYYY-MM-DD]` };
  return { job: name, result: await runTurning18(env, on) };
}
