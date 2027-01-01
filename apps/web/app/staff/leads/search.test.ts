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
const lang = vi.hoisted(() => ({ value: "en" as "en" | "hi" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined) }) }));
vi.mock("../../../lib/staff-frame", () => ({ StaffFrame: ({ children }: { children: ReactNode }) => children, staffLang: () => lang.value, seesLeadHistory: () => true }));

const reads = (inView = 120) =>
  fakeFetch({
    whoami: { json: { kind: "staff", roles: ["DIR"] } },
    search_leads: { json: [] },
    lead_counts: { json: { in_view: inView, untouched: 0, overdue: 0, unassigned: 0 } },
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

const show = async (query: Record<string, string>, session = staffCookie(), inView = 120) => {
  const f = reads(inView);
  vi.stubGlobal("fetch", f.fetch);
  jar.set("na_session", session.slice("na_session=".length));
  const html = renderToStaticMarkup((await Leads({ searchParams: Promise.resolve(query) })) as ReactElement);
  const searched = JSON.parse(f.calls.find((c) => c.url.includes("search_leads"))?.body ?? "{}");
  return { html, filters: searched.p_filters as Record<string, string> };
};

const hrefs = (html: string): string[] => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1] ?? "");

beforeEach(() => {
  jar.clear();
  lang.value = "en";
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

  // Keeping the text out of the address is not enough: the browser's own form history would offer it to the next person on a shared profile.
  it("is not offered back by the browser's form history, in either box", async () => {
    const { html } = await show({});
    const shell = renderToStaticMarkup(
      createElement(StaffShell, { groups: [], currentHref: "/staff", user: { name: "n", initials: "N", role: "r" }, title: "t", bottomNav: [], searchAction: "/staff/leads/action", children: null }),
    );
    for (const markup of [html, shell]) {
      expect(markup.match(/<input[^>]*name="q"[^>]*>/)?.[0]).toMatch(/autocomplete="off"/i);
    }
  });
});

const keep = async (q: string) => jar.set("na_lead_search", (await submit({ q })).cookies.get("na_lead_search")?.value ?? "");
const ENDED_ALL = "Your search has ended. This is the full list.";
const ENDED_FILTERED = "Your search has ended. Your other filters are still on.";

// The text is kept for ten minutes. A reload after that must not pass the unfiltered list off as the search.
describe("a Leads search that has expired", () => {
  it("says the search has ended and that this is the full list, in plain words that are neither done nor refused", async () => {
    const { html, filters } = await show({ searched: "1" });
    expect(filters).toEqual({});
    expect(html).toContain(`<p role="status" class="text-lead"><span class="text-ink">${ENDED_ALL}</span></p>`);
    expect(html).not.toContain(ENDED_FILTERED);
  });

  it("says the other filters are still on when they are", async () => {
    const others: Record<string, string>[] = [{ stage: "new" }, { quick: "mine" }];
    for (const other of others) {
      const { html } = await show({ searched: "1", ...other });
      expect(html, JSON.stringify(other)).toContain(ENDED_FILTERED);
      expect(html).not.toContain(ENDED_ALL);
    }
  });

  it("is said on its own line, beside a done or an error notice", async () => {
    const done = (await show({ searched: "1", done: "view_saved" })).html;
    expect(done).toContain("The view was saved.</span></p>");
    expect(done).toContain(`${ENDED_ALL}</span></p>`);
    const refused = (await show({ searched: "1", error: "bad_input" })).html;
    expect(refused.match(/role="status"/g)).toHaveLength(2);
    expect(refused).toContain(ENDED_ALL);
  });

  it("is not said on the plain list, nor while a search works", async () => {
    expect((await show({})).html).not.toContain("Your search has ended");
    expect((await show({ stage: "new" })).html).not.toContain("Your search has ended");
    await keep("Farah");
    expect((await show({ searched: "1" })).html).not.toContain("Your search has ended");
  });

  it("is said in Hindi", async () => {
    lang.value = "hi";
    expect((await show({ searched: "1" })).html).toContain("आपकी खोज समाप्त हो गई है। यह पूरी सूची है।");
    expect((await show({ searched: "1", stage: "new" })).html).toContain("आपकी खोज समाप्त हो गई है। आपके बाकी फ़िल्टर अभी भी लगे हैं।");
  });
});

describe("the Leads count", () => {
  it("is singular for one lead and plural otherwise", async () => {
    const count = async (n: number) => (await show({}, staffCookie(), n)).html.match(/<span class="font-sans">([^<]*)<\/span>/)?.[1];
    expect(await count(1)).toBe("1 lead");
    expect(await count(0)).toBe("0 leads");
    expect(await count(2)).toBe("2 leads");
    lang.value = "hi";
    expect(await count(1)).toBe("1 लीड");
  });
});

// A saved view keeps the filters and never the search text. Without a word, "Imran, contacted" shared with the team gives every Contacted lead.
describe("saving a view while a search is on", () => {
  const ONLY = "Saves the filters only, not the search.";

  it("says under the save form that the search is not saved", async () => {
    await keep("Imran");
    const { html } = await show({ searched: "1", stage: "contacted" });
    expect(html).toMatch(new RegExp(`value="save_view".*?</form><p class="[^"]*text-note text-mut[^"]*">${ONLY}</p>`, "s"));
    lang.value = "hi";
    expect((await show({ searched: "1", stage: "contacted" })).html).toContain("केवल फ़िल्टर सहेजे जाएँगे, खोज नहीं।");
  });

  it("says nothing without a search, expired or not, and nothing where there is no save form", async () => {
    const queries: Record<string, string>[] = [{ stage: "contacted" }, { stage: "contacted", searched: "1" }];
    for (const query of queries) {
      const { html } = await show(query);
      expect(html).toContain('value="save_view"');
      expect(html).not.toContain(ONLY);
    }
    await keep("Imran");
    expect((await show({ searched: "1" })).html).not.toContain(ONLY);
  });
});
