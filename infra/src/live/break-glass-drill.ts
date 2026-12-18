// Evidence for the break-glass drill (roadmap R1-M1): the sealed account used for 10 minutes by two
// people, a written reason, an entry in the break-glass log, pgaudit lines in CloudWatch. This module
// only judges evidence that a person collected from a real drill; the drill itself is
// infra/runbooks/break-glass.md.

export const MIN_DRILL_MINUTES = 10;
export const MAX_SESSION_MINUTES = 240;

export interface DrillEntry {
  /** ISO times the session opened and closed, written by the people at the drill. */
  opened: string;
  closed: string;
  reason: string;
  people: string[];
  ticket: string;
}
export interface DrillEvidence {
  entry: DrillEntry | undefined;
  /** CloudTrail AssumeRole events for the break-glass role, with their session names. */
  assumeRoleSessions: string[];
  /** Lines from the CloudWatch group that receives Postgres logs, seen during the session. */
  pgauditLines: string[];
}

export function judgeDrill(e: DrillEvidence): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  const entry = e.entry;
  if (!entry) problems.push("no entry in the break-glass log");
  else {
    const minutes = (Date.parse(entry.closed) - Date.parse(entry.opened)) / 60_000;
    if (!Number.isFinite(minutes)) problems.push("the entry has no usable opened and closed times");
    else if (minutes < MIN_DRILL_MINUTES) problems.push(`session lasted ${minutes.toFixed(1)} minutes, the drill needs ${MIN_DRILL_MINUTES}`);
    else if (minutes > MAX_SESSION_MINUTES) problems.push(`session lasted ${minutes.toFixed(0)} minutes, over the ${MAX_SESSION_MINUTES} minute cap`);
    if (entry.reason.trim().length < 20) problems.push("the written reason is missing or too short to be a reason");
    if (new Set(entry.people.map((p) => p.trim().toLowerCase()).filter(Boolean)).size < 2) problems.push("the entry names fewer than two different people");
    if (!/^BG-/.test(entry.ticket)) problems.push("the ticket id must start with BG-, the same prefix as the session name");
    if (!e.assumeRoleSessions.some((s) => s === entry.ticket)) problems.push(`no CloudTrail AssumeRole event with session name ${entry.ticket}`);
  }
  if (e.pgauditLines.length === 0) problems.push("no pgaudit lines found in CloudWatch for the session");
  else if (!e.pgauditLines.some((l) => /AUDIT:/.test(l))) problems.push("lines were found but none is a pgaudit AUDIT record");
  return { ok: problems.length === 0, problems };
}
