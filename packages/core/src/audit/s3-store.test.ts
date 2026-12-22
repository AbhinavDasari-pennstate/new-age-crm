import { describe, expect, it } from "vitest";
import { objectKey, s3ObjectLockStore } from "./ship";

// s3ObjectLockStore takes the AWS SDK's client and commands as arguments, so a fake bucket can stand in. These pin which
// keys count as shipped objects: the next shipAudit run starts from the newest one, so an object under audit/ that the
// shipper did not write (a live check, a note) must never be taken for it.
class ListObjectsV2Command { constructor(readonly input: Record<string, unknown>) {} }
class HeadObjectCommand { constructor(readonly input: Record<string, unknown>) {} }
class PutObjectCommand { constructor(readonly input: Record<string, unknown>) {} }

function bucket(keys: string[], pageSize = 1000) {
  const headed: string[] = [];
  const client = {
    async send(cmd: unknown) {
      if (cmd instanceof ListObjectsV2Command) {
        const start = Number(cmd.input.ContinuationToken ?? 0);
        const page = keys.slice(start, start + pageSize);
        const more = start + pageSize < keys.length;
        return { Contents: page.map((Key) => ({ Key })), IsTruncated: more, NextContinuationToken: more ? String(start + pageSize) : undefined };
      }
      if (cmd instanceof HeadObjectCommand) {
        const key = String(cmd.input.Key);
        headed.push(key);
        const m = /(\d{12})-(\d{12})\.jsonl$/.exec(key);
        return {
          VersionId: `v-${key}`,
          Metadata: { "from-id": String(Number(m?.[1] ?? 0)), "to-id": String(Number(m?.[2] ?? 0)), "last-hash": "ab".repeat(32), sha256: "cd".repeat(32) },
          ObjectLockMode: "GOVERNANCE",
          ObjectLockRetainUntilDate: new Date("2027-12-19T00:00:00Z"),
        };
      }
      throw new Error("unexpected command");
    },
  };
  return { headed, store: s3ObjectLockStore({ client, bucket: "b", PutObjectCommand, ListObjectsV2Command, HeadObjectCommand }) };
}

const k1 = objectKey(new Date("2026-12-18T01:00:00Z"), 1, 10);
const k2 = objectKey(new Date("2026-12-19T01:00:00Z"), 11, 20);

describe("s3ObjectLockStore.latest", () => {
  it("returns the newest shipped object", async () => {
    const { store, headed } = bucket([k1, k2]);
    const o = await store.latest();
    expect(o).toMatchObject({ key: k2, fromId: 11, toId: 20 });
    expect(headed).toEqual([k2]);
  });

  it("ignores a live-check object, which sorts after every dated key", async () => {
    const live = "audit/live-check/1766000000000.jsonl";
    expect(live > k2).toBe(true);
    const { store, headed } = bucket([k1, k2, live]);
    expect((await store.latest())?.key).toBe(k2);
    expect(headed).toEqual([k2]);
  });

  it("ignores anything else under audit/ that does not have the shape of a shipped key", async () => {
    const junk = ["audit/notes.txt", "audit/2026/12/20/11-20.jsonl", `${k2}.bak`, "audit/x/2026/12/20/000000000021-000000000030.jsonl", "audit/2026/12/20/000000000021-000000000030.json", "audit/2026/12/20/000000000021-000000000030.jsonl/"];
    const { store } = bucket([k1, ...junk]);
    expect((await store.latest())?.key).toBe(k1);
  });

  it("is empty when only other objects are there", async () => {
    const { store, headed } = bucket(["audit/live-check/1.jsonl", "audit/readme"]);
    expect(await store.latest()).toBeNull();
    expect(headed).toEqual([]);
  });

  it("finds the newest across pages", async () => {
    const keys = [k1, "audit/live-check/1.jsonl", k2, "audit/live-check/2.jsonl"];
    const { store } = bucket(keys, 1);
    expect((await store.latest())?.key).toBe(k2);
  });

  it("fails loudly when the newest object lacks its metadata, rather than shipping from the wrong place", async () => {
    const client = { async send(cmd: unknown) { return cmd instanceof ListObjectsV2Command ? { Contents: [{ Key: k2 }] } : { VersionId: "v", Metadata: {}, ObjectLockRetainUntilDate: new Date() }; } };
    const store = s3ObjectLockStore({ client, bucket: "b", PutObjectCommand, ListObjectsV2Command, HeadObjectCommand });
    await expect(store.latest()).rejects.toThrow(/missing its audit metadata/);
  });
});

// Nobody holds s3:PutObjectRetention, so the put sends no lock headers: the bucket's default retention locks the object, and the
// adapter reads it back and fails unless it did.
describe("s3ObjectLockStore.put", () => {
  const retainUntil = new Date("2027-12-19T01:00:00Z");
  const object = { key: k1, body: Buffer.from("x"), sha256: "cd".repeat(32), fromId: 1, toId: 10, lastHash: "ab".repeat(32), retainUntil, mode: "COMPLIANCE" as const };

  function locked(head: Record<string, unknown>) {
    const sent: unknown[] = [];
    const client = {
      async send(cmd: unknown) {
        sent.push(cmd);
        return cmd instanceof PutObjectCommand ? { VersionId: "v1" } : { VersionId: "v1", ObjectLockMode: "COMPLIANCE", ObjectLockRetainUntilDate: retainUntil, ...head };
      },
    };
    return { sent, store: s3ObjectLockStore({ client, bucket: "b", PutObjectCommand, ListObjectsV2Command, HeadObjectCommand }) };
  }

  it("sends no lock headers, and reports the retention the bucket set", async () => {
    const until = new Date(retainUntil.getTime() + 2000);
    const { store, sent } = locked({ ObjectLockRetainUntilDate: until });
    expect(await store.put(object)).toMatchObject({ versionId: "v1", retainUntil: until, mode: "COMPLIANCE" });
    const input = (sent[0] as PutObjectCommand).input;
    expect(Object.keys(input).filter((k) => k.startsWith("ObjectLock"))).toEqual([]);
    expect(input).toMatchObject({ Bucket: "b", Key: k1, IfNoneMatch: "*" });
    expect((sent[1] as HeadObjectCommand).input).toEqual({ Bucket: "b", Key: k1 });
  });

  it("allows the few minutes the two clocks may differ", async () => {
    const { store } = locked({ ObjectLockRetainUntilDate: new Date(retainUntil.getTime() - 4 * 60_000) });
    await expect(store.put(object)).resolves.toMatchObject({ versionId: "v1" });
  });

  it.each([
    ["no lock at all", { ObjectLockMode: undefined, ObjectLockRetainUntilDate: undefined }],
    ["the weaker mode", { ObjectLockMode: "GOVERNANCE" }],
    ["a shorter retention", { ObjectLockRetainUntilDate: new Date(retainUntil.getTime() - 86_400_000) }],
    ["another version", { VersionId: "v2" }],
  ])("fails loudly on %s", async (_name, head) => {
    await expect(locked(head).store.put(object)).rejects.toThrow(/is not locked in COMPLIANCE mode until 2027-12-19/);
  });
});
