import { CATEGORIES } from "@newage/core/merit";
import type { ReactNode } from "react";
import { Notice } from "../../../../components/leads/notice";
import { Button } from "../../../../components/ui/button";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { quotaName } from "../../../../lib/applications-copy";
import { fmtCount } from "../../../../lib/count";
import { fmtDate, fmtDM, fmtTime } from "../../../../lib/dates";
import type { Lang } from "../../../../lib/messages";
import { marginScore, PAGE_SIZE, parseShow, rowWords, type ListRow, type MeritHome, type MeritList, type Show } from "../../../../lib/merit";
import { categoryShort, merit, mfill, ruleLines, type MeritKey } from "../../../../lib/merit-copy";
import { LINK, meritFrame, meritRefused } from "../../../../lib/merit-page";
import { parseQuota, type Refused } from "../../../../lib/seat-matrix";
import { api, requireStaff } from "../../../../lib/session-server";
import { staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
type Q = Record<string, string | string[] | undefined>;
const HOME = "/staff/merit";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// What a press may answer, each with its words. Anything else says only that it did not work.
const ERRORS: Record<string, MeritKey> = {
  changed: "e_changed", stale: "e_stale", already: "e_already", published: "e_published", no_draft: "e_no_draft", empty: "e_empty",
  no_rules: "e_no_rules", no_seats: "e_no_seats", no_access: "e_no_access", forbidden: "e_no_access", own_draft: "ownDraft", mfa_required: "mlUnfinished",
};

export default async function ProgrammeList({ params, searchParams }: { params: Promise<{ programme: string }>; searchParams: Promise<Q> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = merit(lang);
  const { programme } = await params;
  const q = await searchParams;
  const one = (k: string): string => (typeof q[k] === "string" ? (q[k] as string) : "");
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const refused = (code?: string) => meritRefused(session, roles, lang, t("meritTitle"), t("mlNoPage"), code);

  let intake = one("intake");
  if (!UUID.test(intake)) {
    const home = await api<MeritHome | Refused>(session, "merit_home");
    if (!home.granted || !home.intake_id) return refused(home.granted ? undefined : home.code);
    intake = home.intake_id;
  }
  if (!UUID.test(programme)) return refused();
  const quota = parseQuota(one("quota"));
  const show = parseShow(one("show"));
  const page = Math.max(1, Math.min(10_000, Math.floor(Number(one("page"))) || 1));
  const list = await api<MeritList | Refused>(session, "merit_list", { p_programme_id: programme, p_intake_id: intake, p_quota: quota, p_show: show, p_limit: PAGE_SIZE, p_offset: (page - 1) * PAGE_SIZE });
  if (!list.granted) return refused(list.code);
  if (!list.programme) return refused();

  const name = list.programme.name[lang] + (quota === "general" ? "" : `, ${quotaName(lang, quota)}`);
  const director = roles.includes("DIR");
  const officer = roles.includes("MOF");
  const draft = list.state === "draft";
  // Publish is offered to a director for a draft that is still true and that somebody else made.
  const publishable = director && draft && !list.stale && !list.own_draft;
  const href = (over: { show?: Show; page?: number; confirm?: boolean } = {}) => {
    const p = new URLSearchParams({ intake, quota });
    if (over.show && over.show !== "all") p.set("show", over.show);
    if (over.page && over.page > 1) p.set("page", String(over.page));
    if (over.confirm) p.set("confirm", "1");
    return `${HOME}/${programme}?${p}`;
  };
  const hidden = (intent: string) => (
    <>
      <input type="hidden" name="intent" value={intent} />
      <input type="hidden" name="intake" value={intake} />
      <input type="hidden" name="quota" value={quota} />
    </>
  );
  const done = one("done");
  const error = one("error");
  const header = (
    <>
      <PageHeader title={name} sub={list.academic_year ? mfill(t("sub"), { year: list.academic_year, day: fmtDate(new Date(), lang) }) : undefined} hideTitleOnPhone />
      {/* The phone bar says the page; the programme is named here too. */}
      <MarginRow className="md:hidden">
        <p className="font-serif text-name font-semibold">{name}</p>
      </MarginRow>
      <MarginRow>
        <a href={`${HOME}?intake=${intake}`} className={LINK}>{t("mlAll")}</a>
      </MarginRow>
      <Notice
        done={done === "draft" ? t("done_draft") : done === "published" ? t("done_published") : null}
        error={error ? t(ERRORS[error] ?? "failed") : null}
      />
    </>
  );

  if (one("confirm") === "1" && publishable) {
    const c = list.counts;
    const lines = [
      mfill(t("confirmOn"), { n: fmtCount(c.ranked), seats: fmtCount(c.seated) }),
      c.left_out ? mfill(t("confirmLeft"), { n: fmtCount(c.left_out) }) : null,
      c.not_ready ? mfill(t("confirmChecking"), { n: fmtCount(c.not_ready) }) : null,
      c.new_since ? mfill(t("newSince"), { n: fmtCount(c.new_since) }) : null,
      t("confirmForGood"),
      t("confirmQuiet"),
    ].filter((l): l is string => l !== null);
    return meritFrame(
      session,
      roles,
      t("meritTitle"),
      <>
        {header}
        <MarginHeading>{t("confirmTitle")}</MarginHeading>
        <MarginRow columnClassName="pb-6">
          {lines.map((l) => (
            <p key={l} className="mt-2 text-lead">{l}</p>
          ))}
          <form method="post" action={`${HOME}/${programme}/action`} className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
            {hidden("publish")}
            <input type="hidden" name="run" value={list.run_id ?? ""} />
            <Button type="submit" variant="primary">{t("publishNow")}</Button>
            <a href={href()} className={LINK}>{t("notNow")}</a>
          </form>
        </MarginRow>
      </>,
    );
  }

  const when = (iso: string) => `${fmtDate(iso, lang)}, ${fmtTime(iso, lang)}`;
  const day = list.state === "published" ? list.published_at : draft ? list.generated_at : null;
  const seats = CATEGORIES.map((c) => {
    const cells = list.cells.filter((x) => x.category === c);
    return { c, any: cells.length > 0, sanctioned: cells.reduce((n, x) => n + x.sanctioned, 0), given: cells.reduce((n, x) => n + x.given, 0) };
  });
  const noRules = list.state === "none" && list.latest_rule_version === null;
  const noSeats = list.state === "none" && seats.every((s) => s.sanctioned === 0);
  const canMake = officer && (draft || (list.state === "none" && !noRules && !noSeats));

  return meritFrame(
    session,
    roles,
    t("meritTitle"),
    <>
      {header}
      <MarginRow margin={day ? <MarginNote strong={fmtDM(day, lang)}>{t(draft ? "mDraft" : "mPublished")}</MarginNote> : null} marginClassName="pt-3" columnClassName="pb-3">
        <div className="grid gap-2 pt-2">
          <p className="text-lead font-semibold">
            {list.state === "none"
              ? t("noListYet")
              : mfill(t(draft ? "draftBy" : "publishedBy"), { when: when(day!), name: (draft ? list.generated_by_name : list.published_by_name) ?? "" })}
          </p>
          {noRules || noSeats ? (
            <>
              <p className="text-lead">
                <StatusText tone="warn">{t(noRules ? "e_no_rules" : "e_no_seats")}</StatusText> {t("needRules")}
              </p>
              <a href={`/staff/seat-matrix/${programme}?intake=${intake}&quota=${quota}`} className={LINK}>{t("toSetup")}</a>
            </>
          ) : list.state === "none" ? (
            <p className="text-lead">{mfill(t("readyNow"), { n: fmtCount(list.counts.new_since), checking: fmtCount(list.counts.not_ready) })}</p>
          ) : null}
          {draft && list.stale ? (
            <p className="text-lead">
              <StatusText tone="warn">{t(`stale_${list.stale}`)}</StatusText>
            </p>
          ) : null}
          {draft && list.stale && !officer ? <p className="text-lead">{t("officerRemakes")}</p> : null}
          {draft && !list.stale && list.counts.new_since ? <p className="text-lead">{mfill(t("newSince"), { n: fmtCount(list.counts.new_since) })}</p> : null}
          {director && draft && !list.stale && list.own_draft ? <p className="text-lead">{t("ownDraft")}</p> : null}
          {draft && !list.stale && !director ? <p className="text-lead text-mut">{t("waitsDirector")}</p> : null}
          <div className="flex flex-wrap items-center gap-3">
            {publishable ? (
              <Button variant="primary" asChild>
                <a href={href({ confirm: true })}>{t("publish")}</a>
              </Button>
            ) : null}
            {canMake ? (
              <form method="post" action={`${HOME}/${programme}/action`}>
                {hidden("draft")}
                {/* One filled button at most: the officer's until there is a true draft, then the director's. */}
                <Button type="submit" variant={!publishable && (list.state === "none" || list.stale) ? "primary" : "secondary"}>{t(draft ? "makeAgain" : "makeDraft")}</Button>
              </form>
            ) : null}
          </div>
        </div>
      </MarginRow>

      {list.rules ? (
        <>
          <MarginHeading>{t("listRules")}</MarginHeading>
          <MarginRow columnClassName="pb-2">
            <p className="text-small text-mut">{mfill(t("listVersion"), { n: list.rule_version ?? 1 })}</p>
            {ruleLines(list.rules, lang).map((line) => (
              <p key={line} className="mt-1 text-lead">{line}</p>
            ))}
          </MarginRow>
        </>
      ) : null}

      {list.state === "none" ? (
        seats.some((s) => s.sanctioned > 0) ? (
          <>
            <MarginHeading>{t("seats")}</MarginHeading>
            <MarginRow columnClassName="pb-6">
              {seats.filter((s) => s.sanctioned > 0).map((s) => (
                <p key={s.c} className="text-lead">{mfill(t("catSeats"), { cat: categoryShort(lang, s.c), n: fmtCount(s.sanctioned) })}</p>
              ))}
            </MarginRow>
          </>
        ) : null
      ) : (
        <>
          <MarginHeading>{t("theList")}</MarginHeading>
          <MarginRow>
            <nav aria-label={t("viewsLabel")} className="flex flex-wrap gap-x-5 text-body">
              {([
                { show: "all", label: mfill(t("viewAll"), { n: fmtCount(list.counts.ranked + list.counts.left_out) }) },
                ...seats.filter((s) => s.any).map((s) => ({ show: s.c, label: mfill(t("viewCat"), { cat: categoryShort(lang, s.c), given: fmtCount(s.given), n: fmtCount(s.sanctioned) }) })),
                { show: "waiting", label: mfill(t("viewWaiting"), { n: fmtCount(list.counts.waiting) }) },
                { show: "left_out", label: mfill(t("viewLeft"), { n: fmtCount(list.counts.left_out) }) },
              ] as { show: Show; label: string }[]).map((v) => (
                <a key={v.show} href={href({ show: v.show })} aria-current={v.show === show ? "true" : undefined} className={v.show === show ? LINK : "inline-flex min-h-11 min-w-11 items-center text-ink hover:underline"}>
                  {v.label}
                </a>
              ))}
            </nav>
          </MarginRow>
          <Rows rows={list.rows} lang={lang} />
          {list.total > PAGE_SIZE ? (
            <MarginRow columnClassName="pb-6">
              <div className="flex flex-wrap items-center gap-x-5 border-t border-line">
                <p className="py-2 text-small text-mut">{mfill(t("pageOf"), { n: page, m: Math.ceil(list.total / PAGE_SIZE) })}</p>
                {page > 1 ? <a href={href({ show, page: page - 1 })} className={LINK}>{t("earlierRanks")}</a> : null}
                {page * PAGE_SIZE < list.total ? <a href={href({ show, page: page + 1 })} className={LINK}>{t("laterRanks")}</a> : null}
              </div>
            </MarginRow>
          ) : null}
        </>
      )}
    </>,
  );
}

// A person: the margin holds the rank and the score under it; beside them everything that says why they stand there.
function Rows({ rows, lang }: { rows: ListRow[]; lang: Lang }): ReactNode {
  const t = merit(lang);
  if (rows.length === 0)
    return (
      <MarginRow columnClassName="py-3 pb-6">
        <p className="text-lead text-mut">{t("nobody")}</p>
      </MarginRow>
    );
  return (
    <ol className="pb-4" aria-label={t("theList")}>
      {rows.map((r) => {
        const w = rowWords(r, lang);
        return (
          <li key={r.application_id}>
            <MarginRow
              margin={r.rank_overall === null ? null : <MarginNote strong={fmtCount(r.rank_overall)}>{r.score === null ? null : <span className="block whitespace-nowrap tabular-nums">{marginScore(r.score)}</span>}</MarginNote>}
              marginClassName="pt-3"
              columnClassName="border-t border-line py-2.5"
            >
              <p className="font-serif text-name font-semibold">{`${r.first_name} ${r.last_name ?? ""}`.trim()}</p>
              <p className="text-small text-mut">{r.application_number}</p>
              <p className="mt-1 text-lead">{w.seat ? `${w.category}, ${w.seat}` : w.category}</p>
              {w.leftOut ? <p className="text-lead">{w.leftOut}</p> : null}
              {w.marks ? <p className="text-small text-mut">{w.marks}</p> : null}
              {w.tie ? <p className="mt-1 text-small">{w.tie}</p> : null}
              {w.said ? <p className="mt-1 text-small">{w.said}</p> : null}
            </MarginRow>
          </li>
        );
      })}
    </ol>
  );
}
