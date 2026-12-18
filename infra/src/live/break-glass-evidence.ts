import type { Aws } from "./aws-cli";
import type { DrillEntry, DrillEvidence } from "./break-glass-drill";

export interface EvidenceSources {
  /** The session ticket, which is also the role session name, for example BG-20261220-drill. */
  ticket: string;
  breakGlassLogGroup: string;
  trailLogGroup: string;
  /** The CloudWatch group that receives Postgres logs through the Supabase log drain. */
  pgauditLogGroup: string;
}

type Events = { events?: { message: string }[] };

/** Reads the drill's evidence from CloudWatch. The judging is in judgeDrill. */
export function gatherDrillEvidence(aws: Aws, src: EvidenceSources): DrillEvidence {
  const events = (group: string, pattern: string, extra: string[] = []) =>
    ((aws(["logs", "filter-log-events", "--log-group-name", group, "--filter-pattern", pattern, ...extra]) as Events).events ?? []).map((e) => e.message);

  let entry: DrillEntry | undefined;
  for (const m of events(src.breakGlassLogGroup, `"${src.ticket}"`)) {
    try {
      const parsed = JSON.parse(m) as Partial<DrillEntry>;
      if (parsed.ticket === src.ticket && parsed.opened && parsed.closed) entry = parsed as DrillEntry;
    } catch {
      /* a line that is not a drill entry */
    }
  }
  const assumeRoleSessions = events(src.trailLogGroup, `{ ($.eventName = "AssumeRole") && ($.requestParameters.roleSessionName = "${src.ticket}") }`)
    .map((m) => String((JSON.parse(m) as { requestParameters?: { roleSessionName?: string } }).requestParameters?.roleSessionName ?? ""));
  const window = entry ? ["--start-time", String(Date.parse(entry.opened)), "--end-time", String(Date.parse(entry.closed))] : [];
  const pgauditLines = entry ? events(src.pgauditLogGroup, "AUDIT", window) : [];
  return { entry, assumeRoleSessions, pgauditLines };
}
