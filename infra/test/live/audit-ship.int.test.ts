import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { aws, awsRaw } from "../../src/live/aws-cli";
import { liveSuite } from "./gate";

// Roadmap R1-M4: the daily audit copy in the Object Lock bucket. A person with write access to the audit bucket sets
// AUDIT_BUCKET (newage-<college>-<env>-audit-<account>) and runs this on staging (governance mode) and, read-only parts, on production.
// It checks what packages/core/src/audit/ship.test.ts assumes of the bucket: the lock is on, 365 days, a shipped object holds its
// retention, cannot be deleted or overwritten, and the job has put today's object there.
// SKIPPED until AWS access exists; not part of the live-checks workflow, whose role is read-only (live-workflow.test.ts).
liveSuite("audit shipping on the real Object Lock bucket", "aws", () => {
  const bucket = process.env.AUDIT_BUCKET ?? "";
  const production = /-production-/.test(bucket);
  const DAY = 86_400_000;

  it("is given the audit bucket", () => {
    expect(bucket).toMatch(/^newage-[a-z0-9-]+-(preview|staging|production)-audit-\d{12}$/);
  });

  it("has Object Lock on with a default retention of at least 365 days", () => {
    const c = aws(["s3api", "get-object-lock-configuration", "--bucket", bucket]).ObjectLockConfiguration as { ObjectLockEnabled: string; Rule?: { DefaultRetention?: { Mode: string; Days?: number; Years?: number } } };
    expect(c.ObjectLockEnabled).toBe("Enabled");
    const r = c.Rule?.DefaultRetention;
    expect(r, "no default retention").toBeDefined();
    expect(production ? "COMPLIANCE" : "GOVERNANCE").toBe(r?.Mode);
    expect((r?.Days ?? 0) + (r?.Years ?? 0) * 365).toBeGreaterThanOrEqual(365);
  });

  it("has a shipped object from the last 36 hours, under retention until at least 364 days after it was written", () => {
    const list = aws(["s3api", "list-objects-v2", "--bucket", bucket, "--prefix", "audit/"]) as { Contents?: { Key: string; LastModified: string }[] };
    const shipped = (list.Contents ?? []).filter((o) => !o.Key.startsWith("audit/live-check/")).sort((a, b) => (a.Key < b.Key ? -1 : 1));
    const newest = shipped.at(-1);
    expect(newest, "no object has been shipped: is the daily job running?").toBeDefined();
    expect(Date.now() - new Date(newest?.LastModified ?? 0).getTime()).toBeLessThan(36 * 3_600_000);
    const ret = aws(["s3api", "get-object-retention", "--bucket", bucket, "--key", newest?.Key ?? ""]).Retention as { Mode: string; RetainUntilDate: string };
    expect(new Date(ret.RetainUntilDate).getTime() - new Date(newest?.LastModified ?? 0).getTime()).toBeGreaterThanOrEqual(364 * DAY);
  });

  // Writes an object that stays 365 days, so never on a COMPLIANCE bucket.
  it.skipIf(production)("keeps an object under retention and refuses to delete or overwrite it", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-ship-"));
    const body = join(dir, "check.jsonl");
    writeFileSync(body, '{"check":"live"}\n');
    // Under audit/live-check/, which s3ObjectLockStore.latest() ignores (it takes only keys shaped like objectKey()), so this object never becomes the shipper's tip.
    const key = `audit/live-check/${Date.now()}.jsonl`;
    const until = new Date(Date.now() + 365 * DAY).toISOString();
    const put = aws(["s3api", "put-object", "--bucket", bucket, "--key", key, "--body", body, "--object-lock-mode", "GOVERNANCE", "--object-lock-retain-until-date", until]);
    expect(put.VersionId, "the bucket is not versioned").toBeTruthy();
    const ret = aws(["s3api", "get-object-retention", "--bucket", bucket, "--key", key]).Retention as { Mode: string; RetainUntilDate: string };
    expect(ret.Mode).toBe("GOVERNANCE");
    expect(new Date(ret.RetainUntilDate).getTime() - Date.now()).toBeGreaterThan(364 * DAY);

    const del = awsRaw(["s3api", "delete-object", "--bucket", bucket, "--key", key, "--version-id", put.VersionId as string]);
    expect(del.status, "deleting a retained version must fail").not.toBe(0);
    expect(del.stderr).toMatch(/AccessDenied/);

    const again = awsRaw(["s3api", "put-object", "--bucket", bucket, "--key", key, "--body", body, "--if-none-match", "*"]);
    expect(again.status, "overwriting an existing key must fail").not.toBe(0);

    expect(aws(["s3api", "head-object", "--bucket", bucket, "--key", key]).VersionId).toBe(put.VersionId);
  });
});
