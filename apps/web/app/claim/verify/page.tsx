import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { MarginRow } from "../../../components/ui/margin";
import { baseConfig } from "../../../lib/config";
import { parseLang, type Lang } from "../../../lib/messages";
import { H1 } from "../../../lib/page-bits";
import { CLAIM_ERRORS, lookup } from "../../../lib/parent-copy";
import { CLAIM_COOKIE, isClaimKeep, PURPOSE_CLAIM } from "../../../lib/parent-flow";
import { link, PublicFrame } from "../../../lib/public-frame";
import { nowSeconds } from "../../../lib/session-server";
import { maskIdentifier, openValue } from "../../../lib/signed";

export const dynamic = "force-dynamic";

const COPY: Record<Lang, { title: string; sent: (to: string) => string; code: string; hint: string; submit: string; other: string }> = {
  en: { title: "Enter your code", sent: (to) => `We sent a code to ${to}.`, code: "Code", hint: "It can take a minute to arrive.", submit: "Confirm and continue", other: "Start again" },
  hi: { title: "अपना कोड लिखें", sent: (to) => `हमने ${to} पर कोड भेजा है।`, code: "कोड", hint: "आने में एक मिनट लग सकता है।", submit: "पुष्टि करें और आगे बढ़ें", other: "फिर से शुरू करें" },
};

export default async function ClaimVerify({ searchParams }: { searchParams: Promise<{ error?: string; wait?: string; lang?: string }> }) {
  const q = await searchParams;
  const lang = parseLang(q.lang);
  const cfg = baseConfig();
  const keep = openValue<unknown>((await cookies()).get(CLAIM_COOKIE)?.value, cfg.sessionSecret, PURPOSE_CLAIM, nowSeconds());
  if (!isClaimKeep(keep)) redirect(link(lang, "/claim"));
  const c = COPY[lang];
  return (
    <PublicFrame lang={lang} path="/claim/verify">
      <MarginRow>
        <H1>{c.title}</H1>
        <p className="mt-2 mb-3 text-lead text-mut">{c.sent(maskIdentifier(keep.contact))}</p>
      </MarginRow>
      <MarginRow columnClassName="pt-1.5">
        <form method="post" action="/api/v1/claim/verify">
          <input type="hidden" name="lang" value={lang} />
          <Input name="code" label={c.code} hint={c.hint} error={lookup(CLAIM_ERRORS, q.error, lang, q.wait)} autoComplete="one-time-code" inputMode="numeric" required />
          <Button variant="primary" wide className="mt-3.5" type="submit">
            {c.submit}
          </Button>
        </form>
        <p className="mt-2">
          <Button variant="quiet" asChild>
            <a href={link(lang, "/claim")}>{c.other}</a>
          </Button>
        </p>
      </MarginRow>
    </PublicFrame>
  );
}
