import { formatElapsed, type Clock } from "./clocks";

// The incident pack the college files with the Board and CERT-In: what happened, the categories of data, how many people and how many minors, the timeline
// of the five clocks and the log of notices. It names no person: the count is a count. api.breach_pack records the export in the audit log.
export type PackNotification = { to: string; sent_at: string; via: string; count: number | null; note: string | null };
export type PackInput = {
  reference: string;
  is_drill: boolean;
  noticed_at: string;
  nature: string;
  data_classes: string[];
  affected_count: number;
  minors_affected: number;
  containment: string | null;
  clocks: Clock[];
  notifications: PackNotification[];
  generated_at: string;
};

const CLASS_LABEL: Record<string, string> = {
  names_and_ids: "Names and identifiers",
  contact: "Contact details",
  academic: "Academic records",
  sensitive: "Sensitive information",
  government_id: "Government identifiers",
  messages: "Messages",
  consents: "Consent records",
  sign_in: "Sign-in data",
  other: "Other",
};
const TO_LABEL: Record<string, string> = {
  college: "The college",
  cert_in: "CERT-In",
  board_initial: "Data Protection Board, first intimation",
  board_report: "Data Protection Board, detailed report",
  principals: "The people affected",
};

/** The pack as plain text, one fact per line, in India time. A drill says so on its first line. */
export function renderPack(p: PackInput, timeZone = "Asia/Kolkata"): string {
  const when = (iso: string): string =>
    new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone, hour12: false }).format(new Date(iso));
  const lines: string[] = [];
  if (p.is_drill) lines.push("THIS IS A REHEARSAL. No real incident.");
  lines.push(`Incident ${p.reference}`, `Noticed: ${when(p.noticed_at)}`, `What happened: ${p.nature}`);
  lines.push(`Categories of data: ${p.data_classes.map((c) => CLASS_LABEL[c] ?? c).join(", ")}`);
  lines.push(`People affected: ${p.affected_count} (minors: ${p.minors_affected})`);
  if (p.containment) lines.push(`What was done to contain it: ${p.containment}`);
  lines.push("", "Timeline");
  for (const c of p.clocks) {
    const label = TO_LABEL[c.to] ?? c.to;
    const due = c.due_at ? `due ${when(c.due_at)}` : "without delay";
    const done = c.sent_at ? `sent ${when(c.sent_at)}, ${formatElapsed(c.minutes_to_send ?? 0)} after it was noticed` : `not sent, ${formatElapsed(c.elapsed_minutes)} since it was noticed`;
    lines.push(`- ${label}: ${due}; ${done}`);
  }
  lines.push("", "Notices sent");
  if (p.notifications.length === 0) lines.push("- none yet");
  for (const n of p.notifications) {
    lines.push(`- ${TO_LABEL[n.to] ?? n.to}, ${when(n.sent_at)}, by ${n.via}${n.to === "principals" && n.count != null ? `, ${n.count} people` : ""}${n.note ? `: ${n.note}` : ""}`);
  }
  lines.push("", `Generated ${when(p.generated_at)}`);
  return `${lines.join("\n")}\n`;
}
