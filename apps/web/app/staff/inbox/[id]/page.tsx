import { fromPgBytea } from "@newage/core/crypto";
import { fieldNames, messagingOn, previewBody } from "@newage/core/messaging";
import { notFound } from "next/navigation";
import { ReplyBox } from "../../../../components/inbox/reply-box";
import { Pick, TextBox } from "../../../../components/leads/field";
import { Notice } from "../../../../components/leads/notice";
import { Button } from "../../../../components/ui/button";
import { Icon } from "../../../../components/ui/icon";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { fmtCount } from "../../../../lib/count";
import { fmtDM, fmtTime, toInputValue } from "../../../../lib/dates";
import { conversationAssignees, conversationThread, type ThreadMessage, type ThreadPending } from "../../../../lib/inbox-api";
import { ifill, inboxCopy, inboxDone, inboxError, type InboxKey } from "../../../../lib/inbox-copy";
import { contactCrypto } from "../../../../lib/leads-crypto";
import { listTemplates, type Template } from "../../../../lib/messaging-api";
import { api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATE: Record<string, InboxKey> = { sent: "stSent", delivered: "stDelivered", read: "stRead", failed: "stFailed", queued: "stQueued", sending: "stSending", cancelled: "stCancelled" };
// A stranger's thread has no Reply section at all (see below), so no_profile here is a thread still on hold under a profile that now holds the number.
const BLOCK: Record<string, InboxKey> = { pick_profile: "replyNeedPick", profile_not_yours: "replyNotYours", no_profile: "onHold", text_not_allowed: "replySms" };

// A message, opened with the id of the conversation it is bound to (the text of a reply waiting to go is bound the same way, under its own field).
async function open(field: string, subject: string, hex: string | null): Promise<string | null> {
  if (!hex) return null;
  try {
    return await (await contactCrypto()).env.decrypt(fromPgBytea(hex), { field, subjectId: subject });
  } catch {
    return null;
  }
}

export default async function Thread({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const c = inboxCopy(lang);
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const thread = await conversationThread(session, id);
  if (!thread) notFound();
  const conv = thread.conversation;
  // Opening a thread reads it. A person who cannot (no second factor yet) still sees it, and it stays unread.
  if (conv.unread_count > 0) await api(session, "mark_conversation_read", { p_conversation_id: id }).catch(() => null);

  const [assignees, templates, lines, waiting] = await Promise.all([
    conversationAssignees(session, id).catch(() => []),
    messagingOn(process.env as Record<string, string | undefined>) && conv.template_block === null ? listTemplates(session).catch(() => [] as Template[]) : Promise.resolve([] as Template[]),
    Promise.all(thread.messages.map(async (m) => ({ m, body: await open(fieldNames.body, id, m.body_enc) }))),
    Promise.all(thread.pending.map(async (p) => ({ p, body: await open(fieldNames.text, id, p.text_enc) }))),
  ]);
  const sendOn = messagingOn(process.env as Record<string, string | undefined>);
  const here = `/staff/inbox/${id}`;
  const effective = thread.candidates.find((x) => x.id === conv.effective_lead_id) ?? null;
  const channelWord = c(conv.channel === "sms" ? "chSms" : "chWhatsapp");
  const usable = templates.filter((t) => t.channel === conv.channel && t.active && t.registered && t.category !== "marketing" && t.system_use === null);
  // The window clock the box counts from is the database's: `now` came with the thread.
  const blockKey: InboxKey | undefined = conv.free_text_block && conv.free_text_block !== "window_closed" ? (BLOCK[conv.free_text_block] ?? "errNoAccess") : undefined;
  const closesAt = conv.channel === "whatsapp" ? conv.window_closes_at : null;
  const untilText = closesAt ? `${fmtDM(closesAt, lang)}, ${fmtTime(closesAt, lang)}` : "";

  // A stranger's messages are on no profile and cannot be: they say nothing about one.
  const messageTag = (m: ThreadMessage): string => {
    if (conv.unknown) return "";
    if (m.lead_hidden) return c("hiddenProfile");
    if (m.lead_name) return ifill(c("aboutLine"), { name: m.lead_name, ref: m.lead_ref ?? "" });
    return c("noProfileYet");
  };
  const who_ = (m: ThreadMessage): string => (m.direction === "inbound" ? c("received") : m.actor_name ? ifill(c("sentBy"), { name: m.actor_name }) : c("sentSystem"));
  const stateText = (m: ThreadMessage): string | null => (m.direction !== "inbound" && m.delivery_status && STATE[m.delivery_status] ? c(STATE[m.delivery_status] as InboxKey) : null);

  // The caller has a profile to pick whenever the thread is not on one of theirs: nothing picked yet, or a colleague picked another profile on the number.
  const ownPick = !conv.effective_lead_id && thread.candidates.length > 0;
  const pickForm = (
    <form method="post" action="/staff/inbox/action" className="grid gap-2" data-form={conv.effective_lead_id ? "change-profile" : "pick-profile"}>
      <input type="hidden" name="intent" value="pick" />
      <input type="hidden" name="conversation" value={id} />
      <fieldset className="grid gap-1">
        <legend className="mb-1 text-small font-semibold">{c("pickChoose")}</legend>
        {thread.candidates.map((p) => (
          <label key={p.id} className="flex min-h-11 w-full items-center gap-3">
            <input type="radio" name="lead" value={p.id} defaultChecked={p.id === conv.effective_lead_id} required className="size-6 shrink-0 accent-[var(--na-pri)]" />
            <span>
              <span className="font-serif text-name font-semibold">{p.name}</span> <span className="text-note text-mut">{p.enquiry_ref}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        {conv.effective_lead_id ? (
          <>
            <Button type="submit" variant="primary">{c("pickNew")}</Button>
            <Button type="submit" name="move" value="1">{c("pickAll")}</Button>
          </>
        ) : (
          <Button type="submit" variant="primary">{conv.needs_pick ? c("pickFile") : c("pickNew")}</Button>
        )}
      </div>
    </form>
  );

  return (
    <StaffFrame session={session} roles={roles} current="/staff/inbox" title={c("threadTitle")}>
      <PageHeader
        title={c("threadTitle")}
        sub={ifill(c("channelLine"), { phone: conv.phone_masked, channel: channelWord })}
        hideTitleOnPhone
        actions={
          <Button variant="quiet" asChild>
            <a href="/staff/inbox">{c("back")}</a>
          </Button>
        }
      />
      <Notice done={inboxDone(q.done, lang)} error={inboxError(q.error, lang)} />

      {conv.unknown ? (
        <MarginRow columnClassName="pt-2">
          <p className="text-lead">{c("stranger")}</p>
        </MarginRow>
      ) : (
        <section aria-label={ownPick || thread.candidates.length > 1 ? c("pickTitle") : c("profileTitle")}>
          <MarginHeading>{ownPick || thread.candidates.length > 1 ? c("pickTitle") : c("profileTitle")}</MarginHeading>
          <MarginRow columnClassName="pb-3">
            {ownPick ? (
              <>
                <p className="mb-2 text-lead">{conv.needs_pick ? ifill(c("pickIntro"), { n: fmtCount(thread.candidates.length + conv.other_profiles) }) : c("pickColleague")}</p>
                {pickForm}
              </>
            ) : effective ? (
              <>
                <p className="text-lead" data-about="picked">
                  <span className="font-serif text-name font-semibold">{effective.name}</span> <span className="text-note text-mut">{effective.enquiry_ref}</span>
                </p>
                <p className="mt-1">
                  <a href={`/staff/leads/${effective.id}`} className="inline-flex min-h-11 items-center font-semibold text-pri hover:underline">{c("openProfile")}</a>
                </p>
                {thread.candidates.length > 1 ? (
                  <details className="group mt-1">
                    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-x-3 font-semibold text-pri hover:underline">
                      {c("changeTitle")}
                      <Icon name="chevron" className="text-mut transition-transform group-open:rotate-90" />
                    </summary>
                    <p className="mb-2 text-mut">{c("changeIntro")}</p>
                    {pickForm}
                  </details>
                ) : null}
              </>
            ) : (
              <p className="text-lead text-mut">{c("noProfileYet")}</p>
            )}
            {conv.other_profiles > 0 ? <p className="mt-1 text-note text-mut">{ifill(c("moreNotYours"), { n: fmtCount(conv.other_profiles) })}</p> : null}
          </MarginRow>
        </section>
      )}

      <section aria-label={c("messages")}>
        <MarginHeading>{c("messages")}</MarginHeading>
        {lines.length === 0 ? (
          <MarginRow columnClassName="pb-3">
            <p className="text-mut">{c("nothingYet")}</p>
          </MarginRow>
        ) : (
          <ol>
            {lines.map(({ m, body }, i) => {
              const prev = lines[i - 1]?.m;
              const newDay = !prev || fmtDM(prev.occurred_at, lang) !== fmtDM(m.occurred_at, lang);
              return (
                <li key={m.id} data-message={m.direction ?? "note"}>
                  <MarginRow margin={<MarginNote strong={newDay ? fmtDM(m.occurred_at, lang) : undefined}><span className="block">{fmtTime(m.occurred_at, lang)}</span></MarginNote>}>
                    <div className="border-t border-line py-2.5">
                      <p className="font-semibold">
                        {who_(m)}
                        {m.template_name ? <span className="ml-2 text-note font-normal text-mut">{ifill(c("template"), { name: m.template_name })}</span> : null}
                      </p>
                      {body ? <p className="whitespace-pre-wrap">{body}</p> : <p className="text-mut">{c("noBody")}</p>}
                      <p className="text-note text-mut" data-profile={m.lead_id ?? "none"}>
                        {[messageTag(m), stateText(m)].filter(Boolean).join(". ")}
                      </p>
                    </div>
                  </MarginRow>
                </li>
              );
            })}
          </ol>
        )}
        {waiting.length > 0 ? (
          <ul>
            {waiting.map(({ p, body }) => (
              <li key={p.id}>
                <MarginRow margin={<MarginNote strong={fmtTime(p.created_at, lang)} />}>
                  <div className="border-t border-line py-2.5" data-waiting={p.status}>
                    <p className="font-semibold">{p.template_name ? ifill(c("template"), { name: p.template_name }) : c("waiting")}</p>
                    {body ? <p className="whitespace-pre-wrap text-mut">{body}</p> : null}
                    <p className="text-note text-mut">{pendingState(p, c)}</p>
                  </div>
                </MarginRow>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      {conv.unknown ? null : (
        <section aria-label={c("replyTitle")}>
          <MarginHeading>{c("replyTitle")}</MarginHeading>
          <MarginRow columnClassName="pb-3">
            {!sendOn ? (
              <p className="text-lead text-mut">{c("sendingOff")}</p>
            ) : (
              <ReplyBox
                action="/staff/inbox/action"
                conversation={id}
                back={here}
                serverNow={thread.now}
                closesAt={closesAt}
                blocked={blockKey !== undefined}
                blockedText={blockKey ? c(blockKey) : null}
                labels={{ field: c("replyLabel"), send: c("replySend"), open: c("windowOpen"), openShort: c("windowOpenShort"), closed: c("replyClosed"), hint: ifill(c("replyHint"), { time: untilText }) }}
              />
            )}
          </MarginRow>
        </section>
      )}

      {sendOn && conv.template_block === null ? (
        <section aria-label={c("tplTitle")}>
          <MarginHeading>{c("tplTitle")}</MarginHeading>
          <MarginRow columnClassName="pb-3">
            {usable.length === 0 ? (
              <p className="text-mut">{c("tplNone")}</p>
            ) : (
              <div className="grid gap-1">
                {usable.map((t) => (
                  <details key={t.id} data-template={t.code} className="group">
                    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-x-3 font-semibold text-pri hover:underline">
                      {t.name}
                      <Icon name="chevron" className="text-mut transition-transform group-open:rotate-90" />
                    </summary>
                    <form method="post" action="/staff/inbox/action" className="grid gap-3 pb-3">
                      <input type="hidden" name="intent" value="template" />
                      <input type="hidden" name="conversation" value={id} />
                      <input type="hidden" name="template" value={t.id} />
                      <p className="whitespace-pre-wrap text-mut">{previewBody(t, effective?.enquiry_ref ?? null)}</p>
                      {Array.from({ length: t.variable_count }, (_, i) => (
                        <TextBox key={i} label={ifill(c("tplValue"), { n: i + 1 })} name={`v${i + 1}`} maxLength={200} required />
                      ))}
                      <div>
                        <Button type="submit" variant="primary">{c("tplSend")}</Button>
                      </div>
                    </form>
                  </details>
                ))}
              </div>
            )}
          </MarginRow>
        </section>
      ) : null}

      {!conv.unknown ? (
        <>
          <section aria-label={c("assignTitle")}>
            <MarginHeading>{c("assignTitle")}</MarginHeading>
            <MarginRow columnClassName="pb-3">
              <form method="post" action="/staff/inbox/action" className="grid max-w-md gap-2">
                <input type="hidden" name="intent" value="assign" />
                <input type="hidden" name="conversation" value={id} />
                <Pick label={c("assignChoose")} name="staff" defaultValue={conv.assigned_to ?? ""} hint={c("assignHint")}>
                  <option value="">{c("assignNobody")}</option>
                  {assignees.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </Pick>
                <div>
                  <Button type="submit">{c("assignSave")}</Button>
                </div>
              </form>
            </MarginRow>
          </section>

          <section aria-label={c("followTitle")}>
            <MarginHeading>{c("followTitle")}</MarginHeading>
            <MarginRow columnClassName="pb-6">
              {effective ? (
                <form method="post" action="/staff/inbox/action" className="grid max-w-md gap-3">
                  <input type="hidden" name="intent" value="follow" />
                  <input type="hidden" name="conversation" value={id} />
                  <TextBox label={c("followWhen")} name="when" type="datetime-local" defaultValue={toInputValue(new Date(Date.parse(thread.now) + 24 * 3600_000))} required />
                  <TextBox label={c("followNote")} name="note" maxLength={300} />
                  <div>
                    <Button type="submit" variant="primary">{c("followSave")}</Button>
                  </div>
                </form>
              ) : (
                <p className="text-mut">{c("followNeedPick")}</p>
              )}
            </MarginRow>
          </section>
        </>
      ) : null}
    </StaffFrame>
  );
}

function pendingState(p: ThreadPending, c: (k: InboxKey) => string): string {
  return `${c(STATE[p.status] as InboxKey)}`;
}
