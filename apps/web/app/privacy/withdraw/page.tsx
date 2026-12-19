import { isWithdrawPurpose, parseWithdrawLink } from "@newage/core/privacy";
import { Button } from "../../../components/ui/button";
import { MarginRow } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { baseConfig } from "../../../lib/config";
import { parseLang } from "../../../lib/messages";
import { SignInFrame } from "../../../lib/portal";
import { pcopy, pfill, purposePhrase } from "../../../lib/privacy-copy";

export const dynamic = "force-dynamic";

type Search = Promise<{ ref?: string; purpose?: string; t?: string; lang?: string; status?: string }>;

// The page a one-tap link in a message footer opens (blueprint 7.30, C-1). A link only shows the question: opening it, or a mail
// scanner fetching it, changes nothing. The one button posts, and the answer comes back to this same address. The link's signature is
// checked on both steps; a link that does not check shows a plain "this link does not work" and nothing about any profile.
export default async function Withdraw({ searchParams }: { searchParams: Search }) {
  const q = await searchParams;
  const lang = parseLang(q.lang);
  const t = pcopy(lang);
  const cfg = baseConfig();
  const url = new URL("https://link.invalid/privacy/withdraw");
  for (const k of ["ref", "purpose", "t", "lang"] as const) if (q[k]) url.searchParams.set(k, q[k] ?? "");
  const link = parseWithdrawLink(cfg.sessionSecret, url);
  const purpose = link && isWithdrawPurpose(link.purpose) ? purposePhrase(link.purpose, lang) : "";
  const status = q.status;
  const result =
    status === "withdrawn" ? { tone: "ok" as const, text: pfill(t("wDone"), { purpose }) }
    : status === "not_given" ? { tone: "plain" as const, text: t("wNotGiven") }
    : status === "failed" ? { tone: "warn" as const, text: t("wFailed") }
    : null;
  const again = lang === "hi" ? "?lang=hi" : "";
  return (
    <SignInFrame lang={lang} path="/privacy/withdraw" query={{ ref: q.ref, purpose: q.purpose, t: q.t, status: q.status }}>
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{link && result ? t("wDoneTitle") : t("wTitle")}</h1>
        {!link ? (
          <>
            <p role="status" className="mt-2 text-lead">
              <StatusText tone="warn">{t("wBad")}</StatusText>
            </p>
            <p className="mt-2 text-body text-mut">{t("wBadNext")}</p>
            <p className="mt-1">
              <a href={`/account/privacy${again}`} className="inline-flex min-h-11 items-center text-pri underline underline-offset-4">{t("wYourPage")}</a>
            </p>
          </>
        ) : result ? (
          <>
            <p role="status" className="mt-2 text-lead" data-testid="withdraw-result">
              <StatusText tone={result.tone}>{result.text}</StatusText>
            </p>
            <p className="mt-1">
              <a href={`/account/privacy${again}`} className="inline-flex min-h-11 items-center text-pri underline underline-offset-4">{t("wYourPage")}</a>
            </p>
          </>
        ) : (
          <>
            <p className="mt-2 mb-3 text-lead">{pfill(t("wLede"), { purpose })}</p>
            <form method="post" action="/privacy/withdraw/apply">
              <input type="hidden" name="ref" value={link.enquiryRef} />
              <input type="hidden" name="purpose" value={link.purpose} />
              <input type="hidden" name="t" value={q.t ?? ""} />
              <input type="hidden" name="lang" value={link.lang} />
              <Button variant="primary" wide type="submit">{t("wButton")}</Button>
            </form>
          </>
        )}
      </MarginRow>
    </SignInFrame>
  );
}
