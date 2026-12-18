import { nextStaffStep } from "@newage/core/auth";
import { redirect } from "next/navigation";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { MarginRow } from "../../../components/ui/margin";
import { mfaError, type Lang } from "../../../lib/messages";
import { LogOut, SignInFrame } from "../../../lib/portal";
import { aalOf, gotrue, requireSession } from "../../../lib/session-server";
import { staffLang } from "../../../lib/staff-frame";

export const dynamic = "force-dynamic";

const COPY: Record<Lang, { enrolTitle: string; challengeTitle: string; enrolBody: string; challengeBody: string; qrAlt: string; key: string; code: string; next: string }> = {
  en: {
    enrolTitle: "Set up your authenticator",
    challengeTitle: "Enter your authenticator code",
    enrolBody: "Scan this code with an authenticator app, or type the key into it. Then enter the 6 digit code it shows.",
    challengeBody: "Open your authenticator app and enter the 6 digit code it shows.",
    qrAlt: "QR code for your authenticator app",
    key: "Key",
    code: "6 digit code",
    next: "Continue",
  },
  hi: {
    enrolTitle: "अपना ऑथेंटिकेटर सेट करें",
    challengeTitle: "अपना ऑथेंटिकेटर कोड लिखें",
    enrolBody: "इस कोड को ऑथेंटिकेटर ऐप से स्कैन करें, या कुंजी ऐप में लिखें। फिर ऐप में दिख रहा 6 अंकों का कोड यहाँ लिखें।",
    challengeBody: "अपना ऑथेंटिकेटर ऐप खोलें और उसमें दिख रहा 6 अंकों का कोड लिखें।",
    qrAlt: "आपके ऑथेंटिकेटर ऐप के लिए QR कोड",
    key: "कुंजी",
    code: "6 अंकों का कोड",
    next: "आगे बढ़ें",
  },
};

export default async function Mfa({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const q = await searchParams;
  const session = await requireSession("staff");
  const gt = gotrue();
  const factors = await gt.listFactors(session.accessToken);
  const step = nextStaffStep({ aal: aalOf(session), factors });
  if (step.step === "done") redirect("/staff");

  // A setup that was started and never finished would pile up; clear it before starting a new one.
  let enrol: { factorId: string; qrSvg: string; secret: string } | null = null;
  if (step.step === "mfa_enrol") {
    for (const f of factors.filter((f) => f.type === "totp")) await gt.unenrol(session.accessToken, f.id);
    enrol = await gt.enrolTotp(session.accessToken, "New Age");
  }
  const factorId = step.step === "mfa_challenge" ? step.factorId : (enrol?.factorId ?? "");
  const lang = staffLang(session);
  const c = COPY[lang];
  const error = mfaError(q.error, lang);
  return (
    <SignInFrame lang={lang} path="/staff/mfa" explicitLang>
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{enrol ? c.enrolTitle : c.challengeTitle}</h1>
        <p className="mt-2 mb-3 text-lead text-mut">{enrol ? c.enrolBody : c.challengeBody}</p>
        {enrol ? (
          <>
            <img src={`data:image/svg+xml;base64,${Buffer.from(enrol.qrSvg).toString("base64")}`} alt={c.qrAlt} width={192} height={192} className="mb-2 border border-line bg-paper p-2" />
            <p className="mb-3 text-small text-mut">
              {c.key}: <code className="font-semibold text-ink">{enrol.secret}</code>
            </p>
          </>
        ) : null}
      </MarginRow>
      <MarginRow columnClassName="pt-1.5">
        <form method="post" action="/staff/mfa/verify">
          <input type="hidden" name="factor_id" value={factorId} />
          <Input name="code" label={c.code} error={error} autoComplete="one-time-code" inputMode="numeric" required />
          <Button variant="primary" wide className="mt-3.5" type="submit">
            {c.next}
          </Button>
        </form>
        <div className="mt-3.5">
          <LogOut lang={lang} variant="quiet" />
        </div>
      </MarginRow>
    </SignInFrame>
  );
}
