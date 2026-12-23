import { PART_BYTES } from "@newage/core/documents-client";
import { describe, expect, it } from "vitest";
import { encodeWithin, fitWithin, isPdf, missingParts, partRange, retryDelay, sendDocument, type Progress, type SendDeps } from "./upload";

const SIZE = PART_BYTES + 1000;

describe("the plan of parts", () => {
  it("cuts the file in 5 MiB parts with the rest in the last one", () => {
    expect(missingParts(1, [])).toEqual([1]);
    expect(missingParts(PART_BYTES, [])).toEqual([1]);
    expect(missingParts(PART_BYTES + 1, [])).toEqual([1, 2]);
    expect(partRange(SIZE, 1)).toEqual([0, PART_BYTES]);
    expect(partRange(SIZE, 2)).toEqual([PART_BYTES, SIZE]);
  });
  it("sends only what has not arrived", () => {
    expect(missingParts(SIZE, [1])).toEqual([2]);
    expect(missingParts(SIZE, [2, 1])).toEqual([]);
    expect(missingParts(SIZE, [7])).toEqual([1, 2]);
  });
});

describe("waiting between tries", () => {
  it("waits 1, 2, 4, 8 and then every 8 seconds, for 2 minutes at most", () => {
    const waits: number[] = [];
    for (let n = 0; ; n += 1) {
      const d = retryDelay(n);
      if (d === null) break;
      waits.push(d);
    }
    expect(waits.slice(0, 6)).toEqual([1000, 2000, 4000, 8000, 8000, 8000]);
    const total = waits.reduce((a, b) => a + b, 0);
    expect(total).toBeLessThanOrEqual(120_000);
    expect(total).toBeGreaterThan(110_000);
  });
});

describe("a photo", () => {
  it("is at most 2000 px on its longest side, in the same shape", () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 2000, height: 1500 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 1500, height: 2000 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(9000, 2)).toEqual({ width: 2000, height: 1 });
  });
  it("lowers the quality until it is about 1 MB or less", async () => {
    const tried: number[] = [];
    const blob = await encodeWithin(async (q) => {
      tried.push(q);
      return new Blob([new Uint8Array(q > 0.6 ? 1_200_000 : 900_000)]);
    });
    expect(blob.size).toBe(900_000);
    expect(tried.length).toBeGreaterThan(1);
    expect([...tried].sort((a, b) => b - a)).toEqual(tried);
  });
  it("is kept at the lowest quality when nothing gets it under", async () => {
    expect((await encodeWithin(async () => new Blob([new Uint8Array(2_000_000)]))).size).toBe(2_000_000);
  });
  it("is told from a PDF by its first bytes, not its name", () => {
    expect(isPdf(new TextEncoder().encode("junk\n%PDF-1.7"))).toBe(true);
    expect(isPdf(new Uint8Array([0xff, 0xd8, 0xff]))).toBe(false);
    // A photo whose camera notes happen to hold the PDF mark is still a photo.
    expect(isPdf(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, ...new TextEncoder().encode("%PDF-")]))).toBe(false);
  });
});

type Call = { path: string; body: Record<string, unknown> };
type Server = { have: number[]; calls: Call[]; puts: number[]; waits: number[]; seen: Progress[]; online: boolean; renewed: number };

/** A server that keeps the parts it receives. `fail` may break one request before it gets there. */
function world(o: { fail?: (what: string, n: number, s: Server) => Error | number | { status: number; data: Record<string, unknown> } | undefined; have?: number[] } = {}) {
  const s: Server = { have: [...(o.have ?? [])], calls: [], puts: [], waits: [], seen: [], online: true, renewed: 0 };
  const count = new Map<string, number>();
  const broken = (what: string) => {
    const n = (count.get(what) ?? 0) + 1;
    count.set(what, n);
    const f = o.fail?.(what, n, s);
    if (f instanceof Error) throw f;
    return f;
  };
  const deps: SendDeps = {
    async post(path, body) {
      s.calls.push({ path, body });
      const f = broken(path);
      if (typeof f === "object") return f;
      if (path === "start") return { status: 200, data: { status: "started", document_id: "d1", have: [...s.have] } };
      if (path === "parts") return { status: 200, data: { status: "ok", have: [...s.have] } };
      if (path === "part") return { status: 200, data: { status: "ok", url: `/put/${String(body.part)}` } };
      return { status: 200, data: s.have.length === 2 ? { status: "finished" } : { status: "incomplete", have: [...s.have] } };
    },
    async put(url, blob, loaded) {
      const part = Number(url.split("/")[2]);
      const f = broken(`put${part}`);
      if (typeof f === "number") return f;
      loaded(blob.size / 2);
      s.puts.push(part);
      if (!s.have.includes(part)) s.have.push(part);
      return 200;
    },
    wait: async (ms) => void s.waits.push(ms),
    online: () => s.online,
    backOnline: async () => void (s.online = true),
    renew: async () => void (s.renewed += 1),
  };
  const file = { applicationId: "a1", docType: "class_10", blob: new Blob([new Uint8Array(SIZE)]), sha256: "ab".repeat(32), contentType: "application/pdf" };
  return { s, run: () => sendDocument(deps, file, (p) => s.seen.push(p)) };
}
const net = () => new TypeError("network");

