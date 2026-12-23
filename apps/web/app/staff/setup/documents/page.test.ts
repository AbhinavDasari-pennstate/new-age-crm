import { createElement, Fragment, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, staffCookie } from "../../../../lib/test-support";
import Documents from "./page";

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined) }) }));
vi.mock("../../../../lib/staff-frame", () => ({ StaffFrame: ({ children }: { children: ReactNode }) => createElement(Fragment, null, children), staffLang: () => "en" }));

const PROG = "33333333-3333-4333-8333-000000000001";

async function show({ ref = null as string | null, aal = "aal2", settings = undefined as { status: number; json: unknown } | undefined, query = {} as Record<string, string> } = {}): Promise<string> {
  const f = fakeFetch({
    whoami: { json: { kind: "staff", aal, roles: ["ADM"] } },
    document_settings: settings ?? {
      json: {
        digilocker_ref: ref,
        programmes: [
          { id: PROG, name: "BSc Physics", required: [{ type: "passport", for: "nri_foreign" }, { type: "class_10", for: "all" }, { type: "income_certificate", for: "if_applies" }, { type: "photo", for: "all" }] },
          { id: "33333333-3333-4333-8333-000000000002", name: "MA English", required: [] },
        ],
      },
    },
  });
  vi.stubGlobal("fetch", f.fetch);
  jar.set("na_session", staffCookie().slice("na_session=".length));
  return renderToStaticMarkup((await Documents({ searchParams: Promise.resolve(query) })) as ReactElement);
}
const state = (html: string): string => (html.match(/data-testid="digilocker-state".*?<\/p>/s)?.[0] ?? "").replace(/<[^>]*>/g, "");

beforeEach(() => {
  jar.clear();
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
  vi.stubEnv("APP_ENV", "test");
  vi.stubEnv("DIGILOCKER_BASE_URL", "");
  vi.stubEnv("DIGILOCKER_CLIENT_ID", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("what each programme asks for", () => {
  it("says it in groups, in plain words, and only the groups that have something", async () => {
    const text = (await show()).replace(/<[^>]*>/g, "\n");
    expect(text).toContain("Everyone: Class 10 marksheet, Passport size photograph");
    expect(text).toContain("NRI and foreign applicants: Passport");
    expect(text).toContain("If it applies: Income certificate");
    expect(text).toContain("Nothing is asked for yet.");
    expect(text.match(/Everyone:/g)).toHaveLength(1);
  });

  it("opens one programme's form with a choice for each type, set to what is asked now, and never Aadhaar", async () => {
    const html = await show({ query: { edit: PROG } });
    const selects = [...html.matchAll(/<select[^>]*name="(for_[a-z0-9_]+)".*?<\/select>/gs)];
    expect(selects).toHaveLength(12);
    const chosen = Object.fromEntries(selects.map((m) => [m[1], m[0].match(/<option value="([^"]*)" selected=""/)?.[1]]));
    expect(chosen).toMatchObject({ for_class_10: "all", for_passport: "nri_foreign", for_income_certificate: "if_applies", for_photo: "all", for_class_12: "no" });
    expect(html.toLowerCase()).not.toContain("aadhaar");
    expect(html).toContain(`name="programme_id" value="${PROG}"`);
  });
});

describe("the DigiLocker line", () => {
  it("is off with no reference, and offers nothing to clear", async () => {
    const html = await show();
    expect(state(html)).toContain("Off. Applicants send their files themselves.");
    expect(html).not.toContain("Clear and turn it off");
  });

  it("is on with a reference and DigiLocker connected, and names what it can fetch", async () => {
    vi.stubEnv("DIGILOCKER_BASE_URL", "https://dl.test");
    vi.stubEnv("DIGILOCKER_CLIENT_ID", "client");
    const html = await show({ ref: "DL-7" });
    expect(state(html)).toContain("On. Applicants can fetch these from DigiLocker: Class 10 marksheet, Class 12 marksheet, Category certificate, Income certificate.");
    expect(html).toContain("Clear and turn it off");
  });

  it("says when a reference is recorded but this server has no DigiLocker", async () => {
    const html = await show({ ref: "DL-7" });
    expect(state(html)).toContain("An approval reference is recorded, but DigiLocker is not connected on this server, so applicants send their files themselves.");
    expect(html).toContain("Clear and turn it off");
  });

  it.each([null, "DL-7"])("is off where the server cannot take files, whatever else is set up (reference %s)", async (ref) => {
    vi.stubEnv("APP_ENV", "production");
    vi.stubEnv("DIGILOCKER_BASE_URL", "https://dl.test");
    vi.stubEnv("DIGILOCKER_CLIENT_ID", "client");
    expect(state(await show({ ref }))).toContain("Off. Applicants cannot send or fetch files on this server yet.");
  });
});

describe("who sees it", () => {
  it("tells a person without the second factor to finish it, and asks the database for nothing", async () => {
    const html = await show({ aal: "aal1", settings: { status: 500, json: {} } });
    expect(html).toContain("Your authenticator step is not finished.");
    expect(html).toContain('href="/staff/mfa"');
    expect(html).not.toContain("<form");
  });

  it("tells a person without the permission that their roles do not include it", async () => {
    const html = await show({ settings: { status: 403, json: { code: "42501", message: "setup.manage required" } } });
    expect(html).toContain("Your roles do not include this page.");
    expect(html).not.toContain("<form");
  });
});
