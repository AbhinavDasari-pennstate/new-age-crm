import { Button } from "../../../components/ui/button";
import { MarginRow } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { signInNotice, staffSignInMessage } from "../../../lib/messages";
import { SignInFrame } from "../../../lib/portal";

export const dynamic = "force-dynamic";

export default async function StaffSignIn({ searchParams }: { searchParams: Promise<{ error?: string; expired?: string }> }) {
  const q = await searchParams;
  const notice = signInNotice(q.error, "en") ?? signInNotice(q.expired, "en");
  const error = notice ? null : staffSignInMessage(q.error);
  return (
    <SignInFrame lang="en" path="/staff/sign-in" only={["en"]}>
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">Staff sign in</h1>
        <p className="mt-2 mb-3 text-lead text-mut">Use the account your college gave you.</p>
        {notice || error ? (
          <p role="status" className="mb-3 text-lead">
            <StatusText tone={error ? "hot" : "warn"}>{notice ?? error}</StatusText>
          </p>
        ) : null}
      </MarginRow>
      <MarginRow columnClassName="flex flex-col gap-3 pt-1.5">
        <Button variant="primary" wide asChild>
          <a href="/auth/sso?provider=google">Sign in with Google</a>
        </Button>
        <Button variant="secondary" wide asChild>
          <a href="/auth/sso?provider=azure">Sign in with Microsoft</a>
        </Button>
        <p className="mt-1">
          <Button variant="quiet" asChild>
            <a href="/sign-in">Applicant or parent sign in</a>
          </Button>
        </p>
      </MarginRow>
    </SignInFrame>
  );
}
