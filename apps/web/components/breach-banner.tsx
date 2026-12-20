import type { SessionData } from "@newage/core/auth";
import { NOTICE_KEYS } from "@newage/core/breach";
import { ccopy, cfill, itemName } from "../lib/compliance-copy";
import { fmtDate } from "../lib/dates";
import type { Lang } from "../lib/messages";
import { api } from "../lib/session-server";
import { MarginHeading, MarginRow } from "./ui/margin";

type Notice = { breach_id: string; reference: string; notified_at: string; language: string; items: Record<string, string> | null; profile: string | null };

// A notice the college has sent about an incident that involved this person's information (R1-M13). It is the five things the DPO wrote, as they were when it was sent,
// on the person's own page whether or not an email or a text reached them. The words around them are only labels; the college's lawyer owns any further wording.
export async function BreachBanner({ session, lang }: { session: SessionData; lang: Lang }) {
  // A page that cannot read its notices still opens: the banner is an addition to it, never a reason it fails.
  const notices = await api<Notice[]>(session, "my_breach_notices").then((got) => (Array.isArray(got) ? got : []), () => [] as Notice[]);
  if (notices.length === 0) return null;
  const t = ccopy(lang);
  return (
    <section aria-label={t("bnTitle")} data-testid="breach-banner">
      <MarginHeading>{t("bnTitle")}</MarginHeading>
      {notices.map((n) => (
        <MarginRow key={n.breach_id} columnClassName="border-t border-line py-3">
          <p className="text-small text-mut">{cfill(t("bnFrom"), { when: fmtDate(n.notified_at, lang) })}{n.profile ? `. ${cfill(t("bnProfile"), { name: n.profile })}` : ""}</p>
          <dl lang={n.language === "hi" ? "hi" : "en"} className="mt-1 grid gap-2">
            {NOTICE_KEYS.map((k) => (
              <div key={k}>
                <dt className="text-small font-semibold">{itemName(k, lang)}</dt>
                <dd className="text-body">{n.items?.[k] ?? ""}</dd>
              </div>
            ))}
          </dl>
        </MarginRow>
      ))}
    </section>
  );
}
