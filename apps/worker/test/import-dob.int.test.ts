import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { BlindIndexer, Envelope, LocalKeyProvider, protectContact } from "@newage/core/crypto";
import { checkImport, dirImportStore, errorReportCsv, finishImport, guessMapping, sourceHeaders, uploadSource, type CreateResult, type RowError } from "@newage/core/imports";
import { ID } from "@newage/core/rbac";

// R1-M9 acceptance: a sheet of 10 adult rows, 5 minors and 5 rows with no date of birth writes exactly 10 leads; the uploaded file is
// gone from the store when it ends; the error file holds row numbers and reasons only. It runs the import library as the web app does
// (upload, mapping, dry run, import), against the real api.* functions through PostgREST, as the director with a second factor.
// Needs the local stack and the probe fixture, like the PostgREST probe (see the postgrest-probe job in .github/workflows/ci.yml). It adds ten
// leads the probe would see, so it runs after `pnpm test:int` with the load test (vitest.int-load.config.ts).
const need = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. Run \`supabase start\` and export its status (see the postgrest-probe job in .github/workflows/ci.yml).`);
  return v;
};
const apiUrl = need("PROBE_API_URL").replace(/\/$/, "");
const anonKey = need("PROBE_ANON_KEY");
const jwtSecret = need("PROBE_JWT_SECRET");
const rest = `${apiUrl}/rest/v1`;

const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString("base64url");
function mint(claims: Record<string, unknown>): string {
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64(claims);
  return `${head}.${body}.${createHmac("sha256", jwtSecret).update(`${head}.${body}`).digest("base64url")}`;
}
const now = Math.floor(Date.now() / 1000);
const director = mint({ aud: "authenticated", role: "authenticated", sub: ID.staff.DIR, aal: "aal2", iat: now, exp: now + 1700 });
const counsellor = mint({ aud: "authenticated", role: "authenticated", sub: ID.staff.CNS_A, aal: "aal2", iat: now, exp: now + 1700 });

