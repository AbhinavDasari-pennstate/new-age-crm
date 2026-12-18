import { openNote } from "@newage/core/leads";
import type { ReactNode } from "react";
import { Notice } from "../../../../components/leads/notice";
import { Pick, TextArea, TextBox } from "../../../../components/leads/field";
import { RevealContact } from "../../../../components/leads/reveal-contact";
import { Button } from "../../../../components/ui/button";
import { MarginNote, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { fmtDate, fmtDay, fmtTime, lateText, toInputValue } from "../../../../lib/dates";
import { fullName, getLead, leadFollowUps, leadTimeline, listAssignees, listProgrammes, listStages, type LeadDetail, type Stage, type TimelineLine } from "../../../../lib/leads-api";
import { contactCrypto } from "../../../../lib/leads-crypto";
import { copy, doneNotice, errorNotice, reasonName, stageName, text, type CopyKey } from "../../../../lib/leads-copy";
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

const KIND_LABEL: Record<string, CopyKey> = { call: "kCall", whatsapp: "kWhatsapp", sms: "kSms", email: "kEmail", visit: "kVisit", note: "kNote" };
const OUTCOME_LABEL: Record<string, CopyKey> = { connected: "oConnected", no_answer: "oNoAnswer", wrong_number: "oWrongNumber", call_back: "oCallBack", not_interested: "oNotInterested" };

function lineTitle(l: TimelineLine, lang: Lang, stages: Stage[], assignees: Map<string, string>): string {
  const t = (k: CopyKey) => text(lang, k);
  const d = l.detail ?? {};
  const str = (k: string): string | null => (typeof d[k] === "string" ? (d[k] as string) : null);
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

function Block({ title, children, defaultOpen }: { title: string; children: ReactNode; defaultOpen?: boolean }) {
  return (
    <details open={defaultOpen} className="group rounded-na border border-line bg-paper">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 font-serif text-name font-semibold text-pri">
        {title}
        <span aria-hidden="true" className="font-sans text-small text-mut group-open:hidden">+</span>
      </summary>
      <div className="grid gap-3 px-3 pb-3">{children}</div>
    </details>
  );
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

  const [stages, timeline, followUps, assignees, programmes] = await Promise.all([
    listStages(session),
    leadTimeline(session, id),
    leadFollowUps(session, id),
    lead.can_assign ? listAssignees(session) : Promise.resolve([]),
    lead.can_edit ? listProgrammes(session) : Promise.resolve([]),
  ]);
  const names = new Map(assignees.map((a) => [a.id, a.name]));
  const lines = await Promise.all(timeline.map(async (l) => ({ l, body: await open(l.subject_id, l.body_enc) })));
  const open_ = await Promise.all(followUps.filter((f) => f.status === "open").map(async (f) => ({ f, note: await open(f.subject_id, f.note_enc) })));
  const now = new Date();
  const name = fullName(lead);
  const stage = stageName(stages, lead.stage, lang);
  const reason = reasonName(stages, lead.stage, lead.sub_reason, lang);
  const active = stages.filter((s) => s.active);
  const here = `/staff/leads/${lead.id}`;
  const tomorrow = toInputValue(new Date(now.getTime() + 24 * 3600_000));
  const merged = lead.duplicate_of !== null;

  return frame(
    <>
      <PageHeader title={name} sub={`${lead.enquiry_ref}, ${c("opened")} ${fmtDate(lead.created_at, lang)}`} hideTitleOnPhone />
      <Notice done={doneNotice(q.done, lang)} error={errorNotice(q.error, lang)} />

      {merged ? (
        <MarginRow columnClassName="py-2">
          <p role="status" className="text-lead">
            <StatusText tone="warn">{c("mergedNote")}</StatusText>{" "}
            <a href={`/staff/leads/${lead.duplicate_of}`} className="font-semibold text-pri underline underline-offset-4">{c("openMerged")}</a>
          </p>
        </MarginRow>
      ) : null}

      <MarginRow margin={<MarginNote strong={lead.enquiry_ref}>{c("opened")} {fmtDay(lead.created_at, lang)}</MarginNote>} columnClassName="pb-2">
        <dl className="flex flex-wrap gap-x-6 gap-y-1 text-body">
          {(
            [
              [c("factStage"), `${stage}${reason ? `, ${reason}` : ""}`],
              [c("factOwner"), lead.owner_name ?? c("unassignedWord")],
              [c("factTeam"), lead.team_name ?? "-"],
              [c("factSource"), lead.source ?? "-"],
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
        {lead.can_see_contact || lead.can_reveal ? (
          <div className="mt-2">
            <RevealContact
              leadId={lead.id}
              withReason={!lead.can_see_contact}
              labels={{ phone: c("revealPhone"), email: c("revealEmail"), reason: c("revealReason"), hide: c("hide"), note: c("revealNote"), errors: Object.fromEntries(["failed", "reason_short", "no_access", "not_permitted", "mfa_required", "no_value", "crypto", "bad_input", "rate_limited", "daily_limit"].map((k) => [k, errorNotice(k, lang) ?? c("errFailed")])) }}
            />
          </div>
        ) : null}
      </MarginRow>

      {lead.can_edit && !merged ? (
        <MarginRow columnClassName="grid gap-3 pt-3 pb-4 md:grid-cols-2">
          <Block title={c("logTitle")} defaultOpen>
            <form method="post" action="/staff/leads/action" className="grid gap-3">
              <input type="hidden" name="intent" value="log" />
              <input type="hidden" name="lead" value={lead.id} />
              <Pick label={c("logKind")} name="kind" defaultValue="call">
                {Object.entries(KIND_LABEL).map(([k, label]) => (
                  <option key={k} value={k}>{c(label)}</option>
                ))}
              </Pick>
              <div className="grid grid-cols-2 gap-3">
                <Pick label={c("direction")} name="direction" defaultValue="outbound">
                  <option value="outbound">{c("dOut")}</option>
                  <option value="inbound">{c("dIn")}</option>
                </Pick>
                <Pick label={c("outcome")} name="outcome" defaultValue="">
                  <option value="">-</option>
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
          </Block>

          <Block title={c("fuTitle")} defaultOpen>
            {open_.length === 0 ? <p className="text-mut">{c("fuNone")}</p> : null}
            {open_.map(({ f, note }) => {
              const late = new Date(f.due_at).getTime() < now.getTime();
              return (
                <div key={f.id} className="border-b border-line pb-3">
                  <p className="font-semibold">{note ?? c("fuTitle")}</p>
                  <p className={late ? "text-hot" : "text-ink"}>
                    {fmtDay(f.due_at, lang)}, {fmtTime(f.due_at, lang)}. {lateText(f.due_at, now, lang)}
                  </p>
                  <div className="mt-2 flex flex-wrap items-end gap-2">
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
                </div>
              );
            })}
            <form method="post" action="/staff/leads/action" className="grid gap-3">
              <input type="hidden" name="intent" value="schedule" />
              <input type="hidden" name="lead" value={lead.id} />
              <TextBox label={c("fuWhen")} name="when" type="datetime-local" defaultValue={tomorrow} required />
              <TextBox label={c("fuNote")} name="note" maxLength={300} />
              <div>
                <Button type="submit">{c("fuSave")}</Button>
              </div>
            </form>
          </Block>

          <Block title={c("stageTitle")}>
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
                <Button type="submit">{c("stageSave")}</Button>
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
          </Block>

          <Block title={c("detailsTitle")}>
            <form method="post" action="/staff/leads/action" className="grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="intent" value="details" />
              <input type="hidden" name="lead" value={lead.id} />
              <TextBox label={c("firstName")} name="first_name" defaultValue={lead.first_name ?? ""} required maxLength={80} />
              <TextBox label={c("lastName")} name="last_name" defaultValue={lead.last_name ?? ""} maxLength={80} />
              <TextBox label={c("stateField")} name="state" defaultValue={lead.state ?? ""} maxLength={60} />
              <TextBox label={c("cityField")} name="city" defaultValue={lead.city ?? ""} maxLength={60} />
              <TextBox label={c("sourceField")} name="source" defaultValue={lead.source ?? ""} maxLength={40} />
              <Pick label={c("programmeField")} name="programme" defaultValue={lead.programmes[0]?.id ?? ""}>
                <option value="">{c("none")}</option>
                {programmes.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </Pick>
              <div className="sm:col-span-2">
                <Button type="submit">{c("detailsSave")}</Button>
              </div>
            </form>
            <form method="post" action="/staff/leads/action" className="grid gap-3 border-t border-line pt-3 sm:grid-cols-2">
              <input type="hidden" name="intent" value="contact" />
              <input type="hidden" name="lead" value={lead.id} />
              <p className="text-small font-semibold sm:col-span-2">{c("contactChange")}</p>
              <TextBox label={c("phone")} name="phone" type="tel" inputMode="numeric" autoComplete="off" />
              <TextBox label={c("email")} name="email" type="email" autoComplete="off" />
              <p className="text-note text-mut sm:col-span-2">{c("contactChangeHint")}</p>
              <div className="sm:col-span-2">
                <Button type="submit">{c("contactSave")}</Button>
              </div>
            </form>
          </Block>
        </MarginRow>
      ) : null}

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
            const newDay = !prev || fmtDay(prev.occurred_at, lang) !== fmtDay(l.occurred_at, lang);
            return (
              <li key={l.id}>
                <MarginRow
                  margin={
                    <MarginNote strong={newDay ? fmtDay(l.occurred_at, lang) : undefined}>
                      <span className="block">{fmtTime(l.occurred_at, lang)}</span>
                    </MarginNote>
                  }
                  columnClassName="border-t border-line py-2.5"
                >
                  <p className="font-semibold">
                    {lineTitle(l, lang, stages, names)}
                    {l.subject_id !== lead.id ? <span className="ml-2 text-note font-normal text-mut">{c("tlMergedFrom")}</span> : null}
                  </p>
                  {body ? <p className="whitespace-pre-wrap text-mut">{body}</p> : null}
                  <p className="text-note text-mut">{l.actor_kind === "system" ? c("tlSystem") : l.actor_name ? `${c("tlBy")} ${l.actor_name}` : ""}</p>
                </MarginRow>
              </li>
            );
          })}
        </ul>
      )}
    </>,
    name,
  );
}
