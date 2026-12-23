import { documentsRuntime, type DocumentsRuntime } from "@newage/core/documents";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, PUT } from "./route";

const UUID = "00000000-0000-4000-8000-00000000f001";
let dir = "";
let runtime: DocumentsRuntime;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "na-files-route-"));
  vi.stubEnv("APP_ENV", "test");
  vi.stubEnv("DOCUMENT_STORE_DIR", dir);
  runtime = documentsRuntime(process.env)!;
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

/** A body with no length header that counts what was pulled from it. */
function body(size: number) {
  const seen = { pulled: 0 };
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(c) {
        if (seen.pulled >= size) return c.close();
        const n = Math.min(64 * 1024, size - seen.pulled);
        seen.pulled += n;
        c.enqueue(new Uint8Array(n));
      },
    },
    { highWaterMark: 0 },
  );
  return { seen, stream };
}
const put = (link: string, stream: ReadableStream<Uint8Array>) => PUT(new Request(`https://app.test${link}`, { method: "PUT", body: stream, duplex: "half" } as RequestInit));
async function partLink(bytes: number) {
  const id = await runtime.store.begin(`quarantine/${UUID}`, "application/pdf");
  return { id, link: await runtime.store.partLink(`quarantine/${UUID}`, id, 1, bytes) };
}

describe("PUT /api/v1/files", () => {
  it("stores a part sent with a signed link", async () => {
    const { id, link } = await partLink(100_000);
    const res = await put(link, body(100_000).stream);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await runtime.store.parts(`quarantine/${UUID}`, id)).toEqual([{ part: 1, bytes: 100_000 }]);
  });

  it("never reads the body of a request with no good signature", async () => {
    const { link } = await partLink(10);
    const b = body(16 * 1024 * 1024);
    expect((await put(link.replace("part=1", "part=2"), b.stream)).status).toBe(403);
    expect(b.seen.pulled).toBe(0);
  });

  it("answers a part that was cut off part way, and keeps nothing of it", async () => {
    const { id, link } = await partLink(100);
    const cut = new ReadableStream<Uint8Array>({ pull: (c) => c.error(new Error("aborted")) }, { highWaterMark: 0 });
    expect((await put(link, cut)).status).toBe(400);
    expect(await runtime.store.parts(`quarantine/${UUID}`, id)).toEqual([]);
  });

  it("reads no further than the signed length", async () => {
    const { link } = await partLink(10);
    const b = body(16 * 1024 * 1024);
    expect((await put(link, b.stream)).status).toBe(400);
    expect(b.seen.pulled).toBeLessThanOrEqual(128 * 1024);
  });
});

describe("GET /api/v1/files", () => {
  const released = async () => {
    await runtime.store.put(`documents/${UUID}`, new TextEncoder().encode("%PDF-1.7 hello"), "application/pdf");
    return runtime.store.readLink(`documents/${UUID}`, "application/pdf");
  };

  it("hands out the file with the type the link was made for, not to be cached or guessed", async () => {
    const res = await GET(new Request(`https://app.test${await released()}`));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("%PDF-1.7 hello");
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-disposition")).toBe("inline");
  });

  it("refuses a changed link and answers 404 for a file that is gone", async () => {
    const link = await released();
    expect((await GET(new Request(`https://app.test${link.replace("application%2Fpdf", "text%2Fhtml")}`))).status).toBe(403);
    await runtime.store.delete(`documents/${UUID}`);
    expect((await GET(new Request(`https://app.test${link}`))).status).toBe(404);
  });
});

describe("where there is no file store", () => {
  it.each(["staging", "production", ""])("APP_ENV %s answers 404 to both and reads nothing", async (env) => {
    const { link } = await partLink(10);
    vi.stubEnv("APP_ENV", env);
    const b = body(10);
    expect((await put(link, b.stream)).status).toBe(404);
    expect(b.seen.pulled).toBe(0);
    expect((await GET(new Request(`https://app.test${link}`))).status).toBe(404);
  });
});
