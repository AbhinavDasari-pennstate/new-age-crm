import { describe, expect, it } from "vitest";
import { ALLOWED_STAFF_ROUTES, FakeAnalytics, NEVER_TRACK, analyticsFromEnv, captureStaffView, distinctIdFor, trackableRoute, type AnalyticsEvent } from "./analytics";
import { allValues, leaksIn, piiCorpus } from "./pii-corpus";

// Roadmap R1-M2: product analytics stay in India, carry a pseudonymous id and nothing else, and never touch the public
// enquiry page or any page of a minor's profile. Nothing here talks to PostHog or Umami: neither is deployed (the choice
// between them is open, see plan/followups.md), so each adapter is checked against a fake fetch, not a live server.
const corpus = piiCorpus();
const SECRET = `analytics-${piiCorpus().tokens[2]}-secret-padding`;
const USER = "6f1c2b4e-9d3a-4e57-8a0b-1c2d3e4f5a6b";

describe("which pages are tracked", () => {
  it("tracks the staff pages it names, and nothing else", () => {
    for (const r of ALLOWED_STAFF_ROUTES) expect(trackableRoute(r), r).toBe(r);
    expect(trackableRoute("/staff/users?lang=hi#top")).toBe("/staff/users");
    for (const p of ["/", "/enquire", "/enquire/verify", "/parent/start", "/account", "/privacy", "/programmes", "/programmes/bsc-physics", "/sign-in", "/staff/sign-in", "/staff/mfa", "/api/health", "/design/a", "/staff/unknown", ""]) {
      expect(trackableRoute(p), p).toBeUndefined();
    }
  });

  it("never tracks a lead, a student, a parent or a profile, whatever a later change adds to the list", () => {
    for (const p of ["/staff/leads", `/staff/leads/${USER}`, "/staff/students/x", "/staff/applicants/1", "/staff/profile", "/parent", "/parent/anything", "/enquire", "/account/consent"]) {
      expect(trackableRoute(p), p).toBeUndefined();
    }
    // A route cannot be both allowed and never: adding one to the allow list that sits under the never list fails here.
    for (const r of ALLOWED_STAFF_ROUTES) expect(NEVER_TRACK.some((n) => r === n || r.startsWith(`${n}/`)), r).toBe(false);
    expect(NEVER_TRACK).toEqual(expect.arrayContaining(["/enquire", "/parent", "/account", "/staff/leads"]));
  });
});

describe("the pseudonymous id", () => {
  it("is a keyed hash: stable for a person, different between people and between secrets, and not the id", () => {
    const a = distinctIdFor(USER, SECRET);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(distinctIdFor(USER, SECRET)).toBe(a);
    expect(distinctIdFor("6f1c2b4e-9d3a-4e57-8a0b-1c2d3e4f5a6c", SECRET)).not.toBe(a);
    expect(distinctIdFor(USER, SECRET + "x")).not.toBe(a);
    expect(a).not.toContain(USER.slice(0, 8));
  });
  it("refuses a short secret rather than hash with a guessable key", () => {
    expect(() => distinctIdFor(USER, "short")).toThrow(/secret/);
  });
});

function fakeFetch() {
  const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  const fn = (async (url: string, init: { headers: Record<string, string>; body: string }) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) as Record<string, unknown> });
    return new Response("{}", { status: 200 });
  }) as unknown as typeof fetch;
  return { fn, calls };
}
const event: AnalyticsEvent = { name: "staff.page_viewed", route: "/staff/users", distinctId: distinctIdFor(USER, SECRET) };

