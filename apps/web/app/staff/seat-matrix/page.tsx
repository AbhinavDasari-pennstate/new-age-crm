import { CATEGORIES } from "@newage/core/merit";
import type { ReactNode } from "react";
import { Pick } from "../../../components/leads/field";
import { Button } from "../../../components/ui/button";
import { DataTable, type ColumnGroup, type TableRow } from "../../../components/ui/data-table";
import { Figures, type Figure } from "../../../components/ui/figures";
import { MarginRow, PageHeader } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { fmtCount } from "../../../lib/count";
import { fmtDate, fmtDM } from "../../../lib/dates";
import type { Lang } from "../../../lib/messages";
import { categoryShort, merit, mfill } from "../../../lib/merit-copy";
import { categoryTotals, openPairs, publishedOn, type Programme, type Refused, type SeatMatrix } from "../../../lib/seat-matrix";
import { api, requireStaff } from "../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const PAGE = "/staff/seat-matrix";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LINK = "inline-flex min-h-11 min-w-11 items-center font-semibold text-pri underline underline-offset-4";

export default async function SeatMatrixPage({ searchParams }: { searchParams: Promise<{ intake?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = merit(lang);
  const q = await searchParams;
  const asked = q.intake && UUID.test(q.intake) ? q.intake : null;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const data = await api<SeatMatrix | Refused>(session, "seat_matrix", { p_intake_id: asked });
  const title = t("title");
  const frame = (children: ReactNode) => (
    <StaffFrame session={session} roles={roles} current={PAGE} title={title} wide>
      {children}
    </StaffFrame>
  );
  const plain = (text: string) =>
    frame(
      <>
        <PageHeader title={title} hideTitleOnPhone />
        <MarginRow columnClassName="pt-2">
          <p role="status" className="text-lead">
            <StatusText tone="warn">{text}</StatusText>
          </p>
        </MarginRow>
      </>,
    );

  if (!data.granted) {
    if (data.code === "mfa_required")
      return frame(
        <>
          <PageHeader title={title} hideTitleOnPhone />
          <MarginRow columnClassName="pt-2">
            <p role="status" className="text-lead">
              <StatusText tone="warn">{t("unfinished")}</StatusText>
            </p>
            <a href="/staff/mfa" className={LINK}>{t("finish")}</a>
          </MarginRow>
        </>,
      );
    // A merit officer with no programme is refused by the database; say why in their words.
    return plain(t(!asked && roles.includes("MOF") ? "noProgramme" : "noAccess"));
  }

  const intake = data.intakes.find((i) => i.id === data.intake_id);
  if (!intake) return plain(t("noIntake"));
  if (data.programmes.length === 0) return plain(t("noProgrammes"));

  const name = (p: Programme) => p.name[lang];
  const href = (p: Programme) => `${PAGE}/${p.id}?intake=${intake.id}`;
  const opens = (p: Programme) => p.can_manage || p.detail;
  const total = data.programmes.reduce((n, p) => n + p.total, 0);
  const taken = data.programmes.reduce((n, p) => n + p.filled, 0);

  const picker =
    data.intakes.length > 1 ? (
      <MarginRow columnClassName="pb-3">
        <form method="get" action={PAGE} className="flex items-end gap-2 sm:max-w-sm">
          <Pick label={t("intake")} name="intake" defaultValue={intake.id} className="min-w-0 flex-1">
            {data.intakes.map((i) => (
              <option key={i.id} value={i.id}>{i.academic_year}</option>
            ))}
          </Pick>
          <Button type="submit">{t("showIntake")}</Button>
        </form>
      </MarginRow>
    ) : null;

  const header = (
    <>
      <PageHeader title={title} sub={mfill(t("sub"), { year: intake.academic_year, day: fmtDate(new Date(), lang) })} hideTitleOnPhone />
      {picker}
    </>
  );

  if (total === 0)
    return frame(
      <>
        {header}
        <MarginRow columnClassName="py-4">
          <p className="text-lead text-mut">{t("noSeats")}</p>
          <ul>
            {data.programmes.filter((p) => p.can_manage).map((p) => (
              <li key={p.id}>
                <a href={href(p)} className={LINK}>{mfill(t("setFor"), { name: name(p) })}</a>
              </li>
            ))}
          </ul>
        </MarginRow>
      </>,
    );

  const { groups, rows, split } = table(data.programmes, lang, href, opens);
  const detail = data.programmes.some((p) => p.detail);
  const figures: Figure[] = [
    { value: total, label: t("totalSeats") },
    { value: taken, label: t("takenFigure") },
    { value: `${Math.round((taken / total) * 100)}%`, label: t("percentTaken") },
    ...(detail ? [{ value: openPairs(data.programmes, intake.closes_on, new Date()), label: t("openPairs") }] : []),
  ];

  return frame(
    <div className="md:pt-3">
      {header}
      <DataTable caption={t("caption")} labelHeading={t("programme")} marginHeading={t("marginHeading")} groups={groups} rows={rows} />
      <MarginRow>
        {split ? <p className="mt-3 text-small text-mut md:hidden">{t("slideHint")}</p> : null}
        <p className="mt-3 text-small text-mut">{t("key")}</p>
        <p className="mt-1 text-small text-mut">{t("keyList")}</p>
        {detail ? <p className="mt-1 text-small text-mut">{t("shadedKey")}</p> : null}
        {data.programmes.some(opens) ? <p className="mt-1 text-small text-mut">{t("openKey")}</p> : null}
      </MarginRow>
      <MarginRow columnClassName="pb-6">
        <section aria-labelledby="brief" className="max-w-md">
          <h2 id="brief" className="pt-5 pb-1 font-serif text-section font-semibold text-pri">{t("figures")}</h2>
          <Figures items={figures} />
        </section>
      </MarginRow>
    </div>,
  );
}

/*
  Three shapes of the same table, by what the database told us: with what is left of each category (director, merit officer), with
  the seats of each category and one figure left per programme (those who set seats and read no counts), and with totals only, which
  holds no category word.
*/
function table(programmes: Programme[], lang: Lang, href: (p: Programme) => string, opens: (p: Programme) => boolean): { groups: ColumnGroup[]; rows: TableRow[]; split: boolean } {
  const t = merit(lang);
  const detail = programmes.some((p) => p.detail);
  const split = detail || programmes.some((p) => p.quotas);
  const totals = programmes.map((p) => categoryTotals(p));
  const seats = t("colSeats");
  const left = t("colLeft");
  const leftMark = (n: number) => mfill(t("left"), { n: fmtCount(n) });
  // On a desk the margin holds the note, on a phone the short mark; both say what is left.
  const leftOnDesk = (n: number, more?: ReactNode) => (
    <>
      <span className="hidden font-semibold lg:block">{leftMark(n)}</span>
      {more}
    </>
  );

  const groups: ColumnGroup[] = split
    ? [
        ...CATEGORIES.map((c) => ({ label: categoryShort(lang, c), columns: detail ? [seats, left] : [seats] })),
        { label: t("allSeats"), columns: [seats, left], total: true },
      ]
    : [{ label: t("allSeats"), columns: [seats, t("colTaken"), left], total: true }];

  const rowOf = (id: string, label: ReactNode, p: { total: number; filled: number; remaining: number }, cells: ReturnType<typeof categoryTotals> | null, extra: Partial<TableRow>): TableRow => ({
    id,
    label,
    mark: leftMark(p.remaining),
    groups: [
      ...(split && cells
        ? CATEGORIES.map((c) => {
            const v = cells[c];
            return { values: detail ? [v.seats, v.left ?? "-"] : [v.seats], shaded: v.left === 0 && v.seats > 0 };
          })
        : []),
      { values: split ? [p.total, p.remaining] : [p.total, p.filled, p.remaining], shaded: p.remaining === 0 && p.total > 0 },
    ],
    ...extra,
  });

  const rows = programmes.map((p, i) => {
    const published = publishedOn(p);
    const note = !p.quotas ? undefined : p.total === 0 ? t("noSeatsRow") : published ? mfill(t("published"), { day: fmtDM(published, lang) }) : t("noList");
    const label = opens(p) ? (
      <a href={href(p)} className="inline-flex min-h-11 items-center underline-offset-4 hover:text-pri hover:underline">{p.name[lang]}</a>
    ) : (
      p.name[lang]
    );
    return rowOf(p.id, label, p, totals[i]!, { note: leftOnDesk(p.remaining, note) });
  });

  const sum = (pick: (p: Programme) => number) => programmes.reduce((n, p) => n + pick(p), 0);
  const all = Object.fromEntries(
    CATEGORIES.map((c) => [c, { seats: totals.reduce((n, x) => n + x[c].seats, 0), left: totals.some((x) => x[c].left === null) ? null : totals.reduce((n, x) => n + (x[c].left ?? 0), 0) }]),
  ) as ReturnType<typeof categoryTotals>;
  rows.push(rowOf("all", t("allProgrammes"), { total: sum((p) => p.total), filled: sum((p) => p.filled), remaining: sum((p) => p.remaining) }, all, { total: true }));
  // A foot row is not a category that has run out.
  const foot = rows.at(-1)!;
  foot.groups = foot.groups.map((g) => ({ ...g, shaded: false }));
  return { groups, rows, split };
}