describe("sending a document", () => {
  it("starts, sends each part with a fresh link, and finishes", async () => {
    const { s, run } = world();
    expect(await run()).toBe("done");
    expect(s.calls.map((c) => c.path)).toEqual(["start", "part", "part", "finish"]);
    expect(s.calls[0]!.body).toEqual({ application_id: "a1", doc_type: "class_10", size: SIZE, sha256: "ab".repeat(32), content_type: "application/pdf" });
    expect(s.puts).toEqual([1, 2]);
    const percents = s.seen.map((p) => p.percent);
    expect(percents).toEqual([...percents].sort((a, b) => a - b));
    expect(Math.max(...percents)).toBeLessThan(100);
  });

  it("sends only the parts the server does not have", async () => {
    const { s, run } = world({ have: [1] });
    expect(await run()).toBe("done");
    expect(s.puts).toEqual([2]);
  });

  it("pauses when the connection drops, waits for it, asks what arrived and carries on", async () => {
    const { s, run } = world({
      fail: (what, n, s) => {
        if (what !== "put2" || n !== 1) return undefined;
        s.online = false;
        return net();
      },
    });
    expect(await run()).toBe("done");
    expect(s.seen.find((p) => p.state === "paused")?.percent).toBeGreaterThan(90);
    expect(s.waits).toEqual([]);
    expect(s.calls.map((c) => c.path)).toEqual(["start", "part", "part", "parts", "part", "finish"]);
    expect(s.puts).toEqual([1, 2]);
  });

  it("asks the server again what it has, rather than trust its own count", async () => {
    const { s, run } = world({
      fail: (what, n, s) => {
        if (what !== "put2" || n !== 1) return undefined;
        s.have = [];
        return net();
      },
    });
    expect(await run()).toBe("done");
    expect(s.puts).toEqual([1, 1, 2]);
  });

  it("tries again with growing waits, then gives up after 2 minutes", async () => {
    const { s, run } = world({ fail: (what) => (what === "put1" ? net() : undefined) });
    expect(await run()).toBe("failed");
    expect(s.waits.slice(0, 4)).toEqual([1000, 2000, 4000, 8000]);
    expect(s.waits.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(120_000);
    expect(s.seen.some((p) => p.state === "retrying")).toBe(true);
  });

  it("counts the waits afresh after each part that arrives", async () => {
    const { s, run } = world({ fail: (what, n) => (what.startsWith("put") && n <= 3 ? net() : undefined) });
    expect(await run()).toBe("done");
    expect(s.waits).toEqual([1000, 2000, 4000, 1000, 2000, 4000]);
  });

  it("does not go on for ever when finish keeps saying a part is missing", async () => {
    const { run } = world({ fail: (what) => (what === "finish" ? { status: 200, data: { status: "incomplete", have: [1] } } : undefined) });
    expect(await run()).toBe("failed");
  });

  it("takes a refused part link as a reason to try again with a new one", async () => {
    const { s, run } = world({ fail: (what, n) => (what === "put1" && n === 1 ? 403 : undefined) });
    expect(await run()).toBe("done");
    expect(s.calls.filter((c) => c.path === "part")).toHaveLength(3);
  });

  it("starts again when the server says the upload is gone", async () => {
    const { s, run } = world({ fail: (what, n) => (what === "finish" && n === 1 ? { status: 200, data: { status: "gone" } } : undefined) });
    expect(await run()).toBe("done");
    expect(s.calls.map((c) => c.path).filter((p) => p === "start")).toHaveLength(2);
  });

  it("retries a server error", async () => {
    const { run } = world({ fail: (what, n) => (what === "start" && n === 1 ? { status: 502, data: { status: "failed" } } : undefined) });
    expect(await run()).toBe("done");
  });

  it.each(["closed", "consent_needed", "verified", "too_many", "denied", "off"])("stops at once when the answer is %s", async (status) => {
    const { s, run } = world({ fail: (what) => (what === "start" ? { status: 200, data: { status } } : undefined) });
    expect(await run()).toBe(status);
    expect(s.calls).toHaveLength(1);
    expect(s.waits).toEqual([]);
  });

  it("stops at a request the server will not take, without trying again", async () => {
    for (const status of [400, 403, 413]) {
      const { s, run } = world({ fail: (what) => (what === "start" ? { status, data: {} } : undefined) });
      expect(await run()).toBe("failed");
      expect(s.calls).toHaveLength(1);
    }
  });

  it("renews the session once on a 401, and says signed out when that does not help", async () => {
    const out = { status: 401, data: { status: "signed_out" } };
    const once = world({ fail: (what, n) => (what === "part" && n === 1 ? out : undefined) });
    expect(await once.run()).toBe("done");
    expect(once.s.renewed).toBe(1);
    const gone = world({ fail: (what) => (what === "start" ? out : undefined) });
    expect(await gone.run()).toBe("signed_out");
    expect(gone.s.renewed).toBe(1);
  });
});
