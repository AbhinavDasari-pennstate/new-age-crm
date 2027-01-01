import type { SessionData } from "@newage/core/auth";
import { at } from "../../lib/apply-copy";
import type { Admissions } from "../../lib/config";
import { fmtLong } from "../../lib/dates";
import type { Lang } from "../../lib/messages";
import type { MyPayments } from "../../lib/payments";
import { onlineOpen } from "../../lib/payments-server";
import { pt } from "../../lib/portal-copy";
import { api } from "../../lib/session-server";
import { MarginRow } from "../ui/margin";
import { DayNote } from "./day-note";
import { PayLists } from "./payments";

// What a parent linked by an adult sees of them (blueprint 4.4): fees due and payments as api.my_payments gives them to whoever may pay,
// the offer as api.linked_profile names it, and nothing else. A refusal (the link was ended) shows nothing.
type Linked =
  | { granted: false; code: string }
  | {
      granted: true;
      offers: { programme: { en: string; hi: string }; status: "issued" | "accepted" | "declined" | "lapsed" | "withdrawn"; issued_at: string; expires_at: string | null; has_letter: boolean }[];
    };

function Head({ children }: { children: string }) {
  return (
    <MarginRow>
      <h3 className="pt-2 font-serif text-name font-semibold">{children}</h3>
    </MarginRow>
  );
}

export async function LinkedView({ session, lang, leadId, admissions }: { session: SessionData; lang: Lang; leadId: string; admissions: Admissions | null }) {
  const [v, money] = await Promise.all([
    api<Linked>(session, "linked_profile", { p_lead_id: leadId }).catch(() => null),
    api<MyPayments>(session, "my_payments", { p_lead_id: leadId }).catch(() => null),
  ]);
  if (!v || (v.granted && !money?.granted)) {
    return (
      <MarginRow>
        <p className="text-lead text-mut">{at(lang, "unavailable")}</p>
      </MarginRow>
    );
  }
  if (!v.granted || !money?.granted) return null;
  if (!money.due.length && !money.payments.length && !v.offers.length) {
    return (
      <MarginRow>
        <p className="text-lead text-mut">{pt(lang, "nothingYet")}</p>
      </MarginRow>
    );
  }
  return (
    <div data-testid="linked-view">
      <PayLists v={money} lang={lang} online={onlineOpen(money)} admissions={admissions} child={leadId} heading={(text) => <Head>{text}</Head>} />
      {v.offers.length ? (
        <>
          <Head>{pt(lang, "offer")}</Head>
          {v.offers.map((o, i) => (
            <MarginRow key={i} margin={<DayNote at={o.issued_at} lang={lang} />} marginClassName="pt-[9px]">
              <p className="py-1 text-lead">{o.programme[lang]}</p>
              <p className="text-body text-mut">{pt(lang, `offer_${o.status}`)}</p>
              {o.status === "issued" && o.expires_at ? <p className="text-body text-mut">{pt(lang, "answerBy", { date: fmtLong(o.expires_at, lang) })}</p> : null}
              {o.has_letter ? <p className="text-body text-mut">{pt(lang, "letter")}</p> : null}
            </MarginRow>
          ))}
        </>
      ) : null}
    </div>
  );
}
