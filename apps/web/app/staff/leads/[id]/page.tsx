import { fromPgBytea } from "@newage/core/crypto";
import { openNote } from "@newage/core/leads";
import { fieldNames, messagingOn, previewBody } from "@newage/core/messaging";
import type { ReactNode } from "react";
import { Notice } from "../../../../components/leads/notice";
import { Pick, TextArea, TextBox } from "../../../../components/leads/field";
import { LeadActions, type Panel } from "../../../../components/leads/lead-actions";
import { Button } from "../../../../components/ui/button";
import { Icon } from "../../../../components/ui/icon";
import { MarginNote, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { mayReadSupport } from "../../../../lib/applications";
import { apps } from "../../../../lib/applications-copy";
import { cn } from "../../../../lib/cn";
import { fmtDate, fmtDM, fmtTime, lateText, toInputValue } from "../../../../lib/dates";
import { fullName, getLead, leadFollowUps, leadTimeline, listAssignees, listProgrammes, listStages, type LeadDetail, type Stage, type TimelineLine } from "../../../../lib/leads-api";
import { leadSends, listTemplates, type LeadSend, type Template } from "../../../../lib/messaging-api";
import { contactCrypto } from "../../../../lib/leads-crypto";
import { copy, doneNotice, errorNotice, fill, reasonName, sourceName, sourceOptions, stageName, text, type CopyKey } from "../../../../lib/leads-copy";
import type { Lang } from "../../../../lib/messages";
import { api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A note, opened with the id of the lead it was written under. A line that cannot be opened (no key on this server) says so
// by showing nothing but its title.
async function open(subject: string, bytea: string | null): Promise<string | null> {
  if (!bytea) return null;
  try {
    return await openNote((await contactCrypto()).env, subject, bytea);
  } catch {
    return null;
  }
}

// A message line is bound to its conversation (or its profile), under its own field name, so a note cannot be opened as a message.
async function openMessage(subject: string, bytea: string | null): Promise<string | null> {
  if (!bytea) return null;
  try {
    return await (await contactCrypto()).env.decrypt(fromPgBytea(bytea), { field: fieldNames.body, subjectId: subject });
  } catch {
    return null;
  }
}

const MESSAGE_KINDS = ["sms", "whatsapp", "email"];
// A sent or received message, not a call someone logged by hand: the system wrote it (a received one) or it carries a delivery state (a sent one).
const isMessage = (l: TimelineLine): boolean => MESSAGE_KINDS.includes(l.kind) && (l.delivery_status !== null || l.actor_kind === "system");
const MESSAGE_TITLE: Record<string, [CopyKey, CopyKey]> = { sms: ["tlSmsOut", "tlSmsIn"], whatsapp: ["tlWaOut", "tlWaIn"], email: ["tlMailOut", "tlMailIn"] };
const WHY: Record<string, CopyKey> = {
  no_opt_in: "whyNoOptIn", no_opt_in_for_number: "whyNoOptInNumber", withdrawn: "whyWithdrawn", minor_marketing: "whyMinor", marketing_blocked: "whyMarketing", template_unregistered: "whyUnregistered",
  contact_changed: "whyContact", no_contact: "whyContact", template_unavailable: "whyGone", lead_unavailable: "whyGone", dnd: "whyDnd",
  dnd_not_configured: "whyDndMissing", dnd_unavailable: "whyDndMissing", no_provider: "whyNoProvider", dlt_rejected: "whyRejected",
};
const MESSAGE_FAIL: Record<string, CopyKey> = { sms: "tlSmsFail", whatsapp: "tlWaFail", email: "tlMailFail" };

// A message that did not reach the person says so first, then why, then what to do: the person reading the page is deciding whether to call.
// One that may have reached them (the worker never heard back) says that instead, and what to do, in one line: it is not "not delivered".
function notDelivered(channel: string, template: string | null, code: string | null, lang: Lang): string {
  const t = (k: CopyKey) => text(lang, k);
  const named = template ? `, ${template}` : "";
  if (code === "lease_expired") return fill(t("tlMaybeGone"), { channel: t(CHANNEL_WORD[channel] ?? "kSms"), template: named });
  return `${t(MESSAGE_FAIL[channel] ?? "tlSmsFail")}${named}: ${t(WHY[code ?? ""] ?? "whyOther")}. ${t("callInstead")}`;
}
const SEND_STATE: Record<string, CopyKey> = { queued: "stQueued", sending: "stSending", failed: "stFailed", cancelled: "stCancelled" };
const CHANNEL_WORD: Record<string, CopyKey> = { sms: "kSms", whatsapp: "kWhatsapp", email: "kEmail" };
const DELIVERY: Record<string, CopyKey> = { queued: "stQueued", sent: "stSent", delivered: "stDelivered", read: "stRead", failed: "stFailed" };

const KIND_LABEL: Record<string, CopyKey> = { call: "kCall", whatsapp: "kWhatsapp", sms: "kSms", email: "kEmail", visit: "kVisit", note: "kNote" };
const OUTCOME_LABEL: Record<string, CopyKey> = { connected: "oConnected", no_answer: "oNoAnswer", wrong_number: "oWrongNumber", call_back: "oCallBack", not_interested: "oNotInterested" };

function lineTitle(l: TimelineLine, lang: Lang, stages: Stage[], assignees: Map<string, string>): string {
  const t = (k: CopyKey) => text(lang, k);
  const d = l.detail ?? {};
  const str = (k: string): string | null => (typeof d[k] === "string" ? (d[k] as string) : null);
  if (isMessage(l)) {
    if (l.direction !== "inbound" && l.delivery_status === "failed") return notDelivered(l.kind, l.template_name, l.failure_code, lang);
    const [out, inn] = MESSAGE_TITLE[l.kind] as [CopyKey, CopyKey];
    const parts = [t(l.direction === "inbound" ? inn : out)];
    if (l.template_name) parts.push(l.template_name);
    if (l.delivery_status && DELIVERY[l.delivery_status]) parts.push(t(DELIVERY[l.delivery_status] as CopyKey));
    return parts.join(", ");
  }
  switch (l.kind) {
    case "stage_change": {
      const to = str("to");
      const reason = to ? reasonName(stages, to, str("sub_reason"), lang) : null;
      const from = str("from");
      return `${t("tlMoved")} ${to ? stageName(stages, to, lang) : "-"}${reason ? `, ${reason}` : ""}${from ? ` (${t("tlFrom")} ${stageName(stages, from, lang)})` : ""}`;
    }
    case "assignment": {
      const to = str("to");
      const name = to ? assignees.get(to) : undefined;
      return l.actor_kind === "system" ? `${t("tlAssignedRules")}${name ? `: ${name}` : ""}` : `${t("tlAssignedTo")} ${name ?? ""}`.trim();
    }
    case "merge":
      return `${t("tlMerge")}${str("merged_ref") ? ` (${str("merged_ref")})` : ""}`;
    case "created":
      return t("tlCreated");
    case "follow_up": {
      const s = str("state");
      // The reminder job's line: an application left unfinished.
      if (str("reason") === "draft_left") return t("tlDraftTask");
      return s === "done" ? t("tlFollowDone") : s === "rescheduled" ? t("tlFollowMoved") : t("tlFollowScheduled");
    }
    default: {
      const kind = KIND_LABEL[l.kind] ? t(KIND_LABEL[l.kind] as CopyKey) : l.kind;
      const parts = [kind];
      if (l.outcome && OUTCOME_LABEL[l.outcome]) parts.push(t(OUTCOME_LABEL[l.outcome] as CopyKey));
      if (l.duration_seconds) parts.push(`${Math.max(1, Math.round(l.duration_seconds / 60))} ${t("minutes").toLowerCase()}`);
      return parts.join(", ");
    }
  }
}

export default async function LeadRecord({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const c = copy(lang);
  const { id } = await params;
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const lead: LeadDetail | null = UUID.test(id) ? await getLead(session, id) : null;
  const frame = (children: ReactNode, title = c("leadsTitle")) => (
    <StaffFrame session={session} roles={roles} current="/staff/leads" title={title}>
      {children}
    </StaffFrame>
  );

  if (!lead) {
    return frame(
      <>
        <PageHeader title={c("leadsTitle")} sub={c("notFound")} hideTitleOnPhone />
        <MarginRow columnClassName="pt-3">
          <Button variant="quiet" asChild>
            <a href="/staff/leads">{c("backToLeads")}</a>
          </Button>
        </MarginRow>
      </>,
    );
  }

  const [stages, timeline, followUps, assignees, programmes, templates, sends, support] = await Promise.all([
    listStages(session),
    leadTimeline(session, id),
    leadFollowUps(session, id),
    lead.can_assign ? listAssignees(session) : Promise.resolve([]),
    lead.can_edit ? listProgrammes(session) : Promise.resolve([]),
    lead.can_edit ? listTemplates(session) : Promise.resolve([] as Template[]),
    lead.can_edit ? leadSends(session, id) : Promise.resolve([] as LeadSend[]),
    // Every call is written to the audit log, so only the roles that can be told ask.
    mayReadSupport(roles) ? api<{ needs_support?: boolean }>(session, "accessibility_support", { p_lead_id: id }).catch(() => null) : null,
  ]);
  const names = new Map(assignees.map((a) => [a.id, a.name]));
  // What is still on its way or was stopped; what went out is on the Register.
  const pending = sends.filter((s) => s.status !== "sent").slice(0, 10);
  const lines = await Promise.all(timeline.map(async (l) => ({ l, body: isMessage(l) ? await openMessage(l.subject_id, l.body_enc) : await open(l.subject_id, l.body_enc) })));
  const open_ = await Promise.all(followUps.filter((f) => f.status === "open").map(async (f) => ({ f, note: await open(f.subject_id, f.note_enc) })));
  const now = new Date();
  const name = fullName(lead);
  const stage = stageName(stages, lead.stage, lang);
  const reason = reasonName(stages, lead.stage, lead.sub_reason, lang);
  const active = stages.filter((s) => s.active);
  const here = `/staff/leads/${lead.id}`;
  const tomorrow = toInputValue(new Date(now.getTime() + 24 * 3600_000));
  const merged = lead.duplicate_of !== null;

  const sectionPad = "pr-[var(--col-pr)] max-lg:pl-[calc(var(--mw)+var(--col-pl))] lg:pl-0";
  const canAct = lead.can_edit && !merged;
  // Whoever could call or reveal still sees that the person said no: a line with the date, where the buttons were.
  const mayReach = lead.can_see_contact || lead.can_reveal;
  const callsOff = mayReach && lead.contact_withdrawn_at ? fill(c("callsOff"), { date: fmtDate(lead.contact_withdrawn_at, lang) }) : null;
  const canReveal = mayReach && !callsOff;
  // The strip is the way forward: the closed stage (Not pursuing, Lost) is where a lead leaves it, not a step on it.
  const steps = active.filter((s) => s.kind !== "closed");
  const stageIndex = steps.findIndex((s) => s.code === lead.stage);

  const logForm = (
    <form id="outcome" method="post" action="/staff/leads/action" className="grid scroll-mt-20 gap-3">
      <input type="hidden" name="intent" value="log" />
      <input type="hidden" name="lead" value={lead.id} />
      <Pick label={c("logKind")} name="kind" defaultValue="call">
        {Object.entries(KIND_LABEL).map(([k, label]) => (
          <option key={k} value={k}>{c(label)}</option>
        ))}
      </Pick>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Pick label={c("direction")} name="direction" defaultValue="outbound">
          <option value="outbound">{c("dOut")}</option>
          <option value="inbound">{c("dIn")}</option>
        </Pick>
        <Pick label={c("outcome")} name="outcome" defaultValue="">
          <option value="">{c("outcomeNone")}</option>
          {Object.entries(OUTCOME_LABEL).map(([k, label]) => (
            <option key={k} value={k}>{c(label)}</option>
          ))}
        </Pick>
      </div>
      <TextBox label={c("minutes")} name="minutes" type="number" min={0} max={600} inputMode="numeric" className="w-32" />
      <TextArea label={c("noteField")} hint={c("noteHint")} name="note" maxLength={2000} />
      <div>
        <Button type="submit" variant="primary">{c("logSave")}</Button>
      </div>
    </form>
  );

  const scheduleForm = (
    <form method="post" action="/staff/leads/action" className="grid gap-3">
      <input type="hidden" name="intent" value="schedule" />
      <input type="hidden" name="lead" value={lead.id} />
      <TextBox label={c("fuWhen")} name="when" type="datetime-local" defaultValue={tomorrow} required />
      <TextBox label={c("fuNote")} name="note" maxLength={300} />
      <div>
        <Button type="submit" variant="primary">{c("fuSave")}</Button>
      </div>
    </form>
  );

  const stageForms = (
    <div className="grid gap-4">
      <form method="post" action="/staff/leads/action" className="grid gap-3">
        <input type="hidden" name="intent" value="stage" />
        <input type="hidden" name="lead" value={lead.id} />
        <Pick label={c("moveTo")} name="stage" defaultValue={lead.stage}>
          {active.map((s) => (
            <option key={s.code} value={s.code}>{lang === "hi" ? s.name_hi : s.name_en}</option>
          ))}
        </Pick>
        <Pick label={c("reason")} name="sub_reason" defaultValue="">
          <option value="">{c("chooseReason")}</option>
          {active.filter((s) => s.sub_reasons.length > 0).map((s) => (
            <optgroup key={s.code} label={lang === "hi" ? s.name_hi : s.name_en}>
              {s.sub_reasons.map((r) => (
                <option key={r.code} value={r.code}>{lang === "hi" ? r.name_hi : r.name_en}</option>
              ))}
            </optgroup>
          ))}
        </Pick>
        <div>
          <Button type="submit" variant="primary">{c("stageSave")}</Button>
        </div>
      </form>
      {lead.can_assign ? (
        <form method="post" action="/staff/leads/action" className="grid gap-3 border-t border-line pt-3">
          <input type="hidden" name="intent" value="assign" />
          <input type="hidden" name="lead" value={lead.id} />
          <Pick label={c("ownerTitle")} name="owner" defaultValue={lead.owner_id ?? ""}>
            <option value="">{c("choosePerson")}</option>
            {assignees.map((a) => (
              <option key={a.id} value={a.id}>{a.name} ({a.team_name})</option>
            ))}
          </Pick>
          <div>
            <Button type="submit">{c("ownerSave")}</Button>
          </div>
        </form>
      ) : null}
    </div>
  );

  // Only templates a provider would accept, and not the two the system sends by itself. Each opens its own small form: the number of
  // values differs by template, and a plain form needs no script.
  const ready = templates.filter((t) => t.active && t.registered && t.system_use === null);
  // Nothing goes out until a provider is configured: the panel says so and offers nothing, rather than a queue that never empties.
  const sendingOn = messagingOn(process.env as Record<string, string | undefined>);
  const sendForm = !sendingOn ? (
    <p className="text-lead">{c("sendOff")}</p>
  ) : (
    <div className="grid gap-3">
      <p className="text-note text-mut">{c("sendHint")}</p>
      {ready.length === 0 ? <p className="text-mut">{c("sendNone")}</p> : null}
      {ready.map((t) => (
        <details key={t.id} className="group border-t border-line">
          <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-3 py-1">
            <span className="font-semibold">{t.name}</span>
            <span className="text-note text-mut">{c(CHANNEL_WORD[t.channel] as CopyKey)}, {c(t.language === "hi" ? "tplHindi" : "tplEnglish")}</span>
            <Icon name="chevron" className="ml-auto text-mut transition-transform group-open:rotate-90" />
          </summary>
          <form method="post" action="/staff/leads/action" className="grid gap-3 pb-2">
            <input type="hidden" name="intent" value="send" />
            <input type="hidden" name="lead" value={lead.id} />
            <input type="hidden" name="template" value={t.id} />
            <p className="whitespace-pre-wrap text-mut" lang={t.language}>{previewBody(t, lead.enquiry_ref)}</p>
            {t.variable_count > 0 ? <p className="text-note text-mut">{c("sendPreview")}</p> : null}
            {Array.from({ length: t.variable_count }, (_, i) => (
              <TextBox key={i} label={fill(c("sendValue"), { n: i + 1 })} name={`v${i + 1}`} required maxLength={200} autoComplete="off" />
            ))}
            <div>
              <Button type="submit" variant="primary">{c("sendGo")}</Button>
            </div>
          </form>
        </details>
      ))}
    </div>
  );

  const panels: Panel[] = canAct
    ? [
        { id: "send", label: c("actSend"), body: sendForm },
        { id: "log", label: c("actLog"), body: logForm },
        { id: "schedule", label: c("actSchedule"), body: scheduleForm },
        { id: "stage", label: c("actStage"), body: stageForms },
      ]
    : [];

  return frame(
    <>
      <PageHeader title={name} sub={lead.enquiry_ref} margin={<MarginNote strong={fmtDM(lead.created_at, lang)}>{c("opened")}</MarginNote>} hideTitleOnPhone />
      <Notice done={doneNotice(q.done, lang)} error={errorNotice(q.error, lang)} />

      {merged ? (
        <MarginRow columnClassName="py-2">
          <p role="status" className="text-lead">
            <StatusText tone="warn">{c("mergedNote")}</StatusText>{" "}
            <a href={`/staff/leads/${lead.duplicate_of}`} className="font-semibold text-pri underline underline-offset-4">{c("openMerged")}</a>
          </p>
        </MarginRow>
      ) : null}

      <MarginRow columnClassName="pb-2">
        <dl className="flex flex-wrap gap-x-6 gap-y-1 text-body">
          {(
            [
              [c("factStage"), `${stage}${reason ? `, ${reason}` : ""}`],
              [c("factOwner"), lead.owner_name ?? c("unassignedWord")],
              [c("factTeam"), lead.team_name ?? "-"],
              [c("factSource"), sourceName(lead.source, lang)],
              [c("factProgramme"), lead.programmes.map((p) => p.name).join(", ") || "-"],
              [c("factWhere"), [lead.city, lead.state].filter(Boolean).join(", ") || "-"],
              [c("factAge"), lead.adult ? c("adult") : "-"],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="flex gap-1.5">
              <dt className="text-mut">{k}</dt>
              <dd className="font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-1 text-body">
          <span className="font-semibold">{lead.phone_masked ?? "-"}</span>
          {lead.email_masked ? <span className="ml-3 font-semibold">{lead.email_masked}</span> : null}
          <span className="ml-3 text-mut">{lead.verified ? c("verifiedPhone") : c("notVerified")}</span>
        </p>
        {support?.needs_support ? <p className="mt-1 text-body font-semibold">{apps(lang)("needsSupport")}</p> : null}
      </MarginRow>

      {canReveal || callsOff || panels.length > 0 ? (
        <MarginRow columnClassName="pt-1 pb-3">
          <LeadActions
            leadId={lead.id}
            canReveal={canReveal}
            withdrawnLine={callsOff}
            hasEmail={Boolean(lead.email_masked)}
            withReason={!lead.can_see_contact}
            panels={panels}
            labels={{
              reveal: c("actReveal"), whatsapp: c("actWhatsapp"), email: c("actEmail"), call: c("actCall"), reason: c("revealReason"), confirm: c("revealGo"), cancel: c("revealCancel"), hide: c("hide"), note: c("revealNote"),
              errors: Object.fromEntries(["failed", "reason_short", "has_aadhaar", "no_access", "not_permitted", "mfa_required", "no_value", "contact_withdrawn", "crypto", "bad_input", "rate_limited", "daily_limit"].map((k) => [k, errorNotice(k, lang) ?? c("errFailed")])),
            }}
          />
        </MarginRow>
      ) : null}

      {stageIndex >= 0 ? (
        <MarginRow margin={<MarginNote strong={fill(c("stageOf"), { n: stageIndex + 1, m: steps.length })} short={fill(c("stageOfShort"), { n: stageIndex + 1, m: steps.length })} />} marginClassName="pt-2.5" columnClassName="pb-3">
          <ol aria-label={c("stageStrip")} className="flex flex-wrap gap-y-2">
            {steps.map((s, i) => (
              <li
                key={s.code}
                aria-current={i === stageIndex ? "step" : undefined}
                className={cn("min-w-[4.5rem] flex-1 border-t-2 pt-1.5 pr-2 text-small sm:pr-3", i <= stageIndex ? "border-pri" : "border-line", i === stageIndex ? "font-semibold text-ink" : i < stageIndex ? "text-ink" : "text-mut")}
              >
                {lang === "hi" ? s.name_hi : s.name_en}
              </li>
            ))}
          </ol>
        </MarginRow>
      ) : null}

      <div className="flex flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:grid-rows-[auto_1fr]">
        <div className="order-2 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:pr-8">
          <MarginRow columnClassName="pt-2">
            <h2 className="flex items-baseline gap-2 border-t border-line pt-3 font-serif text-section font-semibold text-pri">
              {c("register")}
              <span className="font-sans text-small font-normal text-mut">{c("registerSub")}</span>
            </h2>
          </MarginRow>
          {lines.length === 0 ? (
            <MarginRow columnClassName="pb-4">
              <p className="text-mut">{c("nothingYet")}</p>
            </MarginRow>
          ) : (
            <ul>
              {lines.map(({ l, body }, i) => {
                const prev = lines[i - 1]?.l;
                const newDay = !prev || fmtDM(prev.occurred_at, lang) !== fmtDM(l.occurred_at, lang);
                return (
                  <li key={l.id}>
                    <MarginRow
                      margin={
                        <MarginNote strong={newDay ? fmtDM(l.occurred_at, lang) : undefined}>
                          <span className="block">{fmtTime(l.occurred_at, lang)}</span>
                        </MarginNote>
                      }
                    >
                      {/* The rule belongs to the text, not the whole column: it starts where the words start, as in the approved frame. */}
                      <div className="border-t border-line py-2.5">
                        <p className="font-semibold">
                          {lineTitle(l, lang, stages, names)}
                          {l.subject_id !== lead.id ? <span className="ml-2 text-note font-normal text-mut">{c("tlMergedFrom")}</span> : null}
                        </p>
                        {body ? <p className="whitespace-pre-wrap text-mut">{body}</p> : null}
                        <p className="text-note text-mut">{l.actor_kind === "system" ? c("tlSystem") : l.actor_name ? `${c("tlBy")} ${l.actor_name}` : ""}</p>
                      </div>
                    </MarginRow>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* On a phone the open follow-ups come before the Register, and the details after it. From lg up they stand in a column on the right. */}
        <section aria-label={c("fuTitle")} className={cn("order-1 pt-2 lg:col-start-2 lg:row-start-1 lg:self-start", sectionPad)}>
          <div className="border-t border-line pt-3 pb-3">
            <h2 className="font-serif text-section font-semibold text-pri">{c("fuTitle")}</h2>
            {open_.length === 0 ? <p className="mt-1 text-mut">{c("fuNone")}</p> : null}
            {open_.map(({ f, note }) => {
              const late = new Date(f.due_at).getTime() < now.getTime();
              return (
                <div key={f.id} className="mt-2 pb-2">
                  <p className="font-semibold">{note ?? c("fuTitle")}</p>
                  <p className={late ? "text-hot" : "text-ink"}>
                    {fmtDM(f.due_at, lang)}, {fmtTime(f.due_at, lang)}, {lateText(f.due_at, now, lang)}
                  </p>
                  {canAct ? (
                    <div className="mt-1 flex flex-wrap items-end gap-2">
                      <form method="post" action="/staff/follow-ups/action">
                        <input type="hidden" name="task" value={f.id} />
                        <input type="hidden" name="back" value={here} />
                        <Button type="submit" name="intent" value="done" variant="primary">{c("fuDone")}</Button>
                      </form>
                      <form method="post" action="/staff/follow-ups/action">
                        <input type="hidden" name="task" value={f.id} />
                        <input type="hidden" name="back" value={here} />
                        <input type="hidden" name="was" value={f.due_at} />
                        <input type="hidden" name="days" value="1" />
                        <Button type="submit" name="intent" value="move">{c("fuTomorrow")}</Button>
                      </form>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
          {pending.length > 0 ? (
            <div className="border-t border-line pt-3 pb-3">
              <h2 className="font-serif text-section font-semibold text-pri">{c("sendsTitle")}</h2>
              <ul>
                {pending.map((s) => (
                  <li key={s.id} className="mt-2">
                    {s.status === "failed" ? (
                      <>
                        <p className="font-semibold">{notDelivered(s.channel, s.template_name, s.cancel_code, lang)}</p>
                        <p className="text-note text-mut">{fmtDM(s.created_at, lang)} {fmtTime(s.created_at, lang)}</p>
                      </>
                    ) : (
                      <>
                        <p className="font-semibold">{s.template_name ?? c(CHANNEL_WORD[s.channel] ?? "kNote")}</p>
                        <p className="text-note text-mut">
                          {c(SEND_STATE[s.status] as CopyKey)}
                          {s.cancel_code ? `, ${c(WHY[s.cancel_code] ?? "whyOther")}` : ""}, {fmtDM(s.created_at, lang)} {fmtTime(s.created_at, lang)}
                        </p>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>

        {canAct ? (
          <section aria-label={c("detailsTitle")} className={cn("order-3 pt-1 pb-6 lg:col-start-2 lg:row-start-2 lg:self-start", sectionPad)}>
            <details className="group border-t border-line">
              <summary className="flex min-h-11 cursor-pointer list-none items-baseline justify-between pt-3 pb-2">
                <h2 className="font-serif text-section font-semibold text-pri">{c("detailsTitle")}</h2>
                <span className="text-small font-semibold text-pri underline underline-offset-4 group-open:hidden">{c("detailsEdit")}</span>
              </summary>
              <div className="grid gap-4 pb-2">
                <form method="post" action="/staff/leads/action" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
                  <input type="hidden" name="intent" value="details" />
                  <input type="hidden" name="lead" value={lead.id} />
                  {lead.programmes.map((p) => (
                    <input key={p.id} type="hidden" name="had" value={p.id} />
                  ))}
                  <TextBox label={c("firstName")} name="first_name" defaultValue={lead.first_name ?? ""} required maxLength={80} />
                  <TextBox label={c("lastName")} name="last_name" defaultValue={lead.last_name ?? ""} maxLength={80} />
                  <TextBox label={c("stateField")} name="state" defaultValue={lead.state ?? ""} maxLength={60} />
                  <TextBox label={c("cityField")} name="city" defaultValue={lead.city ?? ""} maxLength={60} />
                  <Pick label={c("sourceField")} name="source" defaultValue={lead.source ?? ""}>
                    {lead.source ? null : <option value="">-</option>}
                    {sourceOptions(lang, { current: lead.source }).map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </Pick>
                  <fieldset className="sm:col-span-2 lg:col-span-1">
                    <legend className="mb-1 text-small font-semibold">{c("programmesField")}</legend>
                    <div className="grid gap-x-4 sm:grid-cols-2 lg:grid-cols-1">
                      {programmes.map((p) => (
                        <label key={p.id} className="flex min-h-11 items-center gap-2 text-body">
                          <input type="checkbox" name="programme" value={p.id} defaultChecked={lead.programmes.some((x) => x.id === p.id)} className="size-5" />
                          {p.name}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <div className="sm:col-span-2 lg:col-span-1">
                    <Button type="submit">{c("detailsSave")}</Button>
                  </div>
                </form>
                <form method="post" action="/staff/leads/action" className="grid gap-3 border-t border-line pt-3 sm:grid-cols-2 lg:grid-cols-1">
                  <input type="hidden" name="intent" value="contact" />
                  <input type="hidden" name="lead" value={lead.id} />
                  <p className="text-small font-semibold sm:col-span-2 lg:col-span-1">{c("contactChange")}</p>
                  <TextBox label={c("phone")} name="phone" type="tel" inputMode="numeric" autoComplete="off" />
                  <TextBox label={c("email")} name="email" type="email" autoComplete="off" />
                  <p className="text-note text-mut sm:col-span-2 lg:col-span-1">{c("contactChangeHint")}</p>
                  <div className="sm:col-span-2 lg:col-span-1">
                    <Button type="submit">{c("contactSave")}</Button>
                  </div>
                </form>
              </div>
            </details>
          </section>
        ) : null}
      </div>
    </>,
    name,
  );
}
