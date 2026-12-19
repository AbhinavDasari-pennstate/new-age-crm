import { cookies } from "next/headers";
import { Notice } from "../../../../components/leads/notice";
import { Pick, TextArea, TextBox } from "../../../../components/leads/field";
import { DpoContact } from "../../../../components/privacy/dpo-contact";
import { Button } from "../../../../components/ui/button";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { baseConfig } from "../../../../lib/config";
import { KINDS, kindName, pcopy, pfill, privacyDone, privacyError } from "../../../../lib/privacy-copy";
import { IDENTIFIED_COOKIE, IDENTIFIED_PURPOSE, isIdentified } from "../../../../lib/privacy-server";
import { api, nowSeconds, requireStaff } from "../../../../lib/session-server";
import { openValue } from "../../../../lib/signed";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };

// Taking a request over the phone or at the desk. The person gives their enquiry reference; a code goes to the contact already on that
// profile (the DPO sees a mask, never the number); the person reads it out. Only then can the request be recorded, and a wrong pair is
// refused and logged. The reference lives in a sealed cookie for fifteen minutes, not in the address.
export default async function NewRequest({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = pcopy(lang);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const held = openValue<unknown>((await cookies()).get(IDENTIFIED_COOKIE)?.value, baseConfig().sessionSecret, IDENTIFIED_PURPOSE, nowSeconds());
  const who2 = isIdentified(held) ? held : null;
  const step = who2 ? who2.step : "start";
  const startOver = (
    <form method="post" action="/staff/privacy/action" className="mt-1">
      <input type="hidden" name="intent" value="identify_reset" />
      <Button variant="quiet" type="submit">{t("startOver")}</Button>
    </form>
  );

  return (
    <StaffFrame session={session} roles={roles} current="/staff/privacy" title={t("newTitle")}>
      <PageHeader title={t("newTitle")} sub={t("newSub")} hideTitleOnPhone />
      <Notice done={privacyDone(q.done, lang)} error={privacyError(q.error, lang)} />
      <MarginHeading>{step === "start" ? t("stepOne") : step === "code" ? t("stepTwo") : t("stepThree")}</MarginHeading>
      {step === "start" ? (
        <MarginRow margin={<MarginNote strong="1" />} columnClassName="pb-4">
          <form method="post" action="/staff/privacy/action" className="grid max-w-md gap-3">
            <input type="hidden" name="intent" value="identify_start" />
            <TextBox name="ref" label={t("refLabel")} hint={t("refHint")} placeholder="NA-27-000123" autoComplete="off" required pattern="[Nn][Aa]-[0-9]{2}-[0-9]{6}" />
            <div>
              <Button variant="primary" type="submit">{t("sendCode")}</Button>
            </div>
          </form>
        </MarginRow>
      ) : step === "code" && who2 ? (
        <MarginRow margin={<MarginNote strong="2" />} columnClassName="pb-4">
          <p className="mb-3 text-lead">
            {t("codeSentTo")} <b className="font-semibold tabular-nums">{who2.step === "code" ? who2.masked : ""}</b>.
          </p>
          <form method="post" action="/staff/privacy/action" className="grid max-w-md gap-3">
            <input type="hidden" name="intent" value="identify_check" />
            <TextBox name="code" label={t("codeLabel")} autoComplete="off" inputMode="numeric" required />
            <div>
              <Button variant="primary" type="submit">{t("checkCode")}</Button>
            </div>
          </form>
          {startOver}
        </MarginRow>
      ) : who2 && who2.step === "ok" ? (
        <MarginRow margin={<MarginNote strong="3" />} columnClassName="pb-4">
          <p className="mb-3 text-lead">{pfill(t("verifiedLine"), { ref: who2.ref })}</p>
          <form method="post" action="/staff/privacy/action" className="grid max-w-md gap-3">
            <input type="hidden" name="intent" value="create_request" />
            <Pick name="kind" label={t("kindLabel")} defaultValue="access">
              {KINDS.map((k) => (
                <option key={k} value={k}>{kindName(k, lang)}</option>
              ))}
            </Pick>
            <TextArea name="details" label={t("detailsLabel")} hint={t("detailsHint")} maxLength={4000} />
            <div>
              <Button variant="primary" type="submit" wrap>{t("createRequest")}</Button>
            </div>
          </form>
          {startOver}
        </MarginRow>
      ) : null}
      <DpoContact lang={lang} />
    </StaffFrame>
  );
}
