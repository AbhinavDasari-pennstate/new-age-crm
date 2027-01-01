import { cookies } from "next/headers";
import { CampaignDraftForm, usableTexts } from "../../../../components/campaigns/draft-form";
import { Notice } from "../../../../components/leads/notice";
import { MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { CAMPAIGN_FORM_COOKIE, keptCampaignForm } from "../../../../lib/campaign-form";
import { listCampaigns } from "../../../../lib/campaigns-api";
import { CAMPAIGNS } from "../../../../lib/campaigns";
import { campaignError, cmtext, type CampaignKey } from "../../../../lib/campaigns-copy";
import { baseConfig } from "../../../../lib/config";
import { listSavedViews } from "../../../../lib/leads-api";
import { listTemplates } from "../../../../lib/messaging-api";
import { api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const LINK = "inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4";

export default async function NewCampaign({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = (k: CampaignKey) => cmtext(lang, k);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  // The database says who may draft; the list is the cheapest question that answers it.
  const may = await listCampaigns(session);
  const [views, templates] = may.granted ? await Promise.all([listSavedViews(session), listTemplates(session)]) : [[], []];
  const texts = usableTexts(templates);
  const kept = q.error ? keptCampaignForm((await cookies()).get(CAMPAIGN_FORM_COOKIE)?.value, baseConfig().sessionSecret) : null;
  const typed = kept && kept.intent === "save" && kept.id === "" ? kept : null;

  const nothing = (said: string, href?: string, link?: string) => (
    <MarginRow columnClassName="py-3">
      <p className="text-lead">{said}</p>
      {href ? <a href={href} className={LINK}>{link}</a> : null}
    </MarginRow>
  );

  return (
    <StaffFrame session={session} roles={roles} current={CAMPAIGNS} title={t("newCampaign")}>
      <PageHeader title={t("newCampaign")} hideTitleOnPhone />
      <Notice error={campaignError(q.error, lang)} />
      <MarginRow>
        <a href={CAMPAIGNS} className="inline-flex min-h-11 items-center font-semibold text-pri hover:underline">{t("back")}</a>
      </MarginRow>
      {!may.granted ? (
        <MarginRow columnClassName="py-3">
          <p role="status" className="text-lead">
            <StatusText tone="warn">{t(may.code === "mfa_required" ? "mfa" : "refused")}</StatusText>
          </p>
        </MarginRow>
      ) : views.length === 0 ? (
        nothing(t("noViews"), "/staff/leads", t("toLeads"))
      ) : texts.length === 0 ? (
        nothing(t("noTexts"), "/staff/setup/templates", t("toTemplates"))
      ) : (
        <MarginRow columnClassName="pt-2">
          <CampaignDraftForm lang={lang} views={views} texts={texts} values={typed ?? { name: "", view_id: "", template_id: "" }} error={typed ? q.error : undefined} />
        </MarginRow>
      )}
    </StaffFrame>
  );
}
