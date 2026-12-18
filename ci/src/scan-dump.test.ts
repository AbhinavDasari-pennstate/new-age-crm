import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// ci/scan-dump.sh is the roadmap R1-M4 check that a database dump holds no plaintext contact data. These tests pin what it
// must catch (raw text and the hex a bytea column is dumped as) and when it must refuse to say "clean".
const script = new URL("../scan-dump.sh", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const dir = mkdtempSync(join(tmpdir(), "scan-dump-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const PHONE = "9810012345";
const EMAIL = "seed.one@example.test";
const hex = (s: string) => Buffer.from(s).toString("hex");
const header = "COPY app.lead_contact (lead_id, tenant_id, phone_enc, email_enc, alt_phone_enc) FROM stdin;\n";
let n = 0;
function scan(dump: string | Buffer, needles: string) {
  const d = join(dir, `dump-${++n}.sql`);
  const nd = join(dir, `needles-${n}.txt`);
  writeFileSync(d, dump);
  writeFileSync(nd, needles);
  const r = spawnSync("bash", [script, d, nd], { encoding: "utf8" });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

describe("scan-dump.sh", () => {
  it("passes a dump whose contact columns hold only ciphertext, and says how many needles it looked for", () => {
    const r = scan(`${header}id1\tt1\t\\\\x00a1b2c3d4e5f60718293a4b5c6d7e8f\t\\\\x00ffee\t\\N\n\\.\n`, `${PHONE}\n${EMAIL}\n`);
    expect(r.out).toMatch(/OK: 2 needles/);
    expect(r.status).toBe(0);
  });

  it("fails on a needle in the clear, and names its line and form without printing the value", () => {
    const r = scan(`${header}id1\tt1\t\\N\t\\N\t\\N\n\\.\nCOPY app.leads (phone_masked) FROM stdin;\n${PHONE}\n\\.\n`, `${PHONE}\n`);
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/\[plaintext-in-dump\] needle 1 \(text\) at dump line \d+/);
    expect(r.out).not.toContain(PHONE);
  });

  it("fails on a needle stored as plain bytes, which a dump shows as hex", () => {
    const r = scan(`${header}id1\tt1\t\\\\x${hex(PHONE)}\t\\N\t\\N\n\\.\n`, `${PHONE}\n`);
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/\[plaintext-in-dump\] needle 1 \(hex\)/);
  });

  it("matches hex however the dump cases it", () => {
    const r = scan(`${header}id1\tt1\t\\\\x${hex(EMAIL).toUpperCase()}\t\\N\t\\N\n\\.\n`, `${EMAIL}\n`);
    expect(r.status).toBe(1);
  });

  it("reports every needle that leaks, not only the first", () => {
    const r = scan(`${header}id1\tt1\t\\\\x${hex(PHONE)}\t\\\\x${hex(EMAIL)}\t\\N\n\\.\n`, `${PHONE}\n${EMAIL}\n`);
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/needle 1 \(hex\)/);
    expect(r.out).toMatch(/needle 2 \(hex\)/);
  });

  it("treats a needle as text, not as a pattern", () => {
    const r = scan(`${header}id1\tt1\tx\tx\t\\N\n\\.\n`, `.*\n`);
    expect(r.status).toBe(0);
  });

  it("refuses to pass with no needles", () => {
    const r = scan(`${header}id1\tt1\tx\tx\t\\N\n\\.\n`, `\n\n`);
    expect(r.status).toBe(2);
    expect(r.out).toMatch(/no needles/);
  });

  it("refuses to pass a dump that holds no lead_contact data, since that proves nothing", () => {
    const r = scan(`CREATE TABLE app.lead_contact (lead_id uuid);\n`, `${PHONE}\n`);
    expect(r.status).toBe(2);
    expect(r.out).toMatch(/no lead_contact rows/);
  });

  it("refuses a dump whose lead_contact table is empty", () => {
    const r = scan(`${header}\\.\nCOPY app.leads (phone_masked) FROM stdin;\n${PHONE}x\n\\.\n`, `${PHONE}\n`);
    expect(r.status).toBe(2);
    expect(r.out).toMatch(/lead_contact has no rows/);
  });

  it("accepts rows written as INSERT statements", () => {
    const r = scan(`INSERT INTO app.lead_contact (lead_id, phone_enc) VALUES ('id1', '\\x00a1');\n`, `${PHONE}\n`);
    expect(r.status).toBe(0);
  });

  it("refuses a dump in pg_dump's custom format, which it cannot read", () => {
    const r = scan(Buffer.concat([Buffer.from("PGDMP"), Buffer.from(`${header}${PHONE}\n`)]), `${PHONE}\n`);
    expect(r.status).toBe(2);
    expect(r.out).toMatch(/plain/);
  });

  it("refuses when a file is missing", () => {
    const r = spawnSync("bash", [script, join(dir, "nope.sql"), join(dir, "nope.txt")], { encoding: "utf8" });
    expect(r.status).toBe(2);
  });
});
