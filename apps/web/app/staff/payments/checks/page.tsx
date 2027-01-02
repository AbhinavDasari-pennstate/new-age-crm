import { cookies } from "next/headers";
import { Notice } from "../../../../components/leads/notice";
import { keepWhole } from "../../../../components/payments/keep-whole";
import { Button } from "../../../../components/ui/button";
import { Input } from "../../../../components/ui/input";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { baseConfig } from "../../../../lib/config";
import { fmtCount } from "../../../../lib/count";
import { fmtDate, fmtDM } from "../../../../lib/dates";
import type { Lang } from "../../../../lib/messages";
import { isSeatGap, nights, type Checks, type Gap, type Night } from "../../../../lib/payments";
import { money, pay, type PayKey } from "../../../../lib/payments-copy";
import { GAP_FORM, typed } from "../../../../lib/payments-server";
import { staffError } from "../../../../lib/payments-staff";
import { api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const LINK = "inline-flex min-h-11 min-w-11 items-center font-semibold text-pri underline underline-offset-4";
const GAP_ERRORS = ["not_found", "already_closed", "bad_input"];

export default async function NightlyChecks({ searchParams }: { searchParams: Promise<{ done?: string; error?: string; gap?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const title = pay(lang, "s_checksTitle");
  const d = await api<Checks>(session, "payment_checks");
  const back = <a href="/staff/payments" className={LINK}>{pay(lang, "s_back")}</a>;
  const frame = (children: React.ReactNode) => (
    <StaffFrame session={session} roles={roles} current="/staff/payments" title={title}>
      <PageHeader title={title} hideTitleOnPhone />
      {children}
      <MarginRow columnClassName="pt-3 pb-4">{back}</MarginRow>
    </StaffFrame>
  );

  if (!d.granted) {
    return frame(
      <MarginRow columnClassName="pt-2">
        <p role="status" className="text-lead">
          <StatusText tone="warn">{pay(lang, d.code === "mfa_required" ? "s_mfa" : "s_noAccess")}</StatusText>
        </p>
        {d.code === "mfa_required" ? <a href="/staff/mfa" className={LINK}>{pay(lang, "s_finish")}</a> : null}
      </MarginRow>,
    );
  }

  const kept = q.error ? typed<{ id: string; note: string }>((await cookies()).get(GAP_FORM.cookie)?.value, baseConfig().sessionSecret, GAP_FORM, session.sub) : {};
  const gapError = (id: string): string | undefined => (q.gap === id && q.error && GAP_ERRORS.includes(q.error) ? pay(lang, `s_gap_${q.error}` as PayKey) : undefined);
  const shownBeside = d.open.some((g) => gapError(g.id));
  const topError = q.error && !shownBeside ? (GAP_ERRORS.includes(q.error) ? pay(lang, `s_gap_${q.error}` as PayKey) : staffError(lang, q.error)) : null;

  if (d.checks.length === 0 && d.open.length === 0 && d.closed.length === 0) {
    return frame(
      <MarginRow columnClassName="pt-2">
        <p className="text-lead text-mut">{pay(lang, "s_never")}</p>
      </MarginRow>,
    );
  }

  return frame(
    <>
      <Notice done={q.done === "closed" ? pay(lang, "s_closed") : null} error={topError} />
      {d.open.length ? (
        <MarginRow columnClassName="pt-1">
          <p className="text-lead">
            <a href="#open" className={LINK}>
              <StatusText tone="hot">{pay(lang, "s_goOpen", { n: fmtCount(d.open.length) })}</StatusText>
            </a>
          </p>
        </MarginRow>
      ) : null}

      <MarginHeading>{pay(lang, "s_nightsHead")}</MarginHeading>
      <MarginRow columnClassName="pb-2">
        <p className="text-note text-mut">{pay(lang, d.checks.length ? "s_seatsNightly" : "s_never")}</p>
      </MarginRow>
      {nights(d.checks, new Date()).map((n) => (
        <MarginRow key={n.day} marginClassName="pt-2.5" margin={<MarginNote strong={fmtDM(n.day, lang)} />} columnClassName="border-t border-line py-2">
          <NightLine lang={lang} night={n.check} />
        </MarginRow>
      ))}

      <div id="open" className="scroll-mt-16">
        <MarginHeading count={d.open.length}>{pay(lang, "s_openHead")}</MarginHeading>
      </div>
      {d.open.length === 0 ? (
        <MarginRow columnClassName="py-2">
          <p className="text-lead text-mut">{pay(lang, "s_noneOpen")}</p>
        </MarginRow>
      ) : (
        d.open.map((g) => (
          <MarginRow key={g.id} marginClassName="pt-3" margin={<MarginNote strong={fmtDM(g.found_at, lang)} />} columnClassName="border-t border-line py-3">
            <div id={`gap-${g.id}`} className="scroll-mt-16">
              <GapFacts lang={lang} gap={g} />
              <form method="post" action="/staff/payments/action" className="mt-3 grid gap-3 sm:max-w-md">
                <input type="hidden" name="intent" value="close" />
                <input type="hidden" name="gap_id" value={g.id} />
                <Input label={pay(lang, "s_closeNote")} name="note" required minLength={3} maxLength={200} autoComplete="off" defaultValue={kept.id === g.id ? (kept.note ?? "") : ""} error={gapError(g.id)} />
                <div>
                  <Button type="submit">{pay(lang, "s_close")}</Button>
                </div>
              </form>
            </div>
          </MarginRow>
        ))
      )}

      {d.closed.length ? (
        <MarginRow columnClassName="border-t border-line">
          <details>
            <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-pri">
              {pay(lang, "s_closedHead")} <span className="ml-2 font-normal">{fmtCount(d.closed.length)}</span>
            </summary>
            <ul>
              {d.closed.map((g) => (
                <li key={g.id} className="border-t border-line py-3">
                  <GapFacts lang={lang} gap={g} closed />
                  <p className="text-mut">
                    {g.closed_how === "matched"
                      ? pay(lang, "s_matched", { day: fmtDate(g.closed_at ?? g.found_at, lang) })
                      : pay(lang, "s_closedBy", { name: g.closed_by ?? "", day: fmtDate(g.closed_at ?? g.found_at, lang), note: g.close_note ?? "" })}
                  </p>
                </li>
              ))}
            </ul>
          </details>
        </MarginRow>
      ) : null}
    </>,
  );
}

function NightLine({ lang, night }: { lang: Lang; night: Night | null }) {
  if (!night) return <p className="text-lead"><StatusText tone="warn">{pay(lang, "s_didNotRun")}</StatusText></p>;
  if (night.status !== "done") return <p className="text-lead"><StatusText tone="warn">{pay(lang, "s_failedRun")}</StatusText></p>;
  return (
    <>
      <p className="text-lead tabular-nums">
        {pay(lang, "s_sides", {
          gatewayCount: fmtCount(night.gateway_count ?? 0), gatewayAmount: money(night.gateway_paise ?? 0, lang),
          ourCount: fmtCount(night.our_count ?? 0), ourAmount: money(night.our_paise ?? 0, lang),
        })}
      </p>
      <p className="text-note text-mut">
        {night.recovered ? `${pay(lang, "s_recovered", { n: fmtCount(night.recovered) })} ` : ""}
        {night.gaps ? pay(lang, "s_found", { n: fmtCount(night.gaps) }) : pay(lang, "s_foundNone")}
      </p>
    </>
  );
}

// The kind in plain words, what to do about it, whose it is or the gateway's id, and both amounts. A restricted or removed person has no number here.
function GapFacts({ lang, gap: g, closed }: { lang: Lang; gap: Gap; closed?: boolean }) {
  const known = `s_kind_${g.kind}` as PayKey;
  return (
    <>
      <p className="font-serif text-name font-semibold">{pay(lang, known)}</p>
      {closed ? null : <p className="text-lead">{pay(lang, `s_do_${g.kind}` as PayKey)}</p>}
      {g.programme && g.academic_year ? <p className="text-note text-mut">{pay(lang, "s_seatOver", { programme: g.programme[lang], year: g.academic_year })}</p> : null}
      <p className="text-note break-all text-mut tabular-nums">
        {g.application_number ? keepWhole(pay(lang, "applicationNo", { number: g.application_number }), g.application_number) : g.gateway_payment_id ? pay(lang, "s_gatewayId", { id: g.gateway_payment_id }) : ""}
      </p>
      {isSeatGap(g.kind) ? (
        g.our_paise === null ? null : <p className="tabular-nums">{pay(lang, "s_seatAmount", { amount: money(g.our_paise, lang) })}</p>
      ) : g.gateway_paise !== null || g.our_paise !== null ? (
        <p className="tabular-nums">
          {pay(lang, "s_gatewayPaise")}: {g.gateway_paise === null ? pay(lang, "s_nothingThere") : money(g.gateway_paise, lang)}, {pay(lang, "s_ourPaise")}: {g.our_paise === null ? pay(lang, "s_nothingThere") : money(g.our_paise, lang)}
        </p>
      ) : null}
      {closed || !g.payment_id ? null : (
        <a href={`/staff/payments/${g.payment_id}`} className={LINK}>{pay(lang, "s_openPayment")}</a>
      )}
    </>
  );
}
