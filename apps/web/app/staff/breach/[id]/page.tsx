import { formatElapsed, minutesLeft, NOTICE_KEYS, type Clock } from "@newage/core/breach";
import { notFound } from "next/navigation";
import { BreachNext } from "../../../../components/breach-next";
import { Notice } from "../../../../components/leads/notice";
import { Pick, TextArea, TextBox } from "../../../../components/leads/field";
import { Button } from "../../../../components/ui/button";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { fmtCount } from "../../../../lib/count";
import { getBreach, type BreachDetail } from "../../../../lib/breach-api";
import { ccopy, cfill, className, clockName, complianceDone, complianceError, ctext, itemName, ruleName, skipName, stateName, statusName, viaName } from "../../../../lib/compliance-copy";
import { fmtDM, fmtTime } from "../../../../lib/dates";
import type { Lang } from "../../../../lib/messages";
import { api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
type Search = { done?: string; error?: string; told?: string; email?: string; sms?: string; portal?: string; wait?: string; skipped?: string };
const num = (v: string | undefined): number => (v && /^\d{1,7}$/.test(v) ? Number(v) : 0);

// One clock, as a row: the margin holds the deadline and the elapsed time; the column says in words where it stands. Overdue is amber words, never a red page.
function ClockRow({ c, id, lang, now, frozen, hours }: { c: Clock; id: string; lang: Lang; now: Date; frozen: boolean; hours: number }) {
  const t = ccopy(lang);
  const left = minutesLeft(c, now);
  const tone = c.state === "overdue" ? "warn" : c.state === "sent_on_time" || c.state === "sent" ? "ok" : c.state === "sent_late" ? "warn" : "plain";
  return (
    <li data-testid="clock">
      <MarginRow
        margin={c.due_at ? <MarginNote strong={fmtDM(c.due_at, lang)} short={fmtDM(c.due_at, lang)}>{fmtTime(c.due_at, lang)}</MarginNote> : <MarginNote strong={t("mWithoutDelay")} />}
        columnClassName="border-t border-line py-3"
      >
        <p className="font-semibold">{clockName(c.to, lang)}</p>
        <p className="text-small text-mut">{ruleName(c.rule, lang, hours)}</p>
        <p className="text-body">
          <StatusText tone={tone}>{stateName(c.state, lang)}</StatusText>
          {c.sent_at
            ? <span className="text-mut">. {cfill(t("sentAfter"), { when: `${fmtDM(c.sent_at, lang)}, ${fmtTime(c.sent_at, lang)}`, span: formatElapsed(c.minutes_to_send ?? 0, lang, true) })}</span>
            : left !== null
              ? <span className="text-mut">. {left >= 0 ? cfill(t("leftSpan"), { span: formatElapsed(left, lang) }) : cfill(t("lateSpan"), { span: formatElapsed(-left, lang) })}</span>
              : <span className="text-mut">. {cfill(t("sinceSpan"), { span: formatElapsed(c.elapsed_minutes, lang) })}</span>}
        </p>
        {c.sent_at || frozen ? null : (
          <details className="mt-1">
            <summary className="inline-flex min-h-11 cursor-pointer items-center text-body font-semibold text-pri underline underline-offset-4">{t("recTitle")}</summary>
          <form method="post" action="/staff/breach/action" className="mt-1 grid max-w-md gap-2">
            <input type="hidden" name="intent" value="record" />
            <input type="hidden" name="breach" value={id} />
            <input type="hidden" name="recipient" value={c.to} />
            <TextBox name="when" type="datetime-local" label={t("recAt")} />
            <Pick name="via" label={t("recVia")} defaultValue={c.to === "cert_in" || c.to.startsWith("board") ? "filing" : "email"}>
              {(["email", "phone", "filing"] as const).map((v) => <option key={v} value={v}>{viaName(v, lang)}</option>)}
            </Pick>
            <TextBox name="note" maxLength={500} label={t("recNote")} />
            <div><Button variant="secondary" type="submit" aria-label={`${t("recBtn")}: ${clockName(c.to, lang)}`}>{t("recBtn")}</Button></div>
          </form>
          </details>
        )}
      </MarginRow>
    </li>
  );
}

function Sends({ d, lang, q }: { d: BreachDetail; lang: Lang; q: Search }) {
  const t = ccopy(lang);
  const totals = { queued: 0, sent: 0, waiting: 0, failed: 0 };
  for (const ch of Object.values(d.sends.by_channel)) {
    totals.queued += ch.queued ?? 0;
    totals.sent += (ch.sent ?? 0) + (ch.delivered ?? 0) + (ch.read ?? 0);
    totals.waiting += (ch.scheduled ?? 0) + (ch.sending ?? 0);
    totals.failed += (ch.failed ?? 0) + (ch.cancelled ?? 0);
  }
  const notSent = Object.entries(d.sends.not_sent).map(([code, n]) => `${skipName(code, lang)} (${fmtCount(n)})`).join(", ");
  return (
    <>
      {q.told !== undefined ? <p className="text-body">{cfill(t("sendTold"), { told: fmtCount(num(q.told)), email: fmtCount(num(q.email)), sms: fmtCount(num(q.sms)), portal: fmtCount(num(q.portal)), skipped: fmtCount(num(q.skipped)) })}</p> : null}
      {num(q.wait) > 0 ? <p className="text-body"><StatusText tone="warn">{cfill(t("sendWait"), { n: fmtCount(num(q.wait)) })}</StatusText></p> : null}
      {Object.keys(d.sends.by_channel).length > 0 ? <p className="text-small text-mut">{cfill(t("sendStats"), { queued: fmtCount(totals.queued), sent: fmtCount(totals.sent), waiting: fmtCount(totals.waiting), failed: fmtCount(totals.failed) })}</p> : null}
      {notSent ? <p className="text-small text-mut">{cfill(t("sendSkipped"), { list: notSent })}</p> : null}
    </>
  );
}

export default async function BreachPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = ccopy(lang);
  const { id } = await params;
  const q = await searchParams;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) notFound();
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const d = await getBreach(session, id);
  const now = new Date();
  const header = (
    <>
      <Notice done={complianceDone(q.done, lang)} error={complianceError(q.error, lang)} />
    </>
  );
  if (!d) {
    return (
      <StaffFrame session={session} roles={roles} current="/staff/breach" title={t("pageTitle")}>
        <PageHeader title={t("pageTitle")} hideTitleOnPhone actions={<Button variant="quiet" asChild><a href="/staff/breach">{t("back")}</a></Button>} />
        {header}
        <MarginRow columnClassName="pt-3"><p role="status" className="text-lead"><StatusText tone="warn">{ctext(lang, "errNotFound")}</StatusText></p></MarginRow>
      </StaffFrame>
    );
  }
  const b = d.breach;
  const items = b.notice_items;
  const told = d.affected.notified > 0 || d.notifications.some((n) => n.to === "principals");
  const closed = b.status === "closed";
  const classList = b.data_classes.map((c) => className(c, lang)).join(", ");

  return (
    <StaffFrame session={session} roles={roles} current="/staff/breach" title={b.reference}>
      <PageHeader
        title={b.reference}
        sub={cfill(t("noticedAt"), { when: `${fmtDM(b.noticed_at, lang)}, ${fmtTime(b.noticed_at, lang)}` })}
        hideTitleOnPhone
        actions={<Button variant="quiet" asChild><a href="/staff/breach">{t("back")}</a></Button>}
      />
      {header}
      {b.is_drill || (!closed && b.clocks.length > 0) ? (
        <MarginRow margin={b.is_drill ? <MarginNote strong={t("drillWord")} /> : undefined} columnClassName="pb-1">
          {closed ? null : <BreachNext clocks={b.clocks} now={now} lang={lang} className="text-body" />}
        </MarginRow>
      ) : null}

      <MarginHeading>{t("clocksTitle")}</MarginHeading>
      <ul>{b.clocks.map((c) => <ClockRow key={c.to} c={c} id={b.id} lang={lang} now={now} frozen={closed} hours={d.agreement.hours} />)}</ul>

      <MarginHeading>{t("whatTitle")}</MarginHeading>
      <MarginRow margin={<MarginNote strong={statusName(b.status, lang)} />} columnClassName="border-t border-line py-3">
        <p className="text-body">{b.nature}</p>
        <p className="text-small text-mut">{cfill(t("whatClasses"), { list: classList })}</p>
        <p className="text-small text-mut">{cfill(t("whatCounts"), { n: fmtCount(b.affected_count), m: fmtCount(b.minors_affected) })}</p>
        {b.containment ? <p className="text-small text-mut">{cfill(t("whatContain"), { text: b.containment })}</p> : null}
        {closed ? null : (
          <form method="post" action="/staff/breach/action" className="mt-3 grid max-w-md gap-2">
            <input type="hidden" name="intent" value="update" />
            <input type="hidden" name="breach" value={b.id} />
            <p className="text-small font-semibold">{t("updTitle")}</p>
            <Pick name="status" label={t("fStatus")} defaultValue={b.status}>
              {(["open", "contained", "closed"] as const).map((s) => <option key={s} value={s}>{statusName(s, lang)}</option>)}
            </Pick>
            <TextBox name="affected" type="number" inputMode="numeric" min={0} max={9999999} label={t("fAffected")} defaultValue={b.affected_count} />
            <TextBox name="minors" type="number" inputMode="numeric" min={0} max={9999999} label={t("fMinors")} defaultValue={b.minors_affected} />
            <TextArea name="containment" maxLength={2000} rows={3} label={t("fContain")} hint={t("fNatureHint")} defaultValue={b.containment ?? ""} />
            <div><Button variant="secondary" type="submit">{t("save")}</Button></div>
          </form>
        )}
      </MarginRow>

      <MarginHeading count={d.notifications.length}>{t("logTitle")}</MarginHeading>
      {d.notifications.length === 0 ? (
        <MarginRow columnClassName="pb-2"><p className="text-body text-mut">{t("logNone")}</p></MarginRow>
      ) : (
        <ul data-testid="notice-log">
          {d.notifications.map((n) => (
            <li key={n.id}>
              <MarginRow margin={<MarginNote strong={fmtDM(n.sent_at, lang)} short={fmtDM(n.sent_at, lang)}>{fmtTime(n.sent_at, lang)}</MarginNote>} columnClassName="border-t border-line py-2">
                <p className="text-body">{clockName(n.to, lang)}, {viaName(n.via, lang)}{n.to === "principals" && n.count !== null ? `, ${cfill(t("logCount"), { n: fmtCount(n.count) })}` : ""}</p>
                {n.note ? <p className="text-small text-mut">{n.note}</p> : null}
              </MarginRow>
            </li>
          ))}
        </ul>
      )}

      <MarginHeading>{t("noticeTitle")}</MarginHeading>
      <MarginRow columnClassName="border-t border-line py-3">
        <p className="max-w-xl text-body text-mut">{t("noticeLede")}</p>
        <p className="mt-1 max-w-xl text-body"><StatusText tone="warn">{t("noticeFrame")}</StatusText></p>
        {told ? (
          <>
            <p className="mt-1 max-w-xl text-small"><StatusText tone="warn">{t("noticeFrozen")}</StatusText></p>
            {(["en", "hi"] as const).filter((l) => items?.[l]).map((l) => (
              <div key={l} className="mt-3 max-w-xl" data-testid="notice-readonly">
                <p className="text-small font-semibold">{l === "en" ? t("langEn") : t("langHi")}</p>
                <dl lang={l} className="mt-1 grid gap-2">
                  {NOTICE_KEYS.map((k) => (
                    <div key={k}>
                      <dt className="text-small font-semibold">{itemName(k, lang)}</dt>
                      <dd className="text-body">{items?.[l]?.[k] ?? ""}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </>
        ) : (
          <form method="post" action="/staff/breach/action" className="mt-3 grid max-w-xl gap-3">
            <input type="hidden" name="intent" value="notice" />
            <input type="hidden" name="breach" value={b.id} />
            {(["en", "hi"] as const).map((l) => (
              <fieldset key={l} className="grid gap-2">
                <legend className="mb-1 text-small font-semibold">{l === "en" ? t("langEn") : t("langHi")}</legend>
                {NOTICE_KEYS.map((k) => (
                  <TextArea key={k} name={`${l}_${k}`} rows={3} maxLength={200} grow lang={l} label={itemName(k, lang)} defaultValue={items?.[l]?.[k] ?? ""} required={l === "en"} />
                ))}
              </fieldset>
            ))}
            <div><Button variant="secondary" type="submit">{t("noticeSave")}</Button></div>
          </form>
        )}
      </MarginRow>

      <MarginHeading>{t("affTitle")}</MarginHeading>
      <MarginRow marginClassName="wrap-anywhere" margin={<MarginNote strong={fmtCount(d.affected.selected)}>{t("affSelected")}</MarginNote>} columnClassName="border-t border-line py-3">
        <p className="text-body">{t("affNotified")} {fmtCount(d.affected.notified)}, {t("affWaiting")} {fmtCount(d.affected.waiting)}, {t("affMinors")} {fmtCount(d.affected.minors)}</p>
        <p className="text-small text-mut">{t("affNote")}</p>
        {closed ? null : (
          <form method="post" action="/staff/breach/action" className="mt-3 grid max-w-md gap-2">
            <input type="hidden" name="intent" value="add" />
            <input type="hidden" name="breach" value={b.id} />
            <TextArea name="refs" rows={3} label={t("affRefs")} />
            {b.is_drill ? null : (
              <label className="flex min-h-11 items-center gap-2 text-body">
                <input type="checkbox" name="all" value="1" className="size-5 accent-[var(--na-pri)]" />
                {t("affAll")}
              </label>
            )}
            <div><Button variant="secondary" type="submit">{t("affAdd")}</Button></div>
          </form>
        )}
      </MarginRow>

      <MarginHeading>{t("sendTitle")}</MarginHeading>
      <MarginRow columnClassName="border-t border-line py-3">
        <p className="max-w-xl text-body text-mut">{t("sendLede")}</p>
        {b.is_drill ? <p className="mt-1 max-w-xl text-body"><StatusText tone="warn">{t("drillWarn")}</StatusText></p> : null}
        <p className="mt-1 text-small text-mut">
          {cfill(t("sendTemplates"), { list: d.templates.map((x) => cfill(x.registered ? t("tplReady") : t("tplNotReady"), { channel: x.channel === "sms" ? t("tplSms") : t("tplEmail"), language: x.language === "hi" ? t("langHi") : t("langEn") })).join("; ") })}
        </p>
        <Sends d={d} lang={lang} q={q} />
        {closed || !items ? null : (
          <form method="post" action="/staff/breach/action" className="mt-3">
            <input type="hidden" name="intent" value="send" />
            <input type="hidden" name="breach" value={b.id} />
            <Button variant="primary" type="submit" wrap>{t("sendBtn")}</Button>
          </form>
        )}
      </MarginRow>

      <MarginHeading>{t("packTitle")}</MarginHeading>
      <MarginRow columnClassName="border-t border-line py-3">
        <p className="max-w-xl text-body text-mut">{t("packLede")}</p>
        <form method="post" action="/staff/breach/pack" className="mt-3">
          <input type="hidden" name="breach" value={b.id} />
          <Button variant="secondary" type="submit">{t("packBtn")}</Button>
        </form>
      </MarginRow>
    </StaffFrame>
  );
}
