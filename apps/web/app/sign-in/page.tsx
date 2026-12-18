import { Button } from "../../components/ui/button";
import { Icon } from "../../components/ui/icon";
import { Input, TelInput } from "../../components/ui/input";
import { MarginRow } from "../../components/ui/margin";
import { StatusText } from "../../components/ui/status-text";
import { parseLang, signInError, signInNotice, type Lang } from "../../lib/messages";
import { SignInFrame } from "../../lib/portal";
import { Turnstile } from "../../lib/turnstile";

export const dynamic = "force-dynamic";

type Copy = Record<"title" | "lede" | "phone" | "phoneHint" | "phonePlaceholder" | "email" | "emailHint" | "send" | "useEmail" | "usePhone" | "staff" | "notSetUp" | "lock", string>;
const COPY: Record<Lang, Copy> = {
  en: {
    title: "Sign in",
    lede: "We send you a one-time code. There is no password to remember.",
    phone: "Your mobile number",
    phoneHint: "We use it only to send you a one-time code.",
    phonePlaceholder: "10 digit number",
    email: "Your email address",
    emailHint: "We use it only to send you a one-time code.",
    send: "Send code",
    useEmail: "Use email instead",
    usePhone: "Use a mobile number instead",
    staff: "College staff: sign in with your college account",
    notSetUp: "Sign-in is not set up on this server.",
    lock: "Your number and email are used only to sign you in.",
  },
  hi: {
    title: "साइन इन करें",
    lede: "हम आपको एक बार का कोड भेजेंगे। कोई पासवर्ड याद रखने की ज़रूरत नहीं।",
    phone: "आपका मोबाइल नंबर",
    phoneHint: "इसका इस्तेमाल सिर्फ़ एक बार का कोड भेजने के लिए होगा।",
    phonePlaceholder: "10 अंकों का नंबर",
    email: "आपका ईमेल पता",
    emailHint: "इसका इस्तेमाल सिर्फ़ एक बार का कोड भेजने के लिए होगा।",
    send: "कोड भेजें",
    useEmail: "ईमेल से साइन इन करें",
    usePhone: "मोबाइल नंबर से साइन इन करें",
    staff: "कॉलेज स्टाफ: अपने कॉलेज खाते से साइन इन करें",
    notSetUp: "इस सर्वर पर साइन इन अभी चालू नहीं है।",
    lock: "आपका नंबर और ईमेल सिर्फ़ साइन इन के लिए इस्तेमाल होते हैं।",
  },
};

type Search = Promise<{ error?: string; wait?: string; expired?: string; lang?: string; by?: string }>;

export default async function SignIn({ searchParams }: { searchParams: Search }) {
  const q = await searchParams;
  const lang = parseLang(q.lang);
  const by = q.by === "email" ? "email" : "phone";
  const c = COPY[lang];
  const siteKey = process.env.TURNSTILE_SITE_KEY?.trim();
  const error = signInError(q.error, by, q.wait, lang);
  const notice = signInNotice(q.error, lang) ?? signInNotice(q.expired, lang);
  const other = by === "phone" ? "email" : "phone";
  const switchHref = `/sign-in?by=${other}${lang === "hi" ? "&lang=hi" : ""}`;
  return (
    <SignInFrame lang={lang} path="/sign-in" query={{ by: by === "email" ? "email" : undefined }}>
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{c.title}</h1>
        <p className="mt-2 mb-3 text-lead text-mut">{c.lede}</p>
        {notice ? (
          <p role="status" className="mb-3 text-lead">
            <StatusText tone="warn">{notice}</StatusText>
          </p>
        ) : null}
      </MarginRow>
      <MarginRow columnClassName="pt-1.5">
        {!siteKey ? (
          <p role="status" className="text-lead">
            <StatusText tone="hot">{c.notSetUp}</StatusText>
          </p>
        ) : (
          <form method="post" action="/api/v1/auth/otp/request">
            <input type="hidden" name="channel" value={by === "email" ? "email" : "sms"} />
            <input type="hidden" name="lang" value={lang} />
            {by === "email" ? (
              <Input type="email" name="identifier" label={c.email} hint={c.emailHint} error={error} autoComplete="email" inputMode="email" required />
            ) : (
              <TelInput name="identifier" label={c.phone} placeholder={c.phonePlaceholder} hint={c.phoneHint} error={error} autoComplete="tel-national" required />
            )}
            <Turnstile siteKey={siteKey} />
            <Button variant="primary" wide className="mt-3.5" type="submit">
              {c.send}
            </Button>
          </form>
        )}
        <p className="mt-3.5 flex gap-2 text-small text-mut">
          <Icon name="lock" />
          <span>{c.lock}</span>
        </p>
        <p className="mt-2">
          <Button variant="quiet" asChild>
            <a href={switchHref}>{by === "phone" ? c.useEmail : c.usePhone}</a>
          </Button>
        </p>
        <p>
          <Button variant="quiet" asChild>
            <a href="/staff/sign-in">{c.staff}</a>
          </Button>
        </p>
      </MarginRow>
    </SignInFrame>
  );
}
