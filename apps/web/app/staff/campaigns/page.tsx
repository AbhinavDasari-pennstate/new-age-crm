import type { ReactNode } from "react";
import { Notice } from "../../../components/leads/notice";
import { Button } from "../../../components/ui/button";
import { MarginNote, MarginRow, PageHeader } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { listCampaigns } from "../../../lib/campaigns-api";
import { CAMPAIGNS, stateLine } from "../../../lib/campaigns";
import { campaignError, cmtext, type CampaignKey } from "../../../lib/campaigns-copy";
import { fmtCount } from "../../../lib/count";
import { fmtDM } from "../../../lib/dates";
import { text } from "../../../lib/leads-copy";
import { api, requireStaff } from "../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../lib/staff-frame";
import { CHANNEL_KEY } from "../../../lib/templates";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };

// Every campaign of the college: its state, its channel and view, and for what was sent how many it reached. Counts only.
export default async function Campaigns({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = (k: CampaignKey) => cmtext(lang, k);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const data = await listCampaigns(session);
  const frame = (children: ReactNode, actions?: ReactNode) => (
    <StaffFrame session={session} roles={roles} current={CAMPAIGNS} title={t("title")}>
      <PageHeader title={t("title")} hideTitleOnPhone actions={actions} />
      <Notice error={campaignError(q.error, lang)} />
      {children}
    </StaffFrame>
  );
  if (!data.granted)
    return frame(
      <MarginRow columnClassName="py-4">
        <p role="status" className="text-lead">
          <StatusText tone="warn">{t(data.code === "mfa_required" ? "mfa" : "refused")}</StatusText>
        </p>
      </MarginRow>,
    );

  const now = new Date();
  const add = (
    <Button variant="primary" asChild>
      <a href={`${CAMPAIGNS}/new`}>{t("newCampaign")}</a>
    </Button>
  );
  if (data.campaigns.length === 0)
    return frame(
      <MarginRow columnClassName="border-t border-line py-4">
        <p className="text-lead text-mut">{t("empty")}</p>
        <div className="mt-3">{add}</div>
      </MarginRow>,
    );

  return frame(
    <ul>
      {data.campaigns.map((c) => (
        <li key={c.id}>
          <MarginRow margin={<MarginNote strong={fmtDM(c.sent_at ?? c.created_at, lang)}>{c.sent_at ? c.sent_by_name : c.created_by_name}</MarginNote>} marginClassName="pt-3" columnClassName="border-t border-line">
            <a href={`${CAMPAIGNS}/${c.id}`} className="block min-h-11 py-2.5 text-body text-ink hover:underline">
              <span className="block text-name font-semibold [overflow-wrap:anywhere]">{c.name}</span>
              <span className="block">
                <span className="font-semibold">{stateLine(lang, c, now)}</span>
                <span className="text-mut">{`, ${text(lang, CHANNEL_KEY[c.channel])}, ${t(c.language === "hi" ? "hindi" : "english")}`}</span>
              </span>
              <span className="block text-mut [overflow-wrap:anywhere]">{c.view_name}</span>
              {c.state === "draft" ? null : (
                <span className="mt-1 flex flex-wrap gap-x-5 tabular-nums">
                  {(["audience", "sent", "delivered"] as const).map((k) => (
                    <span key={k} data-figure={k}>
                      {t(k)} <span className="font-semibold">{fmtCount(c[k] ?? 0)}</span>
                    </span>
                  ))}
                </span>
              )}
            </a>
          </MarginRow>
        </li>
      ))}
    </ul>,
    add,
  );
}
