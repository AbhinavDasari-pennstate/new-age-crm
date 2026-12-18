import { nextStaffStep } from "@newage/core/auth";
import { redirect } from "next/navigation";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { MarginRow } from "../../../components/ui/margin";
import { MFA_MESSAGES } from "../../../lib/messages";
import { LogOut, SignInFrame } from "../../../lib/portal";
import { aalOf, gotrue, requireSession } from "../../../lib/session-server";

export const dynamic = "force-dynamic";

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
  const error = q.error ? (MFA_MESSAGES[q.error] ?? null) : null;
  return (
    <SignInFrame lang="en" path="/staff/mfa" only={["en"]}>
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{enrol ? "Set up your authenticator" : "Enter your authenticator code"}</h1>
        <p className="mt-2 mb-3 text-lead text-mut">{enrol ? "Scan this code with an authenticator app, or type the key into it. Then enter the 6 digit code it shows." : "Open your authenticator app and enter the 6 digit code it shows."}</p>
        {enrol ? (
          <>
            <img src={`data:image/svg+xml;base64,${Buffer.from(enrol.qrSvg).toString("base64")}`} alt="QR code for your authenticator app" width={192} height={192} className="mb-2 border border-line bg-paper p-2" />
            <p className="mb-3 text-small text-mut">
              Key: <code className="font-semibold text-ink">{enrol.secret}</code>
            </p>
          </>
        ) : null}
      </MarginRow>
      <MarginRow columnClassName="pt-1.5">
        <form method="post" action="/staff/mfa/verify">
          <input type="hidden" name="factor_id" value={factorId} />
          <Input name="code" label="6 digit code" error={error} autoComplete="one-time-code" inputMode="numeric" required />
          <Button variant="primary" wide className="mt-3.5" type="submit">
            Continue
          </Button>
        </form>
        <div className="mt-3.5">
          <LogOut variant="quiet" />
        </div>
      </MarginRow>
    </SignInFrame>
  );
}
