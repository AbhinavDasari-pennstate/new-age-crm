import { nextStaffStep } from "@newage/core/auth";
import { redirect } from "next/navigation";
import { MFA_MESSAGES } from "../../../lib/messages";
import { aalOf, gotrue, requireSession } from "../../../lib/session-server";
import { Button, Field, LogOut, Notice } from "../../../lib/ui";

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
  const message = q.error ? MFA_MESSAGES[q.error] : null;
  return (
    <main>
      <h1>{enrol ? "Set up your authenticator" : "Enter your authenticator code"}</h1>
      {message ? <Notice>{message}</Notice> : null}
      {enrol ? (
        <>
          <p>Scan this code with an authenticator app, or type the key into it.</p>
          <img src={`data:image/svg+xml;base64,${Buffer.from(enrol.qrSvg).toString("base64")}`} alt="QR code for your authenticator app" width={192} height={192} />
          <p>Key: <code>{enrol.secret}</code></p>
        </>
      ) : null}
      <form method="post" action="/staff/mfa/verify">
        <input type="hidden" name="factor_id" value={factorId} />
        <Field id="code" label="6 digit code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9 ]{6,7}" required />
        <Button>Continue</Button>
      </form>
      <LogOut />
    </main>
  );
}