describe("the adapters", () => {
  it("PostHog gets the capture API call: an event, the pseudonymous id, the route, and no person profile", async () => {
    const f = fakeFetch();
    const a = analyticsFromEnv({ ANALYTICS_PROVIDER: "posthog", ANALYTICS_URL: "https://analytics.college.example", ANALYTICS_KEY: "phc_test" }, f.fn)!;
    await a.capture(event);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.url).toBe("https://analytics.college.example/capture/");
    expect(f.calls[0]!.body).toEqual({ api_key: "phc_test", event: "staff.page_viewed", distinct_id: event.distinctId, properties: { route: "/staff/users", $process_person_profile: false, $lib: "newage-server" } });
  });

  it("Umami, the named alternative, gets the same event through its send API", async () => {
    const f = fakeFetch();
    const a = analyticsFromEnv({ ANALYTICS_PROVIDER: "umami", ANALYTICS_URL: "https://stats.college.example/", ANALYTICS_KEY: "site-1" }, f.fn)!;
    await a.capture(event);
    expect(f.calls[0]!.url).toBe("https://stats.college.example/api/send");
    expect(f.calls[0]!.headers["user-agent"]).toBe("newage-server");
    expect(f.calls[0]!.body).toEqual({ type: "event", payload: { website: "site-1", url: "/staff/users", name: "staff.page_viewed", id: event.distinctId } });
  });

  it("is off with no provider, and refuses an address outside India's own hosting", () => {
    expect(analyticsFromEnv({})).toBeUndefined();
    expect(analyticsFromEnv({ ANALYTICS_PROVIDER: "none" })).toBeUndefined();
    // The pilot setting (decision L21) is off even when an address and key are left in the environment.
    expect(analyticsFromEnv({ ANALYTICS_PROVIDER: "none", ANALYTICS_URL: "https://stats.college.example", ANALYTICS_KEY: "site-1" })).toBeUndefined();
    expect(analyticsFromEnv({ ANALYTICS_URL: "https://stats.college.example", ANALYTICS_KEY: "site-1" })).toBeUndefined();
    expect(analyticsFromEnv({ ANALYTICS_PROVIDER: "posthog", ANALYTICS_URL: "https://analytics.college.example" })).toBeUndefined();
    for (const url of ["https://us.i.posthog.com", "https://eu.posthog.com", "https://app.posthog.com", "https://cloud.umami.is", "https://api-gateway.umami.dev", "http://analytics.college.example", "not a url", "https://user:pw@analytics.college.example"]) {
      expect(() => analyticsFromEnv({ ANALYTICS_PROVIDER: "posthog", ANALYTICS_URL: url, ANALYTICS_KEY: "k" }), url).toThrow(/analytics/i);
    }
    // A local address is allowed over http, for the end to end run.
    expect(analyticsFromEnv({ ANALYTICS_PROVIDER: "posthog", ANALYTICS_URL: "http://127.0.0.1:3199/__analytics", ANALYTICS_KEY: "k" })).toBeDefined();
  });

  it("reports a failed send to the caller", async () => {
    const a = analyticsFromEnv({ ANALYTICS_PROVIDER: "posthog", ANALYTICS_URL: "https://analytics.college.example", ANALYTICS_KEY: "k" }, (async () => new Response("no", { status: 500 })) as unknown as typeof fetch)!;
    await expect(a.capture(event)).rejects.toThrow(/500/);
  });
});

describe("captureStaffView", () => {
  it("sends one event for an allowed staff page, with the pseudonymous id and no personal data", async () => {
    const fake = new FakeAnalytics();
    expect(await captureStaffView({ analytics: fake, userId: USER, secret: SECRET, path: "/staff/setup?name=Priya%20Sharma&phone=9876543210" })).toBe("sent");
    expect(fake.events).toEqual([{ name: "staff.page_viewed", route: "/staff/setup", distinctId: distinctIdFor(USER, SECRET) }]);
    expect(leaksIn(JSON.stringify(fake.events), corpus)).toEqual([]);
  });

  it("sends nothing for a page that is not allowed, a person it cannot identify, or when analytics are off", async () => {
    const fake = new FakeAnalytics();
    expect(await captureStaffView({ analytics: fake, userId: USER, secret: SECRET, path: "/enquire" })).toBe("skipped");
    expect(await captureStaffView({ analytics: fake, userId: USER, secret: SECRET, path: "/staff/leads/" + USER })).toBe("skipped");
    expect(await captureStaffView({ analytics: fake, userId: undefined, secret: SECRET, path: "/staff" })).toBe("skipped");
    expect(await captureStaffView({ analytics: undefined, userId: USER, secret: SECRET, path: "/staff" })).toBe("skipped");
    expect(await captureStaffView({ analytics: fake, userId: USER, secret: "short", path: "/staff" })).toBe("skipped");
    expect(fake.events).toEqual([]);
  });

  it("does not let a failing analytics server fail the page", async () => {
    const failing = { capture: async () => Promise.reject(new Error("down")) };
    expect(await captureStaffView({ analytics: failing, userId: USER, secret: SECRET, path: "/staff" })).toBe("failed");
  });

  it("refuses a user id that is not an id, so a name or an email cannot become an analytics identity", async () => {
    const fake = new FakeAnalytics();
    for (const v of allValues(corpus)) expect(await captureStaffView({ analytics: fake, userId: v, secret: SECRET, path: "/staff" }), v).toBe("skipped");
    expect(fake.events).toEqual([]);
  });
});
