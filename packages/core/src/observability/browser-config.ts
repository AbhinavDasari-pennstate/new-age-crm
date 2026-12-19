// The per-college error tracking address for the browser. The address (a DSN) is public by design, since it holds a public
// key, but it differs per college and the image is the same for every college. The browser asks for it once, after its first
// error, from a small dynamic route (apps/web/app/api/v1/error-tracking/route.ts). It is not written into the pages: a page
// that reads the server's environment is rendered on every request, and the public pages must stay static.
// This file has no Sentry import on purpose: it is part of the few bytes every page loads (see browser-loader.ts).

export const ERROR_TRACKING_PATH = "/api/v1/error-tracking";
export type BrowserConfig = { dsn: string; environment: string; release?: string; collegeId?: string };

/** What the browser needs for the server's environment, or null when the college has no error tracker. */
export function browserConfigFor(env: Record<string, string | undefined>): BrowserConfig | null {
  const dsn = (env.GLITCHTIP_PUBLIC_DSN ?? env.GLITCHTIP_DSN)?.trim();
  if (!dsn) return null;
  const college = env.COLLEGE_ID ?? env.COLLEGE_SLUG;
  return {
    dsn,
    environment: env.NEWAGE_ENV ?? env.APP_ENV ?? "production",
    ...(env.RELEASE ? { release: env.RELEASE } : {}),
    ...(college ? { collegeId: college } : {}),
  };
}

/** The config in an answer from the server, or null when it is not one. The SDK options check the address again. */
export function parseBrowserConfig(value: unknown): BrowserConfig | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.dsn !== "string" || typeof v.environment !== "string") return null;
  return { dsn: v.dsn, environment: v.environment, ...(typeof v.release === "string" ? { release: v.release } : {}), ...(typeof v.collegeId === "string" ? { collegeId: v.collegeId } : {}) };
}
