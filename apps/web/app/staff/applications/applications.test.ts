import { NextRequest } from "next/server";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, staffCookie } from "../../../lib/test-support";
import { POST } from "./action/route";
import Applications from "./page";

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined) }) }));
vi.mock("../../../lib/staff-frame", () => ({ StaffFrame: ({ children }: { children: ReactNode }) => children, staffLang: () => "en" }));

const row = (n: number, lead_id: string | null) => ({
  id: `a${n}`, application_number: `NA-A27-00000${n}`, first_name: `First${n}`, last_name: "Rao", lead_id,
  programmes: [{ id: "p", name: { en: "BSc Physics", hi: "बीएससी भौतिकी" } }], academic_year: "2027-28", quota: "nri", status: "submitted",
  submitted_at: null, updated_at: "2026-12-20T05:00:00Z", owner_name: null, minor: true,
});

const show = async (roles: string[], query: Record<string, string> = {}) => {
  const f = fakeFetch({
    whoami: { json: { kind: "staff", roles } },
    list_applications: { json: { granted: true, code: "ok", total: 2, rows: [row(1, "lead-1"), row(2, null)] } },
    application_counts: { json: { granted: true, code: "ok", counts: { submitted: 2 } } },
    list_programmes: { json: [] },
    list_intakes: { json: [] },
  });
  vi.stubGlobal("fetch", f.fetch);
  jar.set("na_session", staffCookie().slice("na_session=".length));
  const html = renderToStaticMarkup((await Applications({ searchParams: Promise.resolve(query) })) as ReactElement);
  const sent = JSON.parse(f.calls.find((c) => c.url.includes("list_applications"))?.body ?? "{}");
  return { html, sent };
};

beforeEach(() => {
  jar.clear();
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the Applications list", () => {
  it("keeps what was typed in the search box out of the address, and hands it back to the list from the cookie", async () => {
    const form = new FormData();
    for (const [k, v] of Object.entries({ q: "NA-A27-000001", status: "draft", quota: "nri", minor: "nonsense" })) form.append(k, v);
    const res = await POST(new NextRequest("https://app.test/staff/applications/action", { method: "POST", body: form, headers: { origin: "https://app.test", cookie: staffCookie() } }));
    expect(res.headers.get("location")).toBe("https://app.test/staff/applications?status=draft&quota=nri&searched=1");
    expect(res.cookies.get("na_application_search")).toMatchObject({ httpOnly: true, path: "/staff/applications", maxAge: 600 });
    jar.set("na_application_search", res.cookies.get("na_application_search")!.value);
    expect((await show(["DIR"], { searched: "1" })).sent.p_filters).toEqual({ q: "NA-A27-000001" });
    expect((await show(["DIR"])).sent.p_filters).toEqual({});
  });

  it("offers the category filter to the director, scrutiny and merit officers only", async () => {
    for (const role of ["DIR", "SCR", "MOF"]) expect((await show([role])).html).toContain('name="category"');
    for (const role of ["CNS", "TL"]) expect((await show([role])).html).not.toContain('name="category"');
  });

  it("links a name to the lead record only when the list says this person can open it", async () => {
    const { html } = await show(["DIR"]);
    expect(html).toContain('href="/staff/leads/lead-1"');
    expect([...html.matchAll(/href="\/staff\/leads\//g)]).toHaveLength(1);
    expect(html).toContain("First2");
    expect(html).toContain("2027-28, NRI quota, Under\u00a018");
  });
});
