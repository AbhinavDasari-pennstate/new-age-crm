import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import type { OtpChannel } from "@newage/core/auth";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { MarginRow } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { baseConfig } from "../../../lib/config";
import { codeWentOnWhatsApp } from "../../../lib/otp-via";
import { parseLang, resendNotice, verifyError, type Lang } from "../../../lib/messages";
import { SignInFrame } from "../../../lib/portal";
import { nowSeconds, OTP_COOKIE } from "../../../lib/session-server";
import { maskIdentifier, openValue } from "../../../lib/signed";
import { Turnstile } from "../../../lib/turnstile";

export const dynamic = "force-dynamic";

const COPY: Record<Lang, { title: string; sent: (to: string) => string; sentWhatsApp: (to: string) => string; code: string; hint: string; signIn: string; other: string; again: string }> = {
  en: { title: "Enter your code", sent: (to) => `We sent a code to ${to}.`, sentWhatsApp: (to) => `The text message did not go through, so we sent the code to ${to} on WhatsApp.`, code: "Code", hint: "It can take a minute to arrive.", signIn: "Sign in", other: "Use a different number or email", again: "Send the code again" },
  hi: { title: "अपना कोड लिखें", sent: (to) => `हमने ${to} पर कोड भेजा है।`, sentWhatsApp: (to) => `टेक्स्ट संदेश नहीं पहुँच सका, इसलिए हमने ${to} पर WhatsApp से कोड भेजा है।`, code: "कोड", hint: "आने में एक मिनट लग सकता है।", signIn: "साइन इन करें", other: "दूसरा नंबर या ईमेल इस्तेमाल करें", again: "कोड दोबारा भेजें" },
};

export default async function Verify({ searchParams }: { searchParams: Promise<{ error?: string; wait?: string; lang?: string; resend?: string }> }) {
  const q = await searchParams;
  const lang = parseLang(q.lang);
  const who = openValue<{ channel: OtpChannel; identifier: string }>((await cookies()).get(OTP_COOKIE)?.value, baseConfig().sessionSecret, "otp", nowSeconds());
  if (!who) redirect(lang === "hi" ? "/sign-in?lang=hi" : "/sign-in");
  const c = COPY[lang];
  const siteKey = process.env.TURNSTILE_SITE_KEY?.trim();
  const again = resendNotice(q.resend, q.wait, lang);
  const onWhatsApp = who.channel === "sms" && (await codeWentOnWhatsApp(who.identifier));
  return (
    <SignInFrame lang={lang} path="/sign-in/verify">
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{c.title}</h1>
        <p className="mt-2 mb-3 text-lead text-mut">{(onWhatsApp ? c.sentWhatsApp : c.sent)(maskIdentifier(who.identifier).replaceAll(" ", "\u00a0"))}</p>
        {again ? (
          <p role="status" className="mb-3 text-lead">
            <StatusText tone={again.tone}>{again.text}</StatusText>
          </p>
        ) : null}
      </MarginRow>
      <MarginRow columnClassName="pt-1.5">
        <form method="post" action="/api/v1/auth/otp/verify">
          <input type="hidden" name="lang" value={lang} />
          <Input name="code" label={c.code} hint={c.hint} error={verifyError(q.error, q.wait, lang)} autoComplete="one-time-code" inputMode="numeric" required />
          <Button variant="primary" wide className="mt-3.5" type="submit">
            {c.signIn}
          </Button>
        </form>
        {siteKey ? (
          <form method="post" action="/api/v1/auth/otp/resend" className="mt-2">
            <input type="hidden" name="lang" value={lang} />
            <Turnstile siteKey={siteKey} />
            <Button variant="quiet" type="submit">
              {c.again}
            </Button>
          </form>
        ) : null}
        <p className="mt-2">
          <Button variant="quiet" asChild>
            <a href={lang === "hi" ? "/sign-in?lang=hi" : "/sign-in"}>{c.other}</a>
          </Button>
        </p>
      </MarginRow>
    </SignInFrame>
  );
}
