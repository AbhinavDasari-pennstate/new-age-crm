import { Notice } from "../../../../components/leads/notice";
import { Button } from "../../../../components/ui/button";
import { MarginNote, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { fmtCount } from "../../../../lib/count";
import { fmtDM } from "../../../../lib/dates";
import { erasureApprovals } from "../../../../lib/privacy-api";
import { pcopy, pfill, privacyDone, privacyError } from "../../../../lib/privacy-copy";
import { api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };

// The second person on an erasure. The director sees the reference, who sent it and when it is due, and nothing about the person: the
// profile is restricted the moment this is approved, and the database refuses an approval by the one who sent it.
export default async function Approvals({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = pcopy(lang);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const list = await erasureApprovals(session);

  return (
    <StaffFrame session={session} roles={roles} current="/staff/privacy/approvals" title={t("appTitle")}>
      <PageHeader title={t("appTitle")} sub={t("appSub")} hideTitleOnPhone />
      <Notice done={privacyDone(q.done, lang)} error={privacyError(q.error, lang)} />
      {list === null ? (
        <MarginRow columnClassName="pt-3">
          <p role="status" className="text-lead"><StatusText tone="warn">{privacyError("not_permitted", lang)}</StatusText></p>
        </MarginRow>
      ) : list.length === 0 ? (
        <MarginRow columnClassName="py-4">
          <p className="text-lead text-mut">{t("appNone")}</p>
        </MarginRow>
      ) : (
        <ul>
          {list.map((a) => (
            <li key={a.request_id}>
              <MarginRow margin={<MarginNote strong={fmtDM(a.due_at, lang)}>{t("dueBy")}</MarginNote>} marginClassName="pt-3" columnClassName="border-t border-line py-3">
                <p className="font-sans text-name font-semibold tabular-nums" data-testid="approval-ref">{a.enquiry_ref}</p>
                <p className="text-mut">
                  {t("appFirst")} {a.first_approver_name ?? "-"}, {a.profiles === 1 ? t("appProfilesOne") : pfill(t("appProfiles"), { n: fmtCount(a.profiles) })}
                </p>
                {a.legal_hold ? <p className="text-lead"><StatusText tone="hot">{t("appHold")}</StatusText></p> : null}
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                  {(a.legal_hold ? (["refuse"] as const) : (["approve", "refuse"] as const)).map((d) => (
                    <form key={d} method="post" action="/staff/privacy/action">
                      <input type="hidden" name="intent" value="decide" />
                      <input type="hidden" name="request" value={a.request_id} />
                      <input type="hidden" name="decision" value={d} />
                      <Button variant={d === "approve" ? "primary" : "quiet"} type="submit" wrap>{d === "approve" ? t("appApprove") : t("appRefuse")}</Button>
                    </form>
                  ))}
                </div>
              </MarginRow>
            </li>
          ))}
        </ul>
      )}
      <MarginRow columnClassName="pt-2 pb-4">
        <p className="text-note text-mut">{t("appNote")}</p>
      </MarginRow>
    </StaffFrame>
  );
}
