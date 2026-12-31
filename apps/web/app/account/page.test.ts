import { createElement, Fragment, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, staffCookie } from "../../lib/test-support";
import Account from "./page";

// R2-M5: the college asks for documents of one application. The account page says so of that application and of no other.

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined) }) }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirected to ${to}`); } }));
vi.mock("../../components/breach-banner", () => ({ BreachBanner: () => null }));
vi.mock("../../lib/portal", () => ({ SignInFrame: ({ children }: { children: ReactNode }) => createElement(Fragment, null, children), LogOut: () => null }));
vi.mock("../../components/portal/links", () => ({ PortalLinks: () => null }));

const ASHA = "11111111-1111-4111-8111-00000000000a";
const VIKRAM = "11111111-1111-4111-8111-00000000000b";
const OWN = "11111111-1111-4111-8111-00000000000c";
const app = (id: string, lead: string, status: string) => ({
  id, lead_id: lead, status, application_number: "NA-A27-000001", academic_year: "2027-28", programmes: [], submitted_at: null, updated_at: "2026-12-20T00:00:00Z",
  resume_key: null, resume_section: null, fee_charged: false, dates: {},
});
const documents = (id: string, child: string | null, asked: string[]) => ({
  application_id: id, application_number: "NA-A27-000001", child, programmes: [], open: true, consent_needed: false, decided: false, required: [], documents: [],
  asked: asked.map((type) => ({ type, reason_code: "missing", note: null })),
});
const owned = (lead: string, first: string) => ({ role: "owner", lead_id: lead, enquiry_ref: `NA-27-${first}`, first_name: first, last_name: "Rao", consents: [], programmes: [] });
const options = { granted: true, consent: true, intakes: [], programmes: [] };

async function show(routes: { profiles: unknown; applications: unknown[]; documents: unknown[] }, q: Record<string, string> = {}): Promise<string> {
  const f = fakeFetch({
    my_profiles: { json: routes.profiles },
    my_applications: { json: routes.applications },
    application_options: { json: options },
    my_documents: { json: { digilocker: false, applications: routes.documents } },
    my_enquiry: { json: { lead_id: OWN, enquiry_ref: "NA-27-000001", first_name: "Meera", programmes: [], consents: [] } },
  });
  vi.stubGlobal("fetch", f.fetch);
  jar.set("na_session", staffCookie("google", "applicant").slice("na_session=".length));
  const html = renderToStaticMarkup((await Account({ searchParams: Promise.resolve(q) })) as ReactElement);
  expect(f.calls.filter((c) => c.url.includes("my_documents"))).toHaveLength(1);
  return html;
}
/** The words of every link to the Documents page, in order. */
const links = (html: string): string[] => [...html.matchAll(/<a [^>]*href="\/account\/documents[^"]*"[^>]*>([^<]*)<\/a>/g)].map((m) => m[1]!);

beforeEach(() => {
  jar.clear();
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("what the account page says is asked for", () => {
  const family = {
    profiles: { kind: "parent", verified: true, profiles: [owned(ASHA, "Asha"), owned(VIKRAM, "Vikram")] },
    applications: [app("a1", ASHA, "under_scrutiny"), app("a2", VIKRAM, "under_scrutiny")],
    documents: [documents("a1", "Asha", []), documents("a2", "Vikram", ["class_10", "class_12"])],
  };

  it("names the other child, and leaves this child's own step saying nothing", async () => {
    // The step comes first: a parent's line stands below the child's own part of the page.
    expect(links(await show(family, { child: ASHA }))).toEqual(["Documents", "Documents for Vikram: the college asks you for 2"]);
    expect(links(await show(family, { child: ASHA, lang: "hi" }))).toEqual(["दस्तावेज़", "Vikram के दस्तावेज़: कॉलेज आपसे 2 माँगता है"]);
  });

  it("says it on the step of the child it is asked of, once", async () => {
    expect(links(await show(family, { child: VIKRAM }))).toEqual(["Documents: the college asks you for 2"]);
  });

  it("counts each application on its own step, a newer draft beside it saying nothing of the other's", async () => {
    const one = {
      profiles: { kind: "self", verified: true, profiles: [] },
      applications: [app("b2", OWN, "draft"), app("b1", OWN, "under_scrutiny")],
      documents: [documents("b1", null, ["class_10", "class_12"]), documents("b2", null, [])],
    };
    // The draft's step is still to come, so it only names the page; the one in scrutiny says how many.
    expect(links(await show(one))).toEqual(["Documents", "Documents: the college asks you for 2"]);
  });

  it("keeps the plain line when no step carries a link and nothing is asked", async () => {
    const none = { profiles: { kind: "self", verified: true, profiles: [] }, applications: [], documents: [documents("b1", null, [])] };
    expect(links(await show(none))).toEqual(["Documents"]);
  });
});
