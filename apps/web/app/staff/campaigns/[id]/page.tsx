import { messagingOn, previewBody } from "@newage/core/messaging";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { CampaignDraftForm, usableTexts } from "../../../../components/campaigns/draft-form";
import { FallingTable } from "../../../../components/campaigns/falling-table";
import { Notice } from "../../../../components/leads/notice";
import { Button } from "../../../../components/ui/button";
import { Figures } from "../../../../components/ui/figures";
import { Input } from "../../../../components/ui/input";
import { MarginHeading, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { CAMPAIGN_FORM_COOKIE, keptCampaignForm, type CampaignFormValues } from "../../../../lib/campaign-form";
import { readCampaign, type CampaignData, type Count } from "../../../../lib/campaigns-api";
import { ACTION, audienceTable, CAMPAIGNS, dateTime, filterLines, startsLater, stateLine } from "../../../../lib/campaigns";
import { campaignDone, campaignError, cmfill, cmtext, type CampaignKey } from "../../../../lib/campaigns-copy";
import { failureLines, percent } from "../../../../lib/communications-api";
import { kfill, ktext } from "../../../../lib/communications-copy";
import { baseConfig } from "../../../../lib/config";
import { fmtCount } from "../../../../lib/count";
import { listAssignees, listProgrammes, listSavedViews, listStages, listTeams } from "../../../../lib/leads-api";
import { reasonName, sourceName, stageName, text } from "../../../../lib/leads-copy";
import type { Lang } from "../../../../lib/messages";
import { listTemplates } from "../../../../lib/messaging-api";
import { api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";
import { CHANNEL_KEY } from "../../../../lib/templates";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEND_CODES = ["bad_time"];
const TEST_CODES = ["no_profile", "test_waiting", "lead_unavailable", "no_contact", "marketing_blocked", "minor_marketing", "withdrawn", "no_opt_in", "no_opt_in_for_number", "handover_open"];

// The text as the person gets it: the reference and the link that stops these messages stand as words in brackets.
function Message({ lang, campaign }: { lang: Lang; campaign: CampaignData["campaign"] }) {
  const said = campaign.language;
  return (
    <>
      <MarginHeading>{cmtext(lang, "messageHeading")}</MarginHeading>
      <MarginRow columnClassName="pb-3">
        <div lang={said} className="max-w-2xl [overflow-wrap:anywhere]">
          {campaign.subject ? <p className="text-lead font-semibold">{campaign.subject}</p> : null}
          <p className="whitespace-pre-wrap text-lead">{previewBody({ channel: campaign.channel, body: campaign.text }, said === "hi" ? "[संदर्भ]" : "[reference]")}</p>
        </div>
      </MarginRow>
    </>
  );
}

// Why some did not go, or failed, in words, the lines of each list adding up to its own figure.
function Why({ lang, heading, counts, which }: { lang: Lang; heading: string; counts: Count[]; which: "not_sent" | "failed" }) {
  const total = counts.reduce((sum, c) => sum + c.n, 0);
  if (total === 0) return null;
  return (
    <>
      <MarginHeading>{heading}</MarginHeading>
      <MarginRow columnClassName="pb-3">
        <ul data-why={which}>
          {failureLines(lang, counts, total).map((f) => (
            <li key={f.words}>{kfill(ktext(lang, "whyLine"), { words: f.words, n: fmtCount(f.n) })}</li>
          ))}
        </ul>
      </MarginRow>
    </>
  );
}

export default async function CampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = (k: CampaignKey) => cmtext(lang, k);
  const q = await searchParams;
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const data = await readCampaign(session, id);

  const frame = (title: string, children: ReactNode) => (
    <StaffFrame session={session} roles={roles} current={CAMPAIGNS} title={title}>
      <PageHeader title={<span className="[overflow-wrap:anywhere]">{title}</span>} hideTitleOnPhone />
      <Notice done={campaignDone(q.done, lang)} error={campaignError(q.error, lang)} />
      <MarginRow>
        <a href={CAMPAIGNS} className="inline-flex min-h-11 items-center font-semibold text-pri hover:underline">{t("back")}</a>
      </MarginRow>
      {children}
    </StaffFrame>
  );
  if (!data.granted)
    return frame(
      t("title"),
      <MarginRow columnClassName="py-3">
        <p role="status" className="text-lead">
          <StatusText tone="warn">{t(data.code === "mfa_required" ? "mfa" : "refused")}</StatusText>
        </p>
      </MarginRow>,
    );
  if (data.code === "not_found") notFound();
  const { campaign: c, may_send, seen, draft, figures, tests, template } = data as CampaignData;
  const now = new Date();
  const sendOn = messagingOn(process.env as Record<string, string | undefined>);
  const head = (
    <>
      <p data-state className="text-name font-semibold">{stateLine(lang, { state: c.state, waiting: figures?.waiting ?? null, scheduled_at: c.scheduled_at }, now)}</p>
      <p className="text-body text-mut [overflow-wrap:anywhere]">{`${text(lang, CHANNEL_KEY[c.channel])}, ${t(c.language === "hi" ? "hindi" : "english")}${c.template_name ? `, ${c.template_name}` : ""}`}</p>
    </>
  );
  const kept: CampaignFormValues | null = q.error ? keptCampaignForm((await cookies()).get(CAMPAIGN_FORM_COOKIE)?.value, baseConfig().sessionSecret) : null;
  const typed = kept && kept.id === id ? kept : null;
  const said = (intent: string, codes: string[]): string | undefined => (typed?.intent === intent && q.error && codes.includes(q.error) ? (campaignError(q.error, lang) ?? undefined) : undefined);

  if (c.state !== "draft" && figures) {
    const replied = figures.replied;
    const notMeasured = <span className="text-note text-mut">{t("notMeasured")}</span>;
    // One fixed width for every value, never a least one: each row is its own grid, so a value drawn wider would push its label out of line.
    const value = (v: number | ReactNode) => <span className="block w-30">{typeof v === "number" ? fmtCount(v) : v}</span>;
    // It was pressed for later: a start later than the press. "Send now" stamps both the same.
    const wasScheduled = c.sent_at !== null && startsLater(c.scheduled_at, new Date(c.sent_at));
    const leaving = c.state === "sent" && !startsLater(c.scheduled_at, now) && figures.waiting > 0;
    const share = percent(figures.delivered, figures.sent);
    const leftOut = figures.left_out.reduce((sum, x) => sum + x.n, 0);
    return frame(
      c.name,
      <>
        <MarginRow columnClassName="pt-1">
          {head}
          {leaving ? <p className="text-note text-mut">{t(sendOn ? "window" : "sendingOff")}</p> : null}
          {c.sent_at ? (
            <p className="text-body">
              {wasScheduled
                ? cmfill(t("scheduledBy"), { name: c.sent_by_name ?? "", when: dateTime(c.sent_at, lang), start: dateTime(c.scheduled_at!, lang) })
                : cmfill(t("sentBy"), { name: c.sent_by_name ?? "", when: dateTime(c.sent_at, lang) })}
            </p>
          ) : null}
          {c.state === "stopped" && c.stopped_at ? <p className="text-body">{cmfill(t("stoppedBy"), { name: c.stopped_by_name ?? "", when: dateTime(c.stopped_at, lang) })}</p> : null}
        </MarginRow>
        <MarginHeading>{t("figuresHeading")}</MarginHeading>
        <MarginRow columnClassName="pb-2">
          <div className="max-w-md">
            <Figures
              items={[
                { label: t("audience"), value: value(figures.audience) },
                { label: t("waiting"), value: value(figures.waiting) },
                { label: t("sent"), value: value(figures.sent) },
                { label: t("delivered"), value: value(figures.delivered), compare: share === null ? undefined : cmfill(t("ofSent"), { p: share }) },
                { label: t("failed"), value: value(figures.failed) },
                { label: t("replied"), value: value(replied === null ? notMeasured : replied) },
                { label: t("leadsCreated"), value: value(notMeasured) },
                { label: t("applications"), value: value(notMeasured) },
              ]}
            />
          </div>
          <p className="max-w-2xl text-note text-mut">{t("notRecorded")}</p>
        </MarginRow>
        <Why lang={lang} which="not_sent" heading={t("whyHeading")} counts={figures.not_sent} />
        <Why lang={lang} which="failed" heading={ktext(lang, "whyFailed")} counts={figures.failed_codes} />
        <MarginHeading>{t("leftHeading")}</MarginHeading>
        <MarginRow columnClassName="pb-3">
          <FallingTable lang={lang} lines={audienceTable(lang, figures.audience + leftOut, figures.left_out, c.channel)} />
        </MarginRow>
        <Message lang={lang} campaign={c} />
        {may_send && c.state === "sent" && figures.waiting > 0 ? (
          <MarginRow columnClassName="pt-4">
            <form method="post" action={ACTION} className="grid max-w-2xl gap-2 border-t border-line pt-3">
              <input type="hidden" name="intent" value="stop" />
              <input type="hidden" name="id" value={c.id} />
              <p className="text-body text-mut">{t("stopLine")}</p>
              <div>
                <Button type="submit" wrap>{t("stop")}</Button>
              </div>
            </form>
          </MarginRow>
        ) : null}
      </>,
    );
  }

  // A draft. Its words and names for the filters: a list this person may not read comes back empty, and the filter says "one person".
  const [views, templates, stages, assignees, programmes, teams] = await Promise.all([
    listSavedViews(session),
    listTemplates(session),
    listStages(session),
    listAssignees(session),
    listProgrammes(session),
    listTeams(session),
  ]);
  const byId = (all: { id: string; name: string }[]) => (want: string) => all.find((x) => x.id === want)?.name ?? null;
  const filtering = filterLines(lang, c.filters, {
    stage: (code) => stageName(stages, code, lang),
    subReason: (code) => reasonName(stages, c.filters.stage ?? "", code, lang) ?? code,
    source: (code) => sourceName(code, lang),
    programme: byId(programmes),
    owner: byId(assignees),
    team: byId(teams),
  });
  const audience = draft?.audience ?? null;
  const texts = usableTexts(templates);
  const editing = typed?.intent === "save" ? typed : null;
  const waiting = tests.waiting + tests.sent;

  return frame(
    c.name,
    <>
      <MarginRow columnClassName="pt-1">
        {head}
        {draft ? null : (
          <p role="status" className="mt-2 text-lead">
            <StatusText tone="warn">{campaignError(template.code ?? "template_unavailable", lang)}</StatusText>
          </p>
        )}
      </MarginRow>
      {draft ? (
        <>
          <MarginHeading>{t("audienceHeading")}</MarginHeading>
          <MarginRow columnClassName="pb-2">
            <p className="text-lead font-semibold [overflow-wrap:anywhere]">{cmfill(t("savedView"), { view: c.view_name })}</p>
            <ul data-filters className="mb-2 text-body text-mut [overflow-wrap:anywhere]">
              {filtering.length === 0 ? <li>{t("noFilter")}</li> : filtering.map((line) => <li key={line}>{line}</li>)}
            </ul>
            {audience === null ? (
              <p className="text-lead">{t("tooMany")}</p>
            ) : (
              <FallingTable lang={lang} lines={audienceTable(lang, draft.in_view, draft.left_out, c.channel)} />
            )}
            {audience !== null && audience > 0 && c.channel === "sms" ? <p className="mt-2 max-w-2xl text-note text-mut">{t("smsDnd")}</p> : null}
          </MarginRow>
        </>
      ) : null}
      <Message lang={lang} campaign={c} />
      {draft && may_send && !sendOn ? (
        <>
          <MarginHeading>{t("sendHeading")}</MarginHeading>
          <MarginRow columnClassName="pb-3">
            <p className="text-lead">{t("sendingOff")}</p>
          </MarginRow>
        </>
      ) : null}
      {draft && may_send && sendOn ? (
        <>
          <MarginHeading>{t("testHeading")}</MarginHeading>
          <MarginRow columnClassName="pb-3">
            <form method="post" action={ACTION} className="grid max-w-sm grid-cols-1 gap-3">
              <input type="hidden" name="intent" value="test" />
              <input type="hidden" name="id" value={c.id} />
              <input type="hidden" name="seen" value={seen} />
              <Input label={t("ref")} name="ref" required autoComplete="off" defaultValue={typed?.intent === "test" ? typed.ref : ""} hint={said("test", TEST_CODES) ? undefined : t("refHint")} error={said("test", TEST_CODES)} />
              <div>
                <Button type="submit">{t("sendTest")}</Button>
              </div>
            </form>
            {waiting > 0 ? <p data-tests className="mt-2 text-body">{cmfill(t("testCounts"), { w: fmtCount(tests.waiting), s: fmtCount(tests.sent) })}</p> : null}
            {tests.not_sent.length > 0 ? (
              <ul className="text-body text-mut">
                {failureLines(lang, tests.not_sent, tests.not_sent.reduce((sum, x) => sum + x.n, 0)).map((f) => (
                  <li key={f.words}>{kfill(ktext(lang, "whyLine"), { words: f.words, n: fmtCount(f.n) })}</li>
                ))}
              </ul>
            ) : null}
          </MarginRow>
          {audience === null ? null : (
            <>
              <MarginHeading>{t("sendHeading")}</MarginHeading>
              <MarginRow columnClassName="pb-3">
                {audience === 0 ? (
                  <p className="text-lead">{t("nobody")}</p>
                ) : (
                  <form method="post" action={ACTION} className="grid max-w-sm grid-cols-1 gap-3">
                    <input type="hidden" name="intent" value="send" />
                    <input type="hidden" name="id" value={c.id} />
                    <input type="hidden" name="seen" value={seen} />
                    <Input label={t("startAt")} type="datetime-local" name="at" hint={t("startHint")} defaultValue={typed?.intent === "send" ? typed.at : ""} error={said("send", SEND_CODES)} />
                    <div>
                      <label className="flex min-h-11 items-center gap-3 text-body">
                        <input type="checkbox" name="confirm" value="1" required className="size-5 shrink-0" aria-describedby={said("send", ["confirm"]) ? "confirm-error" : undefined} />
                        {t("read")}
                      </label>
                      {said("send", ["confirm"]) ? <p id="confirm-error" className="text-small font-semibold text-hot">{said("send", ["confirm"])}</p> : null}
                    </div>
                    <div>
                      <Button type="submit" variant="primary" wrap>{audience === 1 ? t("sendOne") : cmfill(t("sendMany"), { n: fmtCount(audience) })}</Button>
                    </div>
                    <p className="text-note text-mut">{t("window")}</p>
                  </form>
                )}
              </MarginRow>
            </>
          )}
        </>
      ) : null}
      {may_send ? null : (
        <MarginRow columnClassName="pt-4">
          <p className="text-lead">{t("managerSends")}</p>
        </MarginRow>
      )}
      <MarginHeading>{t("changeHeading")}</MarginHeading>
      <MarginRow>
        <CampaignDraftForm
          lang={lang}
          views={views}
          texts={texts}
          values={editing ?? { name: c.name, view_id: "", template_id: texts.some((x) => x.id === template.id) ? template.id : "" }}
          error={editing ? q.error : undefined}
          hidden={{ id: c.id, seen }}
          keepView={c.view_name}
        />
      </MarginRow>
    </>,
  );
}
