import { SIGN_IN_MESSAGES, EXPIRY_MESSAGES, waitText } from "../../lib/messages";
import { Button, Field, Notice, tap } from "../../lib/ui";

export const dynamic = "force-dynamic";

type Search = Promise<{ error?: string; wait?: string; expired?: string }>;

export default async function SignIn({ searchParams }: { searchParams: Search }) {
  const q = await searchParams;
  const siteKey = process.env.TURNSTILE_SITE_KEY?.trim();
  const scriptUrl = process.env.TURNSTILE_SCRIPT_URL?.trim() || "https://challenges.cloudflare.com/turnstile/v0/api.js";
  const message = (q.error && SIGN_IN_MESSAGES[q.error]) || (q.expired && EXPIRY_MESSAGES[q.expired]) || null;
  return (
    <main>
      <h1>Sign in</h1>
      {message ? <Notice>{message}{q.error === "rate_limited" || q.error === "locked" ? waitText(q.wait) : ""}</Notice> : null}
      {!siteKey ? <Notice>Sign-in is not set up on this server.</Notice> : (
        <form method="post" action="/api/v1/auth/otp/request">
          <fieldset>
            <legend>Where should we send your code?</legend>
            <p>
              <label><input type="radio" name="channel" value="sms" defaultChecked style={tap} /> Mobile number</label>{" "}
              <label><input type="radio" name="channel" value="email" style={tap} /> Email</label>
            </p>
            <Field id="identifier" label="Mobile number or email address" autoComplete="username" inputMode="email" required />
          </fieldset>
          {/* The widget fills this box after the page loads. React is told it has no children of its own, so hydration leaves what the widget adds. */}
          <div className="cf-turnstile" data-sitekey={siteKey} dangerouslySetInnerHTML={{ __html: "" }} />
          <script src={scriptUrl} async defer />
          <Button>Send code</Button>
        </form>
      )}
      <p>College staff: <a href="/staff/sign-in" style={{ ...tap, display: "inline-block" }}>sign in with your college account</a>.</p>
    </main>
  );
}
