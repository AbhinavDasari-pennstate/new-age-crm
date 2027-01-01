import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canAddLead, canCheckIdentity, canImport, homeFor, roleName, StaffFrame } from "./staff-frame";
import { ENV, fakeFetch, jwt } from "./test-support";

// The words on the phone bar of a person with these roles, read from the frame the staff pages are drawn in.
async function phoneBar(roles: string[]): Promise<string[]> {
  vi.stubGlobal("fetch", fakeFetch({ overdue_follow_ups: { json: 0 }, inbox_unread_count: { json: 0 } }).fetch);
  const session = { kind: "staff" as const, sub: "u1", accessToken: jwt({ sub: "u1", email: "a@college.test" }), refreshToken: "RT", accessExp: 9999999999, issuedAt: 0, lastActive: 0 };
  const html = renderToStaticMarkup((await StaffFrame({ session, roles, current: "/staff", title: "Staff", children: null })) as ReactElement);
  const bar = html.match(/<nav aria-label="Sections".*?<\/nav>/s)?.[0] ?? "";
  return [...bar.matchAll(/<span class="max-w-full truncate px-0.5">([^<]*)<\/span>/g)].map((m) => m[1] ?? "");
}

beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the phone bar", () => {
  it("shows Inbox to a team lead who is also an administrator, and leaves Identity checks to Staff home", async () => {
    expect(await phoneBar(["ADM", "TL"])).toEqual(["Staff home", "My Day", "Leads", "Inbox", "Follow-ups"]);
    // Staff home draws its Identity checks button from this.
    expect(canCheckIdentity(["ADM", "TL"])).toBe(true);
  });

  it("is unchanged for an administrator alone and for a team lead alone", async () => {
    expect(await phoneBar(["ADM"])).toEqual(["Staff home", "Leads", "Audit", "Setup", "Users"]);
    expect(await phoneBar(["TL"])).toEqual(["Staff home", "My Day", "Leads", "Inbox", "Follow-ups"]);
  });

  it("gives scrutiny and merit officers their own work, the home one first, and no Staff home", async () => {
    expect(await phoneBar(["SCR"])).toEqual(["Scrutiny", "Applications"]);
    expect(await phoneBar(["MOF"])).toEqual(["Applications", "Scrutiny"]);
  });

  it("shows the count of the queue beside scrutiny, and nothing when the figures are refused", async () => {
    const counted = async (summary: object) => {
      vi.stubGlobal("fetch", fakeFetch({ scrutiny_summary: { json: summary }, overdue_follow_ups: { json: 0 } }).fetch);
      const session = { kind: "staff" as const, sub: "u1", accessToken: jwt({ sub: "u1", email: "a@college.test" }), refreshToken: "RT", accessExp: 9999999999, issuedAt: 0, lastActive: 0 };
      const html = renderToStaticMarkup((await StaffFrame({ session, roles: ["SCR"], current: "/staff/scrutiny", title: "x", children: null })) as ReactElement);
      return html.match(/Document scrutiny<span[^>]*>(\d+)<\/span>/)?.[1] ?? null;
    };
    expect(await counted({ granted: true, code: "ok", in_queue: 7 })).toBe("7");
    expect(await counted({ granted: false, code: "no_access" })).toBeNull();
  });

  it("sends a scrutiny officer to the queue and the header search to Applications, which they may open", async () => {
    vi.stubGlobal("fetch", fakeFetch({ scrutiny_summary: { json: { granted: false } } }).fetch);
    const session = { kind: "staff" as const, sub: "u1", accessToken: jwt({ sub: "u1", email: "a@college.test" }), refreshToken: "RT", accessExp: 9999999999, issuedAt: 0, lastActive: 0 };
    const html = renderToStaticMarkup((await StaffFrame({ session, roles: ["SCR"], current: "/staff/scrutiny", title: "x", children: null })) as ReactElement);
    expect(html).toContain('action="/staff/applications/action"');
    expect(html).toContain('href="/staff/applications"');
    expect(homeFor(["SCR"])).toBe("/staff/scrutiny");
    expect(homeFor(["SCR", "MOF"])).toBe("/staff/scrutiny");
    expect(homeFor(["MOF"])).toBe("/staff/applications");
    expect(homeFor(["SCR", "CNS"])).toBeNull();
  });

  it("keeps the bar of a counsellor and a director as it was before the Applications page", async () => {
    expect(await phoneBar(["CNS"])).toEqual(["Staff home", "My Day", "Leads", "Inbox", "Follow-ups"]);
    expect(await phoneBar(["DIR"])).toEqual(["Staff home", "Overview", "My Day", "Leads", "Inbox"]);
  });
});

describe("the marketing roles", () => {
  it("reach Leads and Templates from the phone bar, and no page that is not built", async () => {
    expect(await phoneBar(["MKM"])).toEqual(["Staff home", "Leads", "Templates"]);
    expect(await phoneBar(["MKE"])).toEqual(["Staff home", "Leads", "Templates"]);
  });

  it("may add and import a lead, and have a name in Hindi", () => {
    for (const r of ["MKM", "MKE"]) {
      expect(canAddLead([r])).toBe(true);
      expect(canImport([r])).toBe(true);
    }
    expect(roleName("MKM", "hi")).toBe("मार्केटिंग प्रबंधक");
    expect(roleName("MKE", "hi")).toBe("मार्केटिंग कार्यकारी");
    expect(homeFor(["MKE"])).toBeNull();
  });
});
