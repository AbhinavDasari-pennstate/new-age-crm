// The per-college error tracking address for the browser. The address (a DSN) is public by design, since it holds a public
// key, but it differs per college and the image is the same for every college, so the server writes it into the page as a
// <meta> tag (apps/web/app/layout.tsx) and the browser reads it at start-up. No tag means no error tracking.
// This file has no Sentry import on purpose: it is part of the few bytes every page loads (see browser-loader.ts).

export const META_NAME = "newage-error-tracking";
export type BrowserConfig = { dsn: string; environment: string; release?: string; collegeId?: string };

/** The content of the tag for the server's environment, or null when the college has no error tracker. */
export function browserConfigContent(env: Record<string, string | undefined>): string | null {
  const dsn = (env.GLITCHTIP_PUBLIC_DSN ?? env.GLITCHTIP_DSN)?.trim();
  if (!dsn) return null;
  const college = env.COLLEGE_ID ?? env.COLLEGE_SLUG;
  const config: BrowserConfig = {
    dsn,
    environment: env.NEWAGE_ENV ?? env.APP_ENV ?? "production",
    ...(env.RELEASE ? { release: env.RELEASE } : {}),
    ...(college ? { collegeId: college } : {}),
  };
  return JSON.stringify(config);
}

export function parseBrowserConfig(content: string | null | undefined): BrowserConfig | null {
  if (!content) return null;
  try {
    const v = JSON.parse(content) as Record<string, unknown>;
    if (typeof v.dsn !== "string" || typeof v.environment !== "string") return null;
    return { dsn: v.dsn, environment: v.environment, ...(typeof v.release === "string" ? { release: v.release } : {}), ...(typeof v.collegeId === "string" ? { collegeId: v.collegeId } : {}) };
  } catch {
    return null;
  }
}
