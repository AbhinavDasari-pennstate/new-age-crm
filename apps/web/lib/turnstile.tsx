// The Cloudflare Turnstile box. The script fills it after the page loads. React is told the box has no children of
// its own (dangerouslySetInnerHTML), so hydration leaves what the script adds instead of wiping it.
export function Turnstile({ siteKey }: { siteKey: string }) {
  const src = process.env.TURNSTILE_SCRIPT_URL?.trim() || "https://challenges.cloudflare.com/turnstile/v0/api.js";
  return (
    <>
      <div className="cf-turnstile mt-3.5" data-sitekey={siteKey} dangerouslySetInnerHTML={{ __html: "" }} />
      <script src={src} async defer />
    </>
  );
}
