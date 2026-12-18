import { Button } from "../../../components/ui/button";
import { MarginRow } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { parseLang, signInNotice, staffSignInMessage, type Lang } from "../../../lib/messages";
import { SignInFrame } from "../../../lib/portal";

export const dynamic = "force-dynamic";

const COPY: Record<Lang, { title: string; lede: string; google: string; microsoft: string; applicant: string }> = {
  en: { title: "Staff sign in", lede: "Use the account your college gave you.", google: "Sign in with Google", microsoft: "Sign in with Microsoft", applicant: "Applicant or parent sign in" },
  hi: { title: "स्टाफ़ साइन इन", lede: "अपने कॉलेज से मिला खाता इस्तेमाल करें।", google: "Google से साइन इन करें", microsoft: "Microsoft से साइन इन करें", applicant: "आवेदक या अभिभावक साइन इन" },
};

export default async function StaffSignIn({ searchParams }: { searchParams: Promise<{ error?: string; expired?: string; lang?: string }> }) {
  const q = await searchParams;
  const lang = parseLang(q.lang);
  const c = COPY[lang];
  const notice = signInNotice(q.error, lang) ?? signInNotice(q.expired, lang);
  const error = notice ? null : staffSignInMessage(q.error, lang);
  const hi = lang === "hi" ? "&lang=hi" : "";
  return (
    <SignInFrame lang={lang} path="/staff/sign-in">
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{c.title}</h1>
        <p className="mt-2 mb-3 text-lead text-mut">{c.lede}</p>
        {notice || error ? (
          <p role="status" className="mb-3 text-lead">
            <StatusText tone={error ? "hot" : "warn"}>{notice ?? error}</StatusText>
          </p>
        ) : null}
      </MarginRow>
      <MarginRow columnClassName="flex flex-col gap-3 pt-1.5">
        <Button variant="primary" wide asChild>
          <a href={`/auth/sso?provider=google${hi}`}>{c.google}</a>
        </Button>
        <Button variant="secondary" wide asChild>
          <a href={`/auth/sso?provider=azure${hi}`}>{c.microsoft}</a>
        </Button>
        <p className="mt-1">
          <Button variant="quiet" asChild>
            <a href={lang === "hi" ? "/sign-in?lang=hi" : "/sign-in"}>{c.applicant}</a>
          </Button>
        </p>
      </MarginRow>
    </SignInFrame>
  );
}
