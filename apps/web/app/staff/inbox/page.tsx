import { fromPgBytea } from "@newage/core/crypto";
import { fieldNames, windowLeft } from "@newage/core/messaging";
import { Notice } from "../../../components/leads/notice";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../components/ui/margin";
import { fmtCount } from "../../../lib/count";
import { fmtDM, fmtTime } from "../../../lib/dates";
import { INBOX_FILTERS, inboxSummary, listConversations, parseFilter, type InboxFilter, type InboxRow } from "../../../lib/inbox-api";
import { ifill, inboxCopy, inboxDone, inboxError, type InboxKey } from "../../../lib/inbox-copy";
import { contactCrypto } from "../../../lib/leads-crypto";
import type { Lang } from "../../../lib/messages";
import { api, requireStaff } from "../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const FILTER_LABEL: Record<InboxFilter, InboxKey> = { all: "fAll", unread: "fUnread", closing: "fClosing", mine: "fMine", unknown: "fUnknown" };
const CHANNEL_LABEL: Record<string, InboxKey> = { whatsapp: "chWhatsapp", sms: "chSms" };

// What the last message said, opened with the id of the conversation it is bound to. A line that cannot be opened (no key on this server)
// shows nothing but its place.
async function preview(row: InboxRow): Promise<string | null> {
  if (!row.last_body_enc) return null;
  try {
    const text = await (await contactCrypto()).env.decrypt(fromPgBytea(row.last_body_enc), { field: fieldNames.body, subjectId: row.id });
    return text.length > 140 ? `${text.slice(0, 140)}...` : text;
  } catch {
    return null;
  }
}

// The window of one thread as the database has it at the moment it answered: how long free text still goes, or that only templates do.
function windowLine(r: InboxRow, lang: Lang): string {
  const c = inboxCopy(lang);
  if (r.channel !== "whatsapp") return c("windowSms");
  if (!r.window_open || !r.window_closes_at) return c("windowShut");
  const t = windowLeft(Date.parse(r.window_closes_at) - Date.parse(r.server_now));
  return t.hours > 0 ? ifill(c("windowOpen"), { h: t.hours, m: t.minutes }) : ifill(c("windowOpenShort"), { m: t.minutes });
}

export default async function Inbox({ searchParams }: { searchParams: Promise<{ filter?: string; done?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const c = inboxCopy(lang);
  const q = await searchParams;
  const filter = parseFilter(q.filter);
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const [rows, summary] = await Promise.all([listConversations(session, filter), inboxSummary(session)]);
  const withText = await Promise.all(rows.map(async (r) => ({ r, text: await preview(r) })));

  const title = (r: InboxRow): string => {
    if (r.unknown) return c("unknownNumber");
    if (r.selected_name) return r.selected_name;
    if (r.candidates > 1) return ifill(c("pickNeeded"), { n: fmtCount(r.candidates) });
    return r.phone_masked;
  };

  return (
    <StaffFrame session={session} roles={roles} current="/staff/inbox" title={c("inboxTitle")}>
      <PageHeader title={c("inboxTitle")} hideTitleOnPhone />
      <Notice done={inboxDone(q.done, lang)} error={inboxError(q.error, lang)} />
      {summary ? (
        <>
          <MarginHeading>{c("figures")}</MarginHeading>
          <MarginRow columnClassName="pb-2">
            <dl className="flex flex-wrap gap-x-8 gap-y-2">
              <div>
                <dt className="text-note text-mut">{c("kpiUnread")}</dt>
                <dd className="text-name font-semibold" data-figure="unread">{fmtCount(summary.unread)}</dd>
              </div>
              <div>
                <dt className="text-note text-mut">{c("kpiClosing")}</dt>
                <dd className="text-name font-semibold" data-figure="closing">{fmtCount(summary.closing)}</dd>
              </div>
              <div>
                <dt className="text-note text-mut">{c("kpiFirst")}</dt>
                <dd className="text-name font-semibold" data-figure="first-reply">{summary.first_reply_minutes === null ? <span className="text-body font-normal text-mut">{c("kpiFirstNone")}</span> : ifill(c("minutes"), { n: summary.first_reply_minutes })}</dd>
              </div>
            </dl>
          </MarginRow>
        </>
      ) : null}
      <MarginRow columnClassName="pt-1">
        <nav aria-label={c("filters")} className="flex flex-wrap gap-x-5">
          {INBOX_FILTERS.map((f) => (
            <a key={f} href={`/staff/inbox?filter=${f}`} aria-current={f === filter ? "true" : undefined} className={f === filter ? "inline-flex min-h-11 min-w-11 items-center justify-center font-semibold text-pri underline underline-offset-4" : "inline-flex min-h-11 min-w-11 items-center justify-center hover:underline"}>
              {c(FILTER_LABEL[f])}
            </a>
          ))}
        </nav>
      </MarginRow>
      {withText.length === 0 ? (
        <MarginRow columnClassName="py-6">
          <p className="text-lead text-mut">{c("none")}</p>
        </MarginRow>
      ) : (
        <ul>
          {withText.map(({ r, text }) => (
            <li key={r.id}>
              <MarginRow
                margin={
                  <MarginNote strong={fmtTime(r.last_at, lang)}>
                    <span className="block">{fmtDM(r.last_at, lang)}</span>
                    {r.unread_count > 0 ? <span className="block wrap-anywhere font-semibold text-mar-ink">{ifill(c("unreadN"), { n: fmtCount(r.unread_count) })}</span> : null}
                  </MarginNote>
                }
                columnClassName="border-t border-line py-3"
              >
                <a href={`/staff/inbox/${r.id}`} className={`inline-flex min-h-11 items-center text-name font-semibold hover:text-pri hover:underline ${r.selected_name ? "font-serif" : "font-sans"}`}>
                  {title(r)}
                </a>
                <p className="text-note text-mut">
                  {r.phone_masked}, {c(CHANNEL_LABEL[r.channel] ?? "chSms")}
                </p>
                {text ? <p className={r.unread_count > 0 ? "font-semibold" : "text-mut"}>{text}</p> : null}
                <p className="text-note text-mut">
                  {r.answerable
                    ? `${r.awaiting_reply ? c("yourTurn") : c("answered")}. ${windowLine(r, lang)}. ${r.assigned_name ? ifill(c("assignedTo"), { name: r.assigned_name }) : c("notAssigned")}.`
                    : `${r.unknown ? c("cannotAnswer") : c("onHold")}${r.assigned_name ? ` ${ifill(c("assignedTo"), { name: r.assigned_name })}.` : ""}`}
                </p>
              </MarginRow>
            </li>
          ))}
        </ul>
      )}
    </StaffFrame>
  );
}