async function rpc<T>(token: string, fn: string, body: unknown): Promise<T> {
  const res = await fetch(`${rest}/rpc/${fn}`, { method: "POST", headers: { apikey: anonKey, Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${fn} answered ${res.status}: ${text.slice(0, 200)}`);
  return (text ? JSON.parse(text) : null) as T;
}

const RUN = randomBytes(4).toString("hex");
const SOURCE = `int-import-${RUN}`;
const COLLEGE = "int-college";

// The sheet: 10 adults, 5 children and 5 with no date of birth, in a mixed order. Phone numbers are made up from the run's own digits.
const digits = (): string => String(Number.parseInt(RUN, 16) % 10_000_000).padStart(7, "0");
function sheet(): { csv: string; adults: string[]; others: string[] } {
  const people: { name: string; dob: string }[] = [];
  for (let i = 1; i <= 10; i++) people.push({ name: `Adult${i} Imp${RUN}`, dob: `${1985 + i}-0${(i % 9) + 1}-1${i % 9}` });
  for (let i = 1; i <= 5; i++) people.push({ name: `Minor${i} Imp${RUN}`, dob: `${2013 - (i % 3)}-04-0${i}` });
  for (let i = 1; i <= 5; i++) people.push({ name: `Blank${i} Imp${RUN}`, dob: "" });
  const order = people.map((p, i) => ({ p, k: (i * 7) % 20 })).sort((a, b) => a.k - b.k).map((x) => x.p);
  const csv = ["Name,Phone,DOB", ...order.map((p, i) => `${p.name},9${digits()}${String(10 + i).padStart(2, "0")},${p.dob}`)].join("\n");
  return { csv, adults: people.slice(0, 10).map((p) => p.name), others: people.slice(10).map((p) => p.name) };
}

let dir = "";
afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

type Row = { id: string; first_name: string; last_name: string | null; source: string };
type Run = { status: string; rows: number; to_create: number; created: number; dropped_dob: number; errors: number; error_rows: RowError[] };

describe("import: adults only", () => {
  it("writes exactly the ten adults, leaves no file behind, and reports the others by row number only", async () => {
    dir = await mkdtemp(join(tmpdir(), "newage-int-import-"));
    const store = dirImportStore(dir);
    const { csv, adults, others } = sheet();

    // The college's keys, made for this run (the local provider, a root made now): the app does the same with its own settings.
    const provider = new LocalKeyProvider(randomBytes(32));
    const wrapped = (await provider.generateDataKey({ college: COLLEGE, purpose: "blind-index" })).wrapped;
    const bidx = await BlindIndexer.fromWrapped(provider, COLLEGE, wrapped);
    const env = new Envelope(provider, COLLEGE);

    // Only a person who may import can open a run.
    const refused = await rpc<{ started: boolean; code?: string }>(counsellor, "import_start", { p_id: randomUUID(), p_source: SOURCE, p_consent_basis: "none" });
    expect(refused).toMatchObject({ started: false, code: "not_permitted" });

    const id = randomUUID();
    expect(await rpc(director, "import_start", { p_id: id, p_source: SOURCE, p_consent_basis: "none" })).toMatchObject({ started: true });
    const up = await uploadSource(store, id, new TextEncoder().encode(csv));
    expect(up).toMatchObject({ rows: 20 });
    const head = await sourceHeaders(store, id);
    if ("error" in head) throw new Error(head.error);
    const mapping = guessMapping(head.headers);
    const programmes = await rpc<{ id: string; name: string }[]>(director, "list_programmes", {});

    const checked = await checkImport(store, id, mapping, SOURCE, {
      today: new Date(),
      basis: "none",
      programmes,
      protect: (leadId, contact) => protectContact(env, bidx, leadId, contact),
      newId: randomUUID,
      known: async (b) => (await rpc<{ phone: string[]; email: string[] }>(director, "existing_contacts", { p_phone_indexes: b.phone, p_email_indexes: b.email })) ?? { phone: [], email: [] },
    });
    if ("error" in checked) throw new Error(checked.error);
    expect(checked.counts).toMatchObject({ rows: 20, to_create: 10, dropped_dob: 10 });
    expect(await rpc(director, "import_checked", { p_id: id, p_counts: checked.counts, p_errors: checked.errors })).toMatchObject({ checked: true });
    // After the check the sheet is gone from the store: only the adults remain, already sealed.
    expect(await store.list("imports/")).toEqual([`imports/${id}/kept.json`]);

    expect(await rpc(director, "import_begin", { p_id: id })).toMatchObject({ begun: true });
    const done = await finishImport(store, id, async (args): Promise<CreateResult> => {
      const r = await rpc<{ created: boolean; id?: string; code?: string }>(director, "create_lead", args);
      return r.created && r.id ? { created: true, id: r.id } : { created: false, code: r.code ?? "failed" };
    });
    if ("error" in done) throw new Error(done.error);
    expect(done).toMatchObject({ created: 10, dropped_dob: 0 });
    expect(await rpc(director, "import_finish", { p_id: id, p_created: done.created, p_dropped: done.dropped_dob, p_without_consent: done.without_consent, p_errors: done.errors })).toMatchObject({ finished: true });

    // Exactly ten leads were written, all adults, none of the others (a child written would carry the same source and make eleven).
    const rows = await rpc<Row[]>(director, "search_leads", { p_filters: { source: SOURCE }, p_limit: 100, p_offset: 0, p_sort: "recent", p_total: false });
    expect(rows).toHaveLength(10);
    expect(rows.map((r) => `${r.first_name} ${r.last_name ?? ""}`.trim()).sort()).toEqual([...adults].sort());
    for (const name of others) expect(JSON.stringify(rows)).not.toContain(name.split(" ")[0]);

    // No file of the run is left in the store.
    expect(await store.list("imports/")).toEqual([]);
    expect((await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile())).toEqual([]);

    // The run, as the page and the error file read it: row numbers and reasons, nothing of any person.
    const run = await rpc<Run>(director, "get_import", { p_id: id });
    expect(run).toMatchObject({ status: "done", rows: 20, created: 10, dropped_dob: 10 });
    expect(run.error_rows).toHaveLength(10);
    for (const e of run.error_rows) {
      expect(Object.keys(e).sort()).toEqual(["reason", "row"]);
      expect(e.reason).toBe("no_adult_dob");
    }
    const csvOut = errorReportCsv(run.error_rows);
    expect(csvOut.split("\r\n").filter(Boolean)).toHaveLength(11);
    for (const line of csvOut.split("\r\n").filter(Boolean).slice(1)) expect(line).toMatch(/^\d+,[A-Za-z ,]+$/);
    for (const name of [...others, ...adults]) expect(csvOut).not.toContain(name.split(" ")[0]);
    expect(csvOut).not.toMatch(/\d{9}/);
  });
});
