import { verhoeffCheckDigit } from "@newage/core/aadhaar";
import { IMPORT_LIMITS } from "@newage/core/imports";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, staffCookie } from "../../../../lib/test-support";
import { POST } from "./route";

const CSV = "Name,Phone,DOB\nAsha Rao,9876543210,1999-01-02\nRavi,9876543211,2012-05-05\n";
let dir = "";
const filesIn = async (): Promise<string[]> => (await readdir(dir, { recursive: true })).sort();
const upload = (file: Blob | null, fields: Record<string, string> = { source: "Career fair", basis: "none" }, headers: Record<string, string> = { origin: "https://app.test", cookie: staffCookie() }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  if (file) form.set("file", file, "sheet.csv");
  return new NextRequest("https://app.test/staff/imports/upload", { method: "POST", body: form, headers });
};
const location = (r: Response) => r.headers.get("location") ?? "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "newage-import-test-"));
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
  vi.stubEnv("APP_ENV", "test");
  vi.stubEnv("IMPORT_STORE_DIR", dir);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true });
});

describe("POST /staff/imports/upload", () => {
  it("opens a run, keeps the sheet in the store, and sends the person to the mapping step", async () => {
    const f = fakeFetch({ import_start: { json: { started: true } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(upload(new Blob([CSV])));
    const run = /run=([0-9a-f-]{36})&done=import_uploaded$/.exec(location(res))?.[1];
    expect(run).toBeTruthy();
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_id: run, p_source: "Career fair", p_consent_basis: "none" });
    expect(await filesIn()).toEqual(["imports", `imports\\${run}`, `imports\\${run}\\source`].map((p) => p.replaceAll("\\", process.platform === "win32" ? "\\" : "/")));
    // The database is told the source name and the basis, never a row of the sheet.
    expect(f.calls[0]?.body).not.toContain("Asha");
    expect(f.calls[0]?.body).not.toContain("9876543210");
  });

  it("refuses an Aadhaar number in the source before starting a run", async () => {
    const f = fakeFetch({ import_start: { json: { started: true } } });
    vi.stubGlobal("fetch", f.fetch);
    const source = "Fair 23456789012" + verhoeffCheckDigit("23456789012");
    const res = await POST(upload(new Blob([CSV]), { source, basis: "none" }));
    expect(location(res)).toBe("https://app.test/staff/imports?error=has_aadhaar");
    expect(f.calls).toEqual([]);
    // A number that the 80-character cut would split is still found: the check reads what was typed.
    const long = "x".repeat(68) + " 23456789012" + verhoeffCheckDigit("23456789012");
    expect(location(await POST(upload(new Blob([CSV]), { source: long, basis: "none" })))).toBe("https://app.test/staff/imports?error=has_aadhaar");
    // And a 13-digit run that the cut turns into a valid number is found in what is kept.
    const made = "x".repeat(67) + " 23456789012" + verhoeffCheckDigit("23456789012") + "0";
    expect(location(await POST(upload(new Blob([CSV]), { source: made, basis: "none" })))).toBe("https://app.test/staff/imports?error=has_aadhaar");
    expect(f.calls).toEqual([]);
  });

  it("refuses a file over the limit with 413 and stores nothing", async () => {
    const f = fakeFetch({ import_start: { json: { started: true } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(upload(new Blob(["x".repeat(IMPORT_LIMITS.maxBytes + 128 * 1024)])));
    expect(res.status).toBe(413);
    expect(f.calls).toEqual([]);
    expect(await filesIn()).toEqual([]);
  });

  it("stores nothing when the database says this person may not import", async () => {
    const f = fakeFetch({ import_start: { json: { started: false, code: "not_permitted" } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(upload(new Blob([CSV]))))).toBe("https://app.test/staff/imports?error=not_permitted");
    expect(await filesIn()).toEqual([]);
  });

  it("cancels the run and keeps no file for a sheet it cannot read", async () => {
    const f = fakeFetch({ import_start: { json: { started: true } }, import_cancel: { json: { cancelled: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(upload(new Blob([""]), { source: "Fair", basis: "none" })))).toBe("https://app.test/staff/imports?error=no_file");
    expect(location(await POST(upload(new Blob([new Uint8Array([0x50, 0x4b, 3, 4, 9, 9, 9, 9])]))))).toBe("https://app.test/staff/imports?error=unreadable");
    expect(f.calls.map((c) => c.url.split("/").pop())).toEqual(["import_start", "import_cancel"]);
    expect(await filesIn()).toEqual([]);
  });

  it("needs a file, a source name and a consent basis from the list", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(upload(null)))).toBe("https://app.test/staff/imports?error=no_file");
    expect(location(await POST(upload(new Blob([CSV]), { source: " ", basis: "none" })))).toBe("https://app.test/staff/imports?error=no_source");
    expect(location(await POST(upload(new Blob([CSV]), { source: "Fair", basis: "maybe" })))).toBe("https://app.test/staff/imports?error=bad_input");
    expect(f.calls).toEqual([]);
  });

  it("says imports are off where the file store is not set up (staging, production) and starts no run", async () => {
    vi.stubEnv("APP_ENV", "production");
    vi.stubEnv("DOCUMENTS_BUCKET", "");
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(upload(new Blob([CSV]))))).toBe("https://app.test/staff/imports?error=store");
    expect(f.calls).toEqual([]);
  });

  it("refuses another site and a session that is not college sign-in", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(upload(new Blob([CSV]), undefined, { origin: "https://evil.test", cookie: staffCookie() }))).status).toBe(403);
    expect(location(await POST(upload(new Blob([CSV]), undefined, { origin: "https://app.test", cookie: staffCookie("email") })))).toBe("https://app.test/staff/sign-in?error=sso_required");
    expect(f.calls).toEqual([]);
  });
});
