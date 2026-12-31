import { createElement, Fragment, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, staffCookie } from "../../../../lib/test-support";
import ScrutinyApplication from "./page";

// A server with no file store (every one outside dev and test, until the AWS account) cannot be started by the browser run,
// whose second app is a test server too, so what the page says there is proved here.

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined) }) }));
vi.mock("../../../../lib/staff-frame", () => ({ StaffFrame: ({ children }: { children: ReactNode }) => createElement(Fragment, null, children), staffLang: () => "en" }));

const APPLICATION = "33333333-3333-4333-8333-000000000001";
const FILE = "55555555-5555-4555-8555-000000000001";

async function show(): Promise<string> {
  const f = fakeFetch({
    whoami: { json: { kind: "staff", aal: "aal2", roles: ["SCR"] } },
    scrutiny_queue: { json: { granted: true, code: "ok", total: 0, rows: [] } },
    scrutiny_application: {
      json: {
        granted: true, code: "ok", typed: {}, can_finish: false,
        header: { id: APPLICATION, lead_id: APPLICATION, application_number: "NA-27-000102", first_name: "Asha", last_name: "Verma", date_of_birth: "2007-03-14", programmes: [], academic_year: "2027-28", quota: null, status: "under_scrutiny", minor: false },
        documents: [{ type: "class_10", for: "all", mandatory: true, newer: null, deficiency: null, document: { id: FILE, content_type: "image/jpeg", source: "upload", issuer: null, uploaded_at: "2026-12-01T00:00:00Z", verification_status: "pending", rejection_code: null, rejection_reason: null, decided_at: null, decided_by_name: null } }],
      },
    },
  });
  vi.stubGlobal("fetch", f.fetch);
  jar.set("na_session", staffCookie().slice("na_session=".length));
  return renderToStaticMarkup((await ScrutinyApplication({ params: Promise.resolve({ id: APPLICATION }), searchParams: Promise.resolve({ doc: "class_10" }) })) as ReactElement);
}

beforeEach(() => {
  jar.clear();
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the file on the officer's page", () => {
  it("says files cannot be opened where the server has no store, and shows no frame, picture or link to one", async () => {
    vi.stubEnv("APP_ENV", "production");
    const html = await show();
    expect(html).toContain("Files cannot be opened on this server yet. Ask your administrator.");
    expect(html).not.toMatch(/<(iframe|img)\b/);
    expect(html).not.toContain("/staff/scrutiny/file/");
    // Nobody can open the file, so nobody is offered a decision on it.
    expect(html).not.toMatch(/data-key="[vr]"/);
  });

  it("shows the picture and the link where there is one", async () => {
    vi.stubEnv("APP_ENV", "test");
    const html = await show();
    expect(html).toContain("<img");
    expect(html).toMatch(/data-key="v"/);
    expect(html).toMatch(/data-key="r"/);
    expect(html).toContain(`href="/staff/scrutiny/file/${FILE}"`);
    expect(html).not.toContain("Files cannot be opened");
  });
});
