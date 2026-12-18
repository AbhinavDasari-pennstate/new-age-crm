import { MarginRow } from "../../components/ui/margin";
import { parseLang, type Lang } from "../../lib/messages";
import { LogOut, SignInFrame } from "../../lib/portal";
import { requireSession } from "../../lib/session-server";

export const dynamic = "force-dynamic";

const COPY: Record<Lang, { title: string; body: string; out: string }> = {
  en: { title: "You are signed in", body: "Your application will appear here.", out: "Log out on this device" },
  hi: { title: "आप साइन इन हैं", body: "आपका आवेदन यहाँ दिखेगा।", out: "इस डिवाइस पर लॉग आउट करें" },
};

// The applicant's home is built in R1-M6. Until then a signed-in applicant lands here and can log out.
export default async function Account({ searchParams }: { searchParams: Promise<{ lang?: string }> }) {
  const session = await requireSession("applicant");
  const q = await searchParams;
  const lang = q.lang ? parseLang(q.lang) : (session.lang ?? "en");
  const c = COPY[lang];
  return (
    <SignInFrame lang={lang} path="/account">
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{c.title}</h1>
        <p className="mt-2 mb-3 text-lead text-mut">{c.body}</p>
        <LogOut label={c.out} />
      </MarginRow>
    </SignInFrame>
  );
}
