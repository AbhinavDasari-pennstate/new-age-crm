import { Button } from "../../../components/ui/button";
import { MarginRow } from "../../../components/ui/margin";
import { parseLang, type Lang } from "../../../lib/messages";
import { pageTitle } from "../../../lib/public-data";
import { link, PublicFrame } from "../../../lib/public-frame";

export const dynamic = "force-dynamic";

// The screen a person sees when the code was right but the phone number or email address already belongs to an account (audit H4).
// It says nothing about whose account it is, or whether it has a profile, and it is the same for every such contact.
const COPY: Record<Lang, { title: string; body: string; signIn: string; again: string }> = {
  en: {
    title: "We could not start an enquiry with that",
    body: "Please sign in if you already have an account. If you do not, start again with a different mobile number, or with an email address.",
    signIn: "Sign in",
    again: "Start again",
  },
  hi: {
    title: "हम उससे पूछताछ शुरू नहीं कर सके",
    body: "अगर आपका पहले से खाता है तो साइन इन करें। अगर नहीं है, तो किसी दूसरे मोबाइल नंबर से या ईमेल पते से फिर शुरू करें।",
    signIn: "साइन इन करें",
    again: "फिर से शुरू करें",
  },
};

export async function generateMetadata({ searchParams }: { searchParams: Promise<{ lang?: string }> }) {
  const lang = parseLang((await searchParams).lang);
  return pageTitle(lang, COPY[lang].title);
}

export default async function Taken({ searchParams }: { searchParams: Promise<{ lang?: string }> }) {
  const lang = parseLang((await searchParams).lang);
  const c = COPY[lang];
  return (
    <PublicFrame lang={lang} path="/enquire/taken" current="enquire">
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{c.title}</h1>
        <p className="mt-2 mb-3 text-lead text-mut">{c.body}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" asChild>
            <a href={lang === "hi" ? "/sign-in?lang=hi" : "/sign-in"}>{c.signIn}</a>
          </Button>
          <Button variant="secondary" asChild>
            <a href={link(lang, "/enquire")}>{c.again}</a>
          </Button>
        </div>
      </MarginRow>
    </PublicFrame>
  );
}
