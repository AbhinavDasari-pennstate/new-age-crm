import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canAddLead, canCheckIdentity, canImport, canPublishTemplates, homeFor, notOnPhone, roleName, StaffFrame } from "./staff-frame";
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
    expect(await phoneBar(["MOF"])).toEqual(["Merit", "Applications", "Seats", "Scrutiny", "Payments"]);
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
    expect(homeFor(["MOF"])).toBe("/staff/merit");
    expect(homeFor(["SCR", "CNS"])).toBeNull();
  });

  it("keeps the bar of a counsellor, and gives a director the Seat Matrix in place of My Day, which Staff home links", async () => {
    expect(await phoneBar(["CNS"])).toEqual(["Staff home", "My Day", "Leads", "Inbox", "Follow-ups"]);
    expect(await phoneBar(["DIR"])).toEqual(["Staff home", "Overview", "Leads", "Seats", "Inbox"]);
  });

  // R2-M8: the Seat Matrix is in the menu of the director, the leadership viewer, the administrator and the merit officer, and on the
  // phone bar of all but the administrator.
  it("puts the Seat Matrix in the menu and on the phone bar of the people who read it", async () => {
    expect(await phoneBar(["LDR"])).toEqual(["Staff home", "Overview", "Seats"]);
    const menu = async (role: string) => {
      vi.stubGlobal("fetch", fakeFetch({ overdue_follow_ups: { json: 0 }, inbox_unread_count: { json: 0 }, scrutiny_summary: { json: { granted: false } } }).fetch);
      const session = { kind: "staff" as const, sub: "u1", accessToken: jwt({ sub: "u1", email: "a@college.test" }), refreshToken: "RT", accessExp: 9999999999, issuedAt: 0, lastActive: 0 };
      const html = renderToStaticMarkup((await StaffFrame({ session, roles: [role], current: "/staff", title: "x", children: null })) as ReactElement);
      return [...(html.match(/<nav aria-label="Main".*?<\/nav>/s)?.[0] ?? "").matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    };
    const at = (links: (string | undefined)[], href: string) => links.indexOf(href);
    for (const role of ["DIR", "MOF", "ADM", "LDR"]) expect(await menu(role), role).toContain("/staff/seat-matrix");
    for (const role of ["CNS", "TL", "SCR"]) expect(await menu(role), role).not.toContain("/staff/seat-matrix");
    for (const [role, before] of [["DIR", "/staff/merit"], ["MOF", "/staff/applications"], ["ADM", "/staff/imports"], ["LDR", "/staff/overview"]] as const) {
      const links = await menu(role);
      expect(at(links, "/staff/seat-matrix"), role).toBe(at(links, before) + 1);
    }
  });

  // R2-M8: Merit Lists is the director's and the merit officer's; the merit officer's first. The director's phone bar is full.
  it("puts Merit Lists in the menu of the director and the merit officer only, with the director's count of drafts that wait", async () => {
    const menu = async (role: string, waiting: number) => {
      vi.stubGlobal("fetch", fakeFetch({ overdue_follow_ups: { json: 0 }, inbox_unread_count: { json: 0 }, scrutiny_summary: { json: { granted: false } }, merit_waiting: { json: waiting } }).fetch);
      const session = { kind: "staff" as const, sub: "u1", accessToken: jwt({ sub: "u1", email: "a@college.test" }), refreshToken: "RT", accessExp: 9999999999, issuedAt: 0, lastActive: 0 };
      const html = renderToStaticMarkup((await StaffFrame({ session, roles: [role], current: "/staff", title: "x", children: null })) as ReactElement);
      return html.match(/<nav aria-label="Main".*?<\/nav>/s)?.[0] ?? "";
    };
    const links = (nav: string) => [...nav.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    const count = (nav: string) => nav.match(/Merit Lists<span[^>]*>(\d+)<\/span>/)?.[1] ?? null;

    expect(links(await menu("MOF", 0))[0]).toBe("/staff/merit");
    const director = await menu("DIR", 2);
    expect(links(director).indexOf("/staff/merit")).toBe(links(director).indexOf("/staff/applications") + 1);
    expect(count(director)).toBe("2");
    expect(count(await menu("DIR", 0))).toBeNull();
    for (const role of ["ADM", "LDR", "CNS", "TL", "SCR", "TC", "DPO"]) expect(links(await menu(role, 3)), role).not.toContain("/staff/merit");
    expect(notOnPhone(["DIR"], "merit_lists")).toBe(true);
    expect(notOnPhone(["MOF"], "merit_lists")).toBe(false);
    expect(notOnPhone(["ADM"], "seat_matrix")).toBe(true);
    expect(notOnPhone(["ADM"], "merit_lists")).toBe(false);
  });
});

