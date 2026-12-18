import { EXPIRY_MESSAGES, SIGN_IN_MESSAGES, staffSignInMessage } from "../../../lib/messages";
import { Notice, tap } from "../../../lib/ui";

export const dynamic = "force-dynamic";

export default async function StaffSignIn({ searchParams }: { searchParams: Promise<{ error?: string; expired?: string }> }) {
  const q = await searchParams;
  const message = (q.error === "signed_out" ? SIGN_IN_MESSAGES.signed_out : staffSignInMessage(q.error)) ?? (q.expired ? EXPIRY_MESSAGES[q.expired] : null);
  const link = { ...tap, display: "inline-flex", alignItems: "center" } as const;
  return (
    <main>
      <h1>Staff sign in</h1>
      {message ? <Notice>{message}</Notice> : null}
      <p>Use the account your college gave you.</p>
      <p><a href="/auth/sso?provider=google" style={link}>Sign in with Google</a></p>
      <p><a href="/auth/sso?provider=azure" style={link}>Sign in with Microsoft</a></p>
    </main>
  );
}
