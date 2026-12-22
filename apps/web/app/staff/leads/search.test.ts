import { openSession, sealSession } from "@newage/core/auth";
import { NextRequest } from "next/server";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StaffShell } from "../../../components/shell/staff-shell";
import { ENV, fakeFetch, staffCookie } from "../../../lib/test-support";
import { POST } from "./action/route";
import Leads from "./page";

// The text of a Leads search is a name or a phone number: it is posted and kept in a sealed httpOnly cookie, and never written into an
// address, where the browser history of a shared computer would keep it (security review, findings 2 and 3).
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined) }) }));
vi.mock("../../../lib/staff-frame", () => ({ StaffFrame: ({ children }: { children: ReactNode }) => children, staffLang: () => "en" }));

const reads = () =>
  fakeFetch({
    whoami: { json: { kind: "staff", roles: ["DIR"] } },
    search_leads: { json: [] },
    lead_counts: { json: { in_view: 120, untouched: 0, overdue: 0, unassigned: 0 } },
    list_stages: { json: [] },
    list_assignees: { json: [] },
    list_programmes: { json: [] },
    list_teams: { json: [] },
    list_saved_views: { json: [{ id: "v1", name: "Old view", filters: { q: "Priya", stage: "new" }, team_id: null, owner_id: "u1", mine: true }] },
    overdue_follow_ups: { json: 0 },
  });

const submit = async (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries({ intent: "search", ...fields })) form.append(k, v);
  return POST(new NextRequest("https://app.test/staff/leads/action", { method: "POST", body: form, headers: { origin: "https://app.test", cookie: staffCookie() } }));
};

const show = async (query: Record<string, string>, session = staffCookie()) => {
  const f = reads();
  vi.stubGlobal("fetch", f.fetch);
  jar.set("na_session", session.slice("na_session=".length));
  const html = renderToStaticMarkup((await Leads({ searchParams: Promise.resolve(query) })) as ReactElement);
  const searched = JSON.parse(f.calls.find((c) => c.url.includes("search_leads"))?.body ?? "{}");
  return { html, filters: searched.p_filters as Record<string, string> };
};

const hrefs = (html: string): string[] => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1] ?? "");

beforeEach(() => {
  jar.clear();
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("a Leads search", () => {
  it("is posted to the action route, which keeps the text in a sealed httpOnly cookie and puts none of it in the address", async () => {
    const res = await submit({ q: "Farah 9876543210", stage: "new", sort: "name", owner_id: "" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://app.test/staff/leads?stage=new&sort=name&searched=1");
    const cookie = res.cookies.get("na_lead_search");
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/staff/leads", maxAge: 600 });
    expect(res.headers.getSetCookie().join(" ")).not.toMatch(/Farah|9876543210/i);
  });

  it("forgets the text when the box is sent empty", async () => {
    const res = await submit({ q: "  ", stage: "new" });
    expect(res.headers.get("location")).toBe("https://app.test/staff/leads?stage=new");
    expect(res.cookies.get("na_lead_search")).toMatchObject({ value: "", maxAge: 0, path: "/staff/leads" });
  });

  it("comes back on the list from the cookie, and every link on the page carries the flag and not the text", async () => {
    const kept = (await submit({ q: "Farah" })).cookies.get("na_lead_search")?.value ?? "";
    jar.set("na_lead_search", kept);
    const { html, filters } = await show({ searched: "1" });
    expect(filters).toEqual({ q: "Farah" });
    expect(html).toContain('value="Farah"');
    expect(hrefs(html).filter((h) => /Farah|Priya|[?&]q=/.test(h))).toEqual([]);
    expect(hrefs(html)).toContain("/staff/leads?searched=1&amp;page=2");
    expect(hrefs(html)).toContain("/staff/leads?quick=mine&amp;searched=1");
    // The saved view made before this change holds a search: its link does not put it in the address.
    expect(hrefs(html)).toContain("/staff/leads?stage=new");
  });

  it("is not read from the address, and is not applied without the flag", async () => {
    expect((await show({ q: "mallory" })).filters).toEqual({});
    jar.set("na_lead_search", (await submit({ q: "Farah" })).cookies.get("na_lead_search")?.value ?? "");
    expect((await show({})).filters).toEqual({});
  });

  it("is not shown to another person on the same browser", async () => {
    jar.set("na_lead_search", (await submit({ q: "Farah" })).cookies.get("na_lead_search")?.value ?? "");
    const opened = openSession(staffCookie().slice("na_session=".length), ENV.SESSION_SECRET ?? "", Math.floor(Date.now() / 1000));
    if (!opened.ok) throw new Error("no session");
    const other = `na_session=${sealSession({ ...opened.session, sub: "u2" }, ENV.SESSION_SECRET ?? "")}`;
    expect((await show({ searched: "1" }, other)).filters).toEqual({});
  });

  it("is sent by POST from both boxes: the Leads page and the staff shell", async () => {
    const { html } = await show({});
    const page = html.match(/<form[^>]*>(?=(?:(?!<\/form>).)*name="q")/s)?.[0] ?? "";
    expect(page).toContain('method="post"');
    expect(page).toContain('action="/staff/leads/action"');
    const shell = renderToStaticMarkup(
      createElement(StaffShell, { groups: [], currentHref: "/staff", user: { name: "n", initials: "N", role: "r" }, title: "t", bottomNav: [], searchAction: "/staff/leads/action", children: null }),
    );
    const box = shell.match(/<form role="search"[^>]*>.*?<\/form>/s)?.[0] ?? "";
    expect(box).toContain('method="post"');
    expect(box).toContain('name="intent" value="search"');
    expect(box).toContain('name="q"');
  });
});
