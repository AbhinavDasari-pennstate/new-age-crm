import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { MarginRow } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { baseConfig } from "../../../lib/config";
import { verifyError } from "../../../lib/enquiry-copy";
import { ENQUIRY_COOKIE, isDraft } from "../../../lib/enquiry-draft";
import { link, PublicFrame } from "../../../lib/public-frame";
import { parseLang, resendNotice, type Lang } from "../../../lib/messages";
import { nowSeconds } from "../../../lib/session-server";
import { maskIdentifier, openValue } from "../../../lib/signed";
import { Turnstile } from "../../../lib/turnstile";

export const dynamic = "force-dynamic";

const COPY: Record<Lang, { title: string; sent: (to: string) => string; code: string; hint: string; submit: string; other: string; again: string }> = {
  en: { title: "Enter your code", sent: (to) => `We sent a code to ${to}.`, code: "Code", hint: "It can take a minute to arrive.", submit: "Confirm my enquiry", other: "Change my details", again: "Send the code again" },
  hi: { title: "अपना कोड लिखें", sent: (to) => `हमने ${to} पर कोड भेजा है।`, code: "कोड", hint: "आने में एक मिनट लग सकता है।", submit: "मेरी पूछताछ पक्की करें", other: "मेरी जानकारी बदलें", again: "कोड दोबारा भेजें" },
};

export default async function Verify({ searchParams }: { searchParams: Promise<{ error?: string; wait?: string; lang?: string; resend?: string }> }) {
  const q = await searchParams;
  const lang = parseLang(q.lang);
  const cfg = baseConfig();
  const draft = openValue<unknown>((await cookies()).get(ENQUIRY_COOKIE)?.value, cfg.sessionSecret, "enquiry", nowSeconds());
  if (!isDraft(draft)) redirect(link(lang, "/enquire"));
  const c = COPY[lang];
  const siteKey = process.env.TURNSTILE_SITE_KEY?.trim();
  const again = resendNotice(q.resend, q.wait, lang);
  return (
    <PublicFrame lang={lang} path="/enquire/verify" current="enquire">
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{c.title}</h1>
        <p className="mt-2 mb-3 text-lead text-mut">{c.sent(maskIdentifier(draft.contact).replaceAll(" ", "\u00a0"))}</p>
        {again ? (
          <p role="status" className="mb-3 text-lead">
            <StatusText tone={again.tone}>{again.text}</StatusText>
          </p>
        ) : null}
      </MarginRow>
      <MarginRow columnClassName="pt-1.5">
        <form method="post" action="/api/v1/enquiry/verify">
          <input type="hidden" name="lang" value={lang} />
          <Input name="code" label={c.code} hint={c.hint} error={verifyError(q.error, q.wait, lang)} autoComplete="one-time-code" inputMode="numeric" required />
          <Button variant="primary" wide className="mt-3.5" type="submit">
            {c.submit}
          </Button>
        </form>
        {siteKey ? (
          <form method="post" action="/api/v1/enquiry/resend" className="mt-2">
            <input type="hidden" name="lang" value={lang} />
            <Turnstile siteKey={siteKey} />
            <Button variant="quiet" type="submit">
              {c.again}
            </Button>
          </form>
        ) : null}
        <p className="mt-2">
          <Button variant="quiet" asChild>
            <a href={link(lang, "/enquire")}>{c.other}</a>
          </Button>
        </p>
      </MarginRow>
    </PublicFrame>
  );
}
