import { createHmac } from "node:crypto";
import { isId } from "./logger";

// Product analytics (blueprint 1.1 Product analytics; roadmap R1-M2). Server side only: the browser loads no analytics script,
// sets no cookie and sends nothing to an analytics host, so the question "what leaves the page" has one answer, nothing. The
// server sends one event per staff page view to the college's own PostHog or Umami in Mumbai, carrying the page's route and a
// pseudonymous id, never a name, an email or a lead. The public pages are counted without any id (public-counts.ts).
//
// Which of PostHog and Umami is used is Abhinav's decision (plan/followups.md, R1-M2): this file keeps both behind one
// interface and picks by ANALYTICS_PROVIDER. Neither server is deployed yet, so both adapters are checked against a fake fetch.

export type AnalyticsEvent = { name: "staff.page_viewed"; route: string; distinctId: string };
export interface Analytics {
  capture(event: AnalyticsEvent): Promise<void>;
}

// The only pages tracked. A new page is tracked when it is added here, in review.
export const ALLOWED_STAFF_ROUTES: readonly string[] = ["/staff", "/staff/users", "/staff/setup"];
// Pages that are never tracked, whatever the list above says: the public enquiry, a parent's pages, a person's own account,
// and any lead, applicant, student or profile page of staff. Checked first, so adding a lead page to the list above fails.
export const NEVER_TRACK: readonly string[] = ["/enquire", "/parent", "/account", "/sign-in", "/auth", "/api", "/privacy", "/programmes", "/design", "/staff/leads", "/staff/applicants", "/staff/students", "/staff/profile", "/staff/sign-in", "/staff/mfa"];

const under = (path: string, base: string): boolean => path === base || path.startsWith(`${base}/`);

/** The route to report for a page address, or undefined when the page is not tracked. */
export function trackableRoute(path: string): string | undefined {
  const only = path.split(/[?#]/)[0] ?? "";
  if (NEVER_TRACK.some((n) => under(only, n))) return undefined;
  return ALLOWED_STAFF_ROUTES.includes(only) ? only : undefined;
}

/** A keyed hash of the person's id: the same person always maps to the same value, nobody can map it back without the key. */
export function distinctIdFor(userId: string, secret: string): string {
  if (secret.length < 32) throw new Error("analytics id secret must be at least 32 characters");
  return createHmac("sha256", secret).update(`analytics-id:${userId}`).digest("hex").slice(0, 32);
}

type Fetch = typeof fetch;
const CLOUD_HOSTS = /(^|\.)(posthog\.com|umami\.is|umami\.dev)$/i;

// The address of the college's own analytics server. https, no credentials in it, and not a vendor's cloud: the data must
// stay in India (blueprint C-9). A loopback address is allowed over http for the end to end run.
function baseUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("analytics address is not a URL");
  }
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  if (u.username || u.password || (u.protocol !== "https:" && !(loopback && u.protocol === "http:"))) throw new Error("analytics address must be https and carry no credentials");
  if (CLOUD_HOSTS.test(u.hostname)) throw new Error("analytics address is a vendor cloud: analytics must run in the college's own ap-south-1 hosting");
  return u.href.replace(/\/$/, "");
}

const post = async (f: Fetch, url: string, headers: Record<string, string>, body: unknown): Promise<void> => {
  const res = await f(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(2000) });
  if (!res.ok) throw new Error(`analytics server answered ${res.status}`);
};

/** PostHog's capture API. `$process_person_profile: false` keeps it to events: no person profile is built. */
class PostHogAnalytics implements Analytics {
  constructor(private base: string, private key: string, private f: Fetch) {}
  capture(e: AnalyticsEvent): Promise<void> {
    return post(this.f, `${this.base}/capture/`, {}, { api_key: this.key, event: e.name, distinct_id: e.distinctId, properties: { route: e.route, $process_person_profile: false, $lib: "newage-server" } });
  }
}

/** Umami's send API, the named alternative. */
class UmamiAnalytics implements Analytics {
  constructor(private base: string, private website: string, private f: Fetch) {}
  capture(e: AnalyticsEvent): Promise<void> {
    return post(this.f, `${this.base}/api/send`, { "user-agent": "newage-server" }, { type: "event", payload: { website: this.website, url: e.route, name: e.name, id: e.distinctId } });
  }
}

export class FakeAnalytics implements Analytics {
  events: AnalyticsEvent[] = [];
  capture(e: AnalyticsEvent): Promise<void> {
    this.events.push(e);
    return Promise.resolve();
  }
}

/** The configured analytics, or undefined when analytics are off. A bad address throws, so a mistake is seen at start-up. */
export function analyticsFromEnv(env: Record<string, string | undefined>, f: Fetch = fetch): Analytics | undefined {
  const provider = env.ANALYTICS_PROVIDER?.trim();
  if (!provider || provider === "none") return undefined;
  const url = env.ANALYTICS_URL?.trim();
  const key = env.ANALYTICS_KEY?.trim();
  if (!url || !key) return undefined;
  const base = baseUrl(url);
  if (provider === "posthog") return new PostHogAnalytics(base, key, f);
  if (provider === "umami") return new UmamiAnalytics(base, key, f);
  throw new Error(`analytics provider ${provider} is not one of posthog, umami, none`);
}

/** One event for a staff page view. Never throws: an analytics outage must not cost a person their page. */
export async function captureStaffView(a: { analytics: Analytics | undefined; userId: string | undefined; secret: string; path: string }): Promise<"sent" | "skipped" | "failed"> {
  const route = trackableRoute(a.path);
  if (!a.analytics || !route || !isId(a.userId) || a.secret.length < 32) return "skipped";
  try {
    await a.analytics.capture({ name: "staff.page_viewed", route, distinctId: distinctIdFor(a.userId, a.secret) });
    return "sent";
  } catch {
    return "failed";
  }
}
