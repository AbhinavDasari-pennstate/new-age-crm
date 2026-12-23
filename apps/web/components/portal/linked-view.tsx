import type { SessionData } from "@newage/core/auth";
import { formatInr } from "@newage/core/enquiry-client";
import { at } from "../../lib/apply-copy";
import type { Admissions } from "../../lib/config";
import { fmtDM, fmtLong } from "../../lib/dates";
import type { Lang } from "../../lib/messages";
import { AdmissionsLinks } from "../../lib/page-bits";
import { pt } from "../../lib/portal-copy";
import { api } from "../../lib/session-server";
import { MarginRow } from "../ui/margin";

// What a parent linked by an adult sees of them (blueprint 4.4): fees due, payments and the offer, as api.linked_profile names them
// and nothing else. A refusal (the link was ended) shows nothing.
type Purpose = "application_fee" | "admission_fee";
type Linked =
  | { granted: false; code: string }
  | {
      granted: true;
      fees_due: { purpose: Purpose; amount_paise: number; due_at: string | null }[];
      payments: { purpose: Purpose; amount_paise: number; status: "captured" | "refunded"; paid_at: string | null }[];
      offers: { programme: { en: string; hi: string }; status: "issued" | "accepted" | "declined" | "lapsed" | "withdrawn"; issued_at: string; expires_at: string | null; has_letter: boolean }[];
    };

const dated = (iso: string | null, lang: Lang) => (iso ? <b className="block font-semibold text-mar-ink">{fmtDM(iso, lang)}</b> : null);

function Head({ children }: { children: string }) {
  return (
    <MarginRow>
      <h3 className="pt-2 font-serif text-name font-semibold">{children}</h3>
    </MarginRow>
  );
}

export async function LinkedView({ session, lang, leadId, admissions }: { session: SessionData; lang: Lang; leadId: string; admissions: Admissions | null }) {
  const v = await api<Linked>(session, "linked_profile", { p_lead_id: leadId }).catch(() => null);
  if (!v) {
    return (
      <MarginRow>
        <p className="text-lead text-mut">{at(lang, "unavailable")}</p>
      </MarginRow>
    );
  }
  if (!v.granted) return null;
  if (!v.fees_due.length && !v.payments.length && !v.offers.length) {
    return (
      <MarginRow>
        <p className="text-lead text-mut">{pt(lang, "nothingYet")}</p>
      </MarginRow>
    );
  }
  const money = (paise: number): string => formatInr(paise / 100, lang);
  return (
    <div data-testid="linked-view">
      {v.fees_due.length ? (
        <>
          <Head>{pt(lang, "feesDue")}</Head>
          {v.fees_due.map((f, i) => (
            <MarginRow key={i}>
              <p className="py-1 text-lead">
                {pt(lang, f.purpose)} <span className="font-semibold tabular-nums">{money(f.amount_paise)}</span>
              </p>
              {f.due_at ? <p className="text-body text-mut">{pt(lang, "dueBy", { date: fmtLong(f.due_at, lang) })}</p> : null}
            </MarginRow>
          ))}
          <MarginRow>
            <p className="text-body text-mut">{pt(lang, "askToPay")}</p>
            <AdmissionsLinks contact={admissions} />
          </MarginRow>
        </>
      ) : null}
      {v.payments.length ? (
        <>
          <Head>{pt(lang, "paid")}</Head>
          {v.payments.map((p, i) => (
            <MarginRow key={i} margin={dated(p.paid_at, lang)} marginClassName="pt-[9px]">
              <p className="py-1 text-lead">
                {pt(lang, p.purpose)} <span className="font-semibold tabular-nums">{money(p.amount_paise)}</span>
              </p>
              {p.status === "refunded" ? <p className="text-body text-mut">{pt(lang, "refunded")}</p> : null}
            </MarginRow>
          ))}
        </>
      ) : null}
      {v.offers.length ? (
        <>
          <Head>{pt(lang, "offer")}</Head>
          {v.offers.map((o, i) => (
            <MarginRow key={i} margin={dated(o.issued_at, lang)} marginClassName="pt-[9px]">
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
