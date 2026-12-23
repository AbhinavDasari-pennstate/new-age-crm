import { randomBytes, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { memoryImportStore } from "../imports/store";
import { localDocumentStore, type LocalDocumentStore } from "./store";

const PDF = "application/pdf";
let now = 0;
let files: ReturnType<typeof memoryImportStore>;
let store: LocalDocumentStore;
let id = "";
let q = "";
let d = "";

beforeEach(() => {
  now = 1_800_000_000_000;
  files = memoryImportStore();
  store = localDocumentStore({ files, secret: randomBytes(32), now: () => now });
  id = randomUUID();
  q = `quarantine/${id}`;
  d = `documents/${id}`;
});

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array | null) => (b ? new TextDecoder().decode(b) : null);
// The web route hands the store a way to read the body, not the body.
const body = (s: string) => async () => bytes(s);
const send = async (upload: string, part: number, content: string) => store.receive(await store.partLink(q, upload, part, content.length), body(content));

describe("the upload in parts", () => {
  it("is resumed: two of three parts, ask, send the third, complete", async () => {
    const up = await store.begin(q, PDF);
    expect(await send(up, 1, "aaa")).toEqual({ status: 200 });
    expect(await send(up, 3, "c")).toEqual({ status: 200 });
    expect(await store.parts(q, up)).toEqual([{ part: 1, bytes: 3 }, { part: 3, bytes: 1 }]);
    expect(await store.complete(q, up, 6)).toBe("incomplete");
    expect(await send(up, 2, "bb")).toEqual({ status: 200 });
    expect(await store.complete(q, up, 6)).toBe("done");
    expect(text(await store.get(q))).toBe("aaabbc");
  });

  it("sorts parts by number, not by name", async () => {
    const up = await store.begin(q, PDF);
    for (let n = 11; n >= 1; n -= 1) await send(up, n, String.fromCharCode(96 + n));
    expect((await store.parts(q, up))?.map((p) => p.part)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(await store.complete(q, up, 11)).toBe("done");
    expect(text(await store.get(q))).toBe("abcdefghijk");
  });

  it("stays incomplete, and keeps its parts, when the last part is missing or the sizes do not add up", async () => {
    const up = await store.begin(q, PDF);
    expect(await store.complete(q, up, 1)).toBe("incomplete");
    await send(up, 1, "aaa");
    expect(await store.complete(q, up, 5)).toBe("incomplete");
    expect(await store.complete(q, up, 2)).toBe("incomplete");
    expect(await store.parts(q, up)).toEqual([{ part: 1, bytes: 3 }]);
    expect(await store.get(q)).toBeNull();
  });

  it("takes a part sent again, the last one winning", async () => {
    const up = await store.begin(q, PDF);
    await send(up, 1, "old");
    await send(up, 1, "new");
    expect(await store.complete(q, up, 3)).toBe("done");
    expect(text(await store.get(q))).toBe("new");
  });

  it("answers done again after done, and no link changes anything after that", async () => {
    const up = await store.begin(q, PDF);
    const link = await store.partLink(q, up, 1, 3);
    await store.receive(link, body("abc"));
    expect(await store.complete(q, up, 3)).toBe("done");
    expect(await store.complete(q, up, 3)).toBe("done");
    expect(await store.parts(q, up)).toBeNull();
    expect(await store.receive(link, body("xyz"))).toEqual({ status: 409 });
    // Not even through a second upload opened for the same key.
    const second = await store.begin(q, PDF);
    expect(await send(second, 1, "xyz")).toEqual({ status: 409 });
    expect(text(await store.get(q))).toBe("abc");
    expect(files.keys().filter((k) => k.includes(up))).toEqual([]);
  });

  it("says gone for an upload it never heard of", async () => {
    expect(await store.parts(q, randomUUID())).toBeNull();
    expect(await store.complete(q, randomUUID(), 3)).toBe("gone");
    expect(await store.complete(q, "../x", 3)).toBe("gone");
    expect(await store.parts(q, "../x")).toBeNull();
  });

  it("puts a half written file right from the parts", async () => {
    const up = await store.begin(q, PDF);
    await send(up, 1, "abc");
    await files.put(q, bytes("a"));
    expect(await store.complete(q, up, 3)).toBe("done");
    expect(text(await store.get(q))).toBe("abc");
  });

  it("is removed with the file: delete takes unfinished parts too, and twice is fine", async () => {
    const up = await store.begin(q, PDF);
    await send(up, 1, "abc");
    const link = await store.partLink(q, up, 2, 1);
    const other = `quarantine/${randomUUID()}`;
    const otherUp = await store.begin(other, PDF);
    await store.delete(q);
    await store.delete(q);
    expect(await store.parts(q, up)).toBeNull();
    expect(await store.complete(q, up, 3)).toBe("gone");
    expect(await store.receive(link, body("d"))).toEqual({ status: 409 });
    expect(files.keys().filter((k) => k.includes(id))).toEqual([]);
    expect(await store.parts(other, otherUp)).toEqual([]);
  });

  it("deleting a released copy leaves the upload of the same id alone", async () => {
    const up = await store.begin(q, PDF);
    await store.put(d, bytes("x"), PDF);
    await store.delete(d);
    expect(await store.get(d)).toBeNull();
    expect(await store.parts(q, up)).toEqual([]);
  });
});

describe("signed links", () => {
  async function download(): Promise<string> {
    await store.put(d, bytes("released"), PDF);
    return store.readLink(d, PDF);
  }
  async function upload(): Promise<{ up: string; link: string }> {
    const up = await store.begin(q, PDF);
    return { up, link: await store.partLink(q, up, 1, 3) };
  }

  it("are relative URLs under /api/v1/files", async () => {
    expect((await upload()).link.startsWith("/api/v1/files?")).toBe(true);
    expect((await download()).startsWith("/api/v1/files?")).toBe(true);
  });

  it.each([[59_000, 200], [60_000, 403], [61_000, 403]])("after %i ms a download answers %i", async (later, status) => {
    const link = await download();
    now += later;
    expect((await store.serve(link)).status).toBe(status);
  });

  it.each([[59_000, 200], [60_000, 403], [61_000, 403]])("after %i ms an upload answers %i", async (later, status) => {
    const { link } = await upload();
    now += later;
    expect(await store.receive(link, body("abc"))).toEqual({ status });
  });

  it("serve the bytes with the content type the link was made for, also from a full address", async () => {
    const link = await download();
    expect(await store.serve(link)).toEqual({ status: 200, bytes: bytes("released"), contentType: PDF });
    expect((await store.serve(`https://college.example${link}`)).status).toBe(200);
  });

  it("answer 404 for a released file that is gone", async () => {
    const link = await download();
    await store.delete(d);
    expect(await store.serve(link)).toEqual({ status: 404 });
  });

  it("are refused when the key, the type, the expiry or the signature is changed", async () => {
    const link = await download();
    const changed = [
      link.replace(id, randomUUID()),
      link.replace("documents%2F", "quarantine%2F"),
      link.replace("application%2Fpdf", "text%2Fhtml"),
      link.replace(/expires=(\d+)/, (_m, n: string) => `expires=${Number(n) + 1}`),
      link.replace(/.$/, (c) => (c === "0" ? "1" : "0")),
      link.replace(/&sig=.*$/, ""),
      link.replace(/sig=.*$/, "sig=zz"),
      `${link}&key=quarantine%2F${id}`,
      link.replace("/files?", "/other?"),
      "http://[",
      "",
    ];
    for (const l of changed) expect({ l, ...(await store.serve(l)) }).toEqual({ l, status: 403 });
  });

  it("are refused when the upload, the part or the size is changed", async () => {
    const { link } = await upload();
    for (const l of [link.replace("part=1", "part=2"), link.replace("bytes=3", "bytes=4"), link.replace(/upload=[^&]+/, `upload=${randomUUID()}`), link.replace(id, randomUUID())]) {
      expect(l).not.toBe(link);
      expect(await store.receive(l, body(l.includes("bytes=4") ? "abcd" : "abc"))).toEqual({ status: 403 });
    }
  });

  it("do one thing only: an upload link reads nothing and a download link writes nothing", async () => {
    const { link } = await upload();
    const read = await download();
    expect(await store.serve(link)).toEqual({ status: 403 });
    expect(await store.receive(read, body("released"))).toEqual({ status: 403 });
  });

  it("take exactly the size they name, not a byte more or less", async () => {
    const { up, link } = await upload();
    expect(await store.receive(link, body("ab"))).toEqual({ status: 400 });
    expect(await store.receive(link, body("abcd"))).toEqual({ status: 400 });
    expect(await store.parts(q, up)).toEqual([]);
  });

  it("never read the body of a request that is not signed, or whose link has run out", async () => {
    const { link } = await upload();
    let reads = 0;
    const read = async () => {
      reads += 1;
      return bytes("abc");
    };
    expect(await store.receive(link.replace("part=1", "part=2"), read)).toEqual({ status: 403 });
    now += 61_000;
    expect(await store.receive(link, read)).toEqual({ status: 403 });
    expect(reads).toBe(0);
  });

  it("accept a slow part that began in time, and ask for no more than the signed length", async () => {
    const { up, link } = await upload();
    const asked: number[] = [];
    const slow = async (max: number) => {
      asked.push(max);
      now += 300_000;
      return bytes("abc");
    };
    expect(await store.receive(link, slow)).toEqual({ status: 200 });
    expect(asked).toEqual([3]);
    expect(await store.parts(q, up)).toEqual([{ part: 1, bytes: 3 }]);
  });

  it("refuse a body that the reader gave up on as too long", async () => {
    const { up, link } = await upload();
    expect(await store.receive(link, async () => null)).toEqual({ status: 400 });
    expect(await store.parts(q, up)).toEqual([]);
  });

  it("are worth nothing under another secret", async () => {
    const link = await download();
    const other = localDocumentStore({ files, secret: randomBytes(32), now: () => now });
    expect(await other.serve(link)).toEqual({ status: 403 });
  });
});

describe("keys", () => {
  const bad = () => [
    "", "quarantine", "quarantine/", `quarantine/${id}/..`, `quarantine/../documents/${id}`, `../quarantine/${id}`, `/quarantine/${id}`,
    `quarantine\\${id}`, `quarantine/${id}\n`, `quarantine/${id.toUpperCase()}`, "quarantine/a.pdf", `uploads/${id}`, "link-secret",
  ];

  it("are quarantine/<uuid> or documents/<uuid> and nothing else", async () => {
    for (const k of bad()) {
      await expect(store.put(k, bytes("x"), PDF)).rejects.toThrow("invalid document key");
      await expect(store.get(k)).rejects.toThrow("invalid document key");
      await expect(store.delete(k)).rejects.toThrow("invalid document key");
      await expect(store.begin(k, PDF)).rejects.toThrow("invalid document key");
      await expect(store.readLink(k, PDF)).rejects.toThrow("invalid document key");
    }
    expect(files.keys()).toEqual([]);
  });

  it("can be written to only in quarantine and read by link only once released", async () => {
    await expect(store.begin(d, PDF)).rejects.toThrow("invalid document key");
    await expect(store.partLink(d, randomUUID(), 1, 3)).rejects.toThrow("invalid document key");
    await expect(store.parts(d, randomUUID())).rejects.toThrow("invalid document key");
    await expect(store.complete(d, randomUUID(), 3)).rejects.toThrow("invalid document key");
    await expect(store.readLink(q, PDF)).rejects.toThrow("invalid document key");
  });

  it("refuses a part link for a part number, size or upload id that cannot be", async () => {
    const up = await store.begin(q, PDF);
    for (const [u, part, size] of [[up, 0, 1], [up, 1.5, 1], [up, 10_001, 1], [up, 1, 0], [up, 1, 10_485_761], ["x/y", 1, 1]] as const) {
      await expect(store.partLink(q, u, part, size)).rejects.toThrow();
    }
  });
});