// R2-M6: Payments in the menu of the accounts officer, the director and the merit officer.
describe("payments in the frame", () => {
  const session = { kind: "staff" as const, sub: "u1", accessToken: jwt({ sub: "u1", email: "a@college.test" }), refreshToken: "RT", accessExp: 9999999999, issuedAt: 0, lastActive: 0 };
  const draw = async (roles: string[], attention = 0) => {
    const net = fakeFetch({ overdue_follow_ups: { json: 0 }, inbox_unread_count: { json: 0 }, scrutiny_summary: { json: { granted: false } }, merit_waiting: { json: 0 }, payment_attention: { json: attention } });
    vi.stubGlobal("fetch", net.fetch);
    const html = renderToStaticMarkup((await StaffFrame({ session, roles, current: "/staff", title: "x", children: null })) as ReactElement);
    return { html, links: [...(html.match(/<nav aria-label="Main".*?<\/nav>/s)?.[0] ?? "").matchAll(/href="([^"]+)"/g)].map((m) => m[1]), asked: net.calls.map((c) => c.url) };
  };

  it("makes Payments the home and the only place of an accounts officer, with the count beside it", async () => {
    expect(homeFor(["ACC"])).toBe("/staff/payments");
    expect(homeFor(["MOF", "ACC"])).toBe("/staff/merit");
    expect(await phoneBar(["ACC"])).toEqual(["Payments"]);
    const { html, links } = await draw(["ACC"], 3);
    expect(links).toEqual(["/staff/payments"]);
    expect(html).toMatch(/Payments<span[^>]*>3<\/span>/);
    // The top search and the phone's search button look for a payment, not for a lead they cannot open.
    expect(html).toContain('action="/staff/payments/action"');
    expect(html).not.toContain("/staff/leads");
    expect(html).toContain("Accounts Officer");
  });

  it("puts Payments after Applications, Merit Lists and the Seat Matrix for the director and the merit officer, and on the phone of whoever has no Staff home to reach it from", async () => {
    for (const role of ["DIR", "MOF"]) {
      const { links } = await draw([role]);
      const at = (href: string) => links.indexOf(href);
      expect(at("/staff/payments"), role).toBe(Math.max(at("/staff/applications"), at("/staff/merit"), at("/staff/seat-matrix")) + 1);
    }
    expect(notOnPhone(["DIR"], "payments")).toBe(true);
    expect(notOnPhone(["MOF"], "payments")).toBe(false);
    expect(notOnPhone(["ACC"], "payments")).toBe(false);
  });

  it("asks for the count for the director and the accounts officer only, and shows none for nobody else", async () => {
    expect((await draw(["DIR"], 2)).html).toMatch(/Payments<span[^>]*>2<\/span>/);
    expect((await draw(["MOF"], 2)).asked.join()).not.toContain("payment_attention");
    for (const role of ["CNS", "TL", "ADM", "SCR"]) expect((await draw([role])).links, role).not.toContain("/staff/payments");
  });
});

describe("the marketing roles", () => {
  it("reach Communications (as Messages), Leads, Campaigns, Templates and Imports from the phone bar, with no Staff home", async () => {
    expect(await phoneBar(["MKM"])).toEqual(["Messages", "Leads", "Campaigns", "Templates", "Imports"]);
    expect(await phoneBar(["MKE"])).toEqual(["Messages", "Leads", "Campaigns", "Templates", "Imports"]);
    // A person who also holds another kind of role keeps that role's bar.
    expect(await phoneBar(["CNS", "MKE"])).toEqual(["Staff home", "My Day", "Leads", "Inbox", "Follow-ups"]);
    // The manager's Overview is not on the bar: Communications links to it there.
    expect(notOnPhone(["MKM"], "overview")).toBe(true);
  });

  it("find Communications first under Messages, the director and the administrator in the lead group", async () => {
    vi.stubGlobal("fetch", fakeFetch({ overdue_follow_ups: { json: 0 }, inbox_unread_count: { json: 0 }, merit_waiting: { json: 0 } }).fetch);
    const session = { kind: "staff" as const, sub: "u1", accessToken: jwt({ sub: "u1", email: "a@college.test" }), refreshToken: "RT", accessExp: 9999999999, issuedAt: 0, lastActive: 0 };
    const group = async (role: string, label: string) => {
      const html = renderToStaticMarkup((await StaffFrame({ session, roles: [role], current: "/staff", title: "t", children: null })) as ReactElement);
      return [...(html.match(new RegExp(`<ul aria-label="${label}".*?</ul>`, "s"))?.[0] ?? "").matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    };
    for (const role of ["MKM", "MKE"]) expect(await group(role, "Messages"), role).toEqual(["/staff/communications", "/staff/campaigns", "/staff/setup/templates"]);
    const director = await group("DIR", "Leads");
    expect(director.indexOf("/staff/communications")).toBe(director.indexOf("/staff/inbox") + 1);
    expect(await group("ADM", "Leads")).toContain("/staff/communications");
    expect(await group("DIR", "Messages")).toEqual([]);
    expect(await group("CNS", "Leads")).not.toContain("/staff/communications");
    // R3-M4: only marketing has Campaigns.
    for (const role of ["DIR", "ADM", "CNS"]) expect(await group(role, "Messages"), role).not.toContain("/staff/campaigns");
  });

  it("find Templates in a group called Messages, not under Setup, and the manager alone publishes", async () => {
    vi.stubGlobal("fetch", fakeFetch({}).fetch);
    const session = { kind: "staff" as const, sub: "u1", accessToken: jwt({ sub: "u1", email: "a@college.test" }), refreshToken: "RT", accessExp: 9999999999, issuedAt: 0, lastActive: 0 };
    const menu = async (role: string) => renderToStaticMarkup((await StaffFrame({ session, roles: [role], current: "/staff/setup/templates", title: "t", children: null })) as ReactElement);
    for (const role of ["MKM", "MKE"]) expect(await menu(role), role).toContain('aria-label="Messages"');
    expect(await menu("ADM")).not.toContain('aria-label="Messages"');
    expect(canPublishTemplates(["MKM"])).toBe(true);
    expect(canPublishTemplates(["ADM"])).toBe(true);
    for (const r of ["MKE", "DIR", "CNS", "TL"]) expect(canPublishTemplates([r]), r).toBe(false);
  });

  it("may add and import a lead, and have a name in Hindi", () => {
    for (const r of ["MKM", "MKE"]) {
      expect(canAddLead([r])).toBe(true);
      expect(canImport([r])).toBe(true);
    }
    expect(roleName("MKM", "hi")).toBe("मार्केटिंग प्रबंधक");
    expect(roleName("MKE", "hi")).toBe("मार्केटिंग कार्यकारी");
    expect(homeFor(["MKE"])).toBe("/staff/communications");
    expect(homeFor(["MKM", "MKE"])).toBe("/staff/communications");
    expect(homeFor(["MKM", "CNS"])).toBeNull();
  });
});
