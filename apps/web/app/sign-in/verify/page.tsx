import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import type { OtpChannel } from "@newage/core/auth";
import { baseConfig } from "../../../lib/config";
import { SIGN_IN_MESSAGES, waitText } from "../../../lib/messages";
import { nowSeconds, OTP_COOKIE } from "../../../lib/session-server";
import { maskIdentifier, openValue } from "../../../lib/signed";
import { Button, Field, Notice } from "../../../lib/ui";

export const dynamic = "force-dynamic";

export default async function Verify({ searchParams }: { searchParams: Promise<{ error?: string; wait?: string }> }) {
  const q = await searchParams;
  const who = openValue<{ channel: OtpChannel; identifier: string }>((await cookies()).get(OTP_COOKIE)?.value, baseConfig().sessionSecret, "otp", nowSeconds());
  if (!who) redirect("/sign-in");
  const message = q.error ? SIGN_IN_MESSAGES[q.error] : null;
  return (
    <main>
      <h1>Enter your code</h1>
      <p>We sent a code to {maskIdentifier(who.identifier)}.</p>
      {message ? <Notice>{message}{q.error === "locked" ? waitText(q.wait) : ""}</Notice> : null}
      <form method="post" action="/api/v1/auth/otp/verify">
        <Field id="code" label="Code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9 ]{4,10}" required />
        <Button>Sign in</Button>
      </form>
      <p><a href="/sign-in">Use a different number or email</a></p>
    </main>
  );
}
