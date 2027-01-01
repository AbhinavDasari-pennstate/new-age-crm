import { Pick } from "../../../components/leads/field";
import { Button } from "../../../components/ui/button";
import { MarginNote, MarginRow, PageHeader } from "../../../components/ui/margin";
import { quotaName } from "../../../lib/applications-copy";
import { fmtDate, fmtDM } from "../../../lib/dates";
import { homeState, type HomeRow, type MeritHome } from "../../../lib/merit";
import { merit, mfill } from "../../../lib/merit-copy";
import { LINK, meritFrame, meritRefused } from "../../../lib/merit-page";
import type { Refused } from "../../../lib/seat-matrix";
import { api, requireStaff } from "../../../lib/session-server";
import { staffLang } from "../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const PAGE = "/staff/merit";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function MeritLists({ searchParams }: { searchParams: Promise<{ intake?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = merit(lang);
  const q = await searchParams;
  const asked = q.intake && UUID.test(q.intake) ? q.intake : null;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const title = t("meritTitle");
  const data = await api<MeritHome | Refused>(session, "merit_home", { p_intake_id: asked });
  if (!data.granted) return meritRefused(session, roles, lang, title, t("mlNoAccess"), data.code);
  const intake = data.intakes.find((i) => i.id === data.intake_id);
  if (!intake) return meritRefused(session, roles, lang, title, t("noIntake"));

  // For the director the drafts that wait come first; otherwise as the database orders them, by programme.
  const waits = (r: HomeRow) => (roles.includes("DIR") && r.state === "draft" ? 0 : 1);
  const rows = [...data.rows].sort((a, b) => waits(a) - waits(b));

  return meritFrame(
    session,
    roles,
    title,
    <div className="md:pt-3">
      <PageHeader title={title} sub={mfill(t("sub"), { year: intake.academic_year, day: fmtDate(new Date(), lang) })} hideTitleOnPhone />
      {roles.includes("MOF") ? (
        <MarginRow>
          <a href={`${PAGE}/scores?intake=${intake.id}`} className={LINK}>{t("entranceScores")}</a>
        </MarginRow>
      ) : null}
      {data.intakes.length > 1 ? (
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
      ) : null}
      {rows.length === 0 ? (
        <MarginRow columnClassName="py-4">
          <p className="text-lead text-mut">{t("mlEmpty")}</p>
        </MarginRow>
      ) : (
        <ul className="pb-6">
          {rows.map((r) => {
            const day = r.state === "published" ? r.published_at : r.state === "draft" ? r.generated_at : null;
            return (
              <li key={`${r.programme_id}-${r.quota}`}>
                <MarginRow
                  margin={day ? <MarginNote strong={fmtDM(day, lang)}>{t(r.state === "published" ? "mPublished" : "mDraft")}</MarginNote> : null}
                  marginClassName="pt-4"
                  columnClassName="border-t border-line pt-1 pb-3"
                >
                  <a href={`${PAGE}/${r.programme_id}?intake=${intake.id}&quota=${r.quota}`} className="inline-flex min-h-11 items-center font-serif text-name font-semibold text-pri underline underline-offset-4">
                    {r.name[lang]}
                    {r.quota === "general" ? "" : `, ${quotaName(lang, r.quota)}`}
                  </a>
                  <p className="text-lead">{homeState(r, lang)}</p>
                  <p className="mt-0.5 text-small text-mut">{mfill(t("mlQuiet"), { seats: r.seats, ready: r.ready, checking: r.not_ready })}</p>
                </MarginRow>
              </li>
            );
          })}
        </ul>
      )}
    </div>,
  );
}
