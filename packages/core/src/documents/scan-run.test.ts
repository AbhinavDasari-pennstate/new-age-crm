import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { memoryImportStore } from "../imports/store";
import { runDocumentScan } from "./scan-run";
import { type MalwareScanner, standInScanner, type Verdict } from "./scanner";
import { localDocumentStore, type LocalDocumentStore } from "./store";

const eicar = ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTI", "VIRUS-TEST-FILE!$H+H*"].join("");
const sample = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const marksheet = sample("chromium-marksheet.pdf");
const aadhaar = sample("chromium-aadhaar.pdf");
const PDF = "application/pdf";
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

type Row = { id: string; key: string; sha256: string; size_bytes: number; content_type: string; waiting_seconds: number };
type Result = { p_id: string; p_status: string; p_note: string | null; p_sha256: string | null; p_content_type: string | null };

let files: ReturnType<typeof memoryImportStore>;
let store: LocalDocumentStore;
let scanner: MalwareScanner;
let waiting: Row[];
/** Every id ever added, oldest first: a file keeps its place after its verdict, as in the database. */
let order: string[];
let queue: { id: string; key: string }[];
let results: Result[];
let done: string[];
let calls: { name: string; args: Record<string, unknown>; auth: string | null }[];
/** What a database function answers, when a test wants something else than the usual. */
let answer: Record<string, () => Response>;
let lines: { level: string; event: string; fields: unknown }[];

const log = {
  info: (event: string, fields?: unknown) => void lines.push({ level: "info", event, fields }),
  error: (event: string, fields?: unknown) => void lines.push({ level: "error", event, fields }),
};

const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const name = String(url).split("/rest/v1/rpc/")[1]!;
  const args = JSON.parse(String(init?.body)) as Record<string, unknown>;
  calls.push({ name, args, auth: new Headers(init?.headers).get("authorization") });
  const other = answer[name];
  if (other) return other();
  if (name === "svc_documents_to_scan") {
    const from = args.p_after == null ? 0 : order.indexOf(String(args.p_after)) + 1;
    return Response.json(waiting.filter((w) => order.indexOf(w.id) >= from).slice(0, Number(args.p_limit)));
  }
  if (name === "svc_document_result") {
    const r = args as Result;
    results.push(r);
    waiting = waiting.filter((w) => w.id !== r.p_id);
    return Response.json(true);
  }
  if (name === "svc_files_to_delete") return Response.json(queue);
  done.push(String(args.p_id));
  queue = queue.filter((f) => f.id !== args.p_id);
  return Response.json(true);
}) as typeof fetch;

const run = () => runDocumentScan({ store, scanner, baseUrl: "http://db.test", serviceKey: "service-key", fetch: fakeFetch, log });
const refuse = () => Response.json({ message: "secret detail" }, { status: 500 });
const none = { clean: 0, infected: 0, refused: 0, error: 0, waiting: 0, failed: 0, deleted: 0, late: 0 };

async function add(bytes: Uint8Array | string, over: Partial<Row> = {}): Promise<Row & { released: string }> {
  const body = Buffer.from(bytes);
  const id = randomUUID();
  const row = { id, key: `quarantine/${id}`, sha256: sha(body), size_bytes: body.length, content_type: PDF, waiting_seconds: 5, ...over };
  await store.put(row.key, body, PDF);
  waiting.push(row);
  order.push(id);
  return { ...row, released: `documents/${id}` };
}
const released = () => files.keys().filter((k) => k.startsWith("documents/"));
const verdicts = (...v: Verdict[]): MalwareScanner => ({ verdict: async () => v.shift()! });

beforeEach(() => {
  files = memoryImportStore();
  store = localDocumentStore({ files, secret: randomBytes(32), now: Date.now });
  scanner = standInScanner(store);
  waiting = [];
  order = [];
  queue = [];
  results = [];
  done = [];
  calls = [];
  answer = {};
  lines = [];
});

describe("a waiting file", () => {
  it("is asked for a hundred at a time with the service key, and a clean one is stored as checked and recorded", async () => {
    const f = await add(marksheet);
    expect(await run()).toEqual({ ...none, clean: 1 });
    expect(calls[0]).toEqual({ name: "svc_documents_to_scan", args: { p_limit: 100, p_after: null }, auth: "Bearer service-key" });
    expect(Buffer.from((await store.get(f.released))!)).toEqual(marksheet);
    expect(results).toEqual([{ p_id: f.id, p_status: "clean", p_note: null, p_sha256: sha(marksheet), p_content_type: PDF }]);
  });

  it("is reached in the same pass behind a hundred that stay pending, and each file is asked about once", async () => {
    for (let i = 0; i < 100; i++) await add(marksheet);
    const last = await add(marksheet);
    const asked: string[] = [];
    scanner = { verdict: async (key) => (asked.push(key), key === last.key ? "clean" : "pending") };
    expect(await run()).toEqual({ ...none, clean: 1, waiting: 100 });
    expect(released()).toEqual([last.released]);
    expect(asked).toHaveLength(101);
    expect(new Set(asked).size).toBe(101);
  });

  it("stores the very bytes that were checked, even if the upload changes while it is being checked", async () => {
    const f = await add(marksheet);
    const get = store.get;
    store.get = async (key) => {
      const bytes = await get(key);
      if (key === f.key) await files.put(f.key, aadhaar);
      return bytes;
    };
    scanner = { verdict: async () => "clean" };
    await run();
    expect(Buffer.from((await get(f.released))!)).toEqual(marksheet);
    expect(results[0]).toMatchObject({ p_status: "clean", p_sha256: sha(marksheet) });
  });

  it("with the test virus is recorded as infected and never gets a documents key, and our code never reads it", async () => {
    await add(eicar);
    // The scanner keeps its own way to the bytes; what is watched from here on is what the run itself does.
    scanner = standInScanner({ get: store.get });
    const touched: string[] = [];
    store.get = async (key) => (touched.push(`get ${key}`), null);
    store.put = async (key) => void touched.push(`put ${key}`);
    expect(await run()).toEqual({ ...none, infected: 1 });
    expect(results).toMatchObject([{ p_status: "infected", p_note: null, p_sha256: null, p_content_type: null }]);
    expect(released()).toEqual([]);
    expect(touched).toEqual([]);
  });

  it("with the test virus still never gets a documents key when the scanner first says pending", async () => {
    const f = await add(eicar);
    const real = standInScanner(store);
    let asked = 0;
    scanner = { verdict: async (key) => (++asked === 1 ? "pending" : real.verdict(key)) };
    expect(await run()).toEqual({ ...none, waiting: 1 });
    expect(results).toEqual([]);
    expect(released()).toEqual([]);
    expect(await store.get(f.key)).not.toBeNull();
    expect(await run()).toEqual({ ...none, infected: 1 });
    expect(released()).toEqual([]);
  });

  it.each(["infected", "unscannable"] as const)("that the scanner calls %s is recorded without its bytes being read", async (v) => {
    await add(marksheet);
    scanner = verdicts(v);
    store.get = async () => {
      throw new Error("read");
    };
    await run();
    expect(results).toMatchObject([v === "infected" ? { p_status: "infected", p_note: null } : { p_status: "error", p_note: "unscannable" }]);
    expect(released()).toEqual([]);
  });

  it("is left alone for any answer that is not one of the known ones", async () => {
    await add(marksheet);
    scanner = verdicts("CLEAN" as Verdict);
    expect(await run()).toEqual({ ...none, waiting: 1 });
    expect(results).toEqual([]);
    expect(released()).toEqual([]);
  });

  it("that the scanner calls clean is still refused by our own check", async () => {
    await add(aadhaar);
    await add(marksheet, { sha256: sha(aadhaar) });
    await add("PK a zip");
    scanner = { verdict: async () => "clean" };
    expect(await run()).toEqual({ ...none, refused: 3 });
    expect(results.map((r) => [r.p_status, r.p_note, r.p_sha256])).toEqual([["refused", "aadhaar", null], ["refused", "changed", null], ["refused", "wrong_type", null]]);
    expect(released()).toEqual([]);
  });

  it("whose bytes are not in the store is recorded as missing", async () => {
    const f = await add(marksheet);
    await files.delete(f.key);
    expect(await run()).toEqual({ ...none, error: 1 });
    expect(results).toMatchObject([{ p_status: "error", p_note: "missing" }]);
  });
});

describe("a failure leaves the file waiting, and the next file is still done", () => {
  const boom = async (): Promise<never> => {
    throw new Error("secret detail");
  };
  /** Two files; `breakIt` makes a step fail for the first one only. */
  async function two(breakIt: (key: string, released: string) => void) {
    const first = await add(marksheet);
    const second = await add(marksheet);
    breakIt(first.key, first.released);
    const counts = await run();
    return { first, second, counts };
  }
  const only = <A extends unknown[], R>(bad: string, real: (key: string, ...rest: A) => Promise<R>) => (key: string, ...rest: A) => (key === bad ? boom() : real(key, ...rest));

  it.each(["verdict", "get", "put"] as const)("when %s throws: nothing recorded, nothing released, and it works the next time", async (step) => {
    const real = { get: store.get, put: store.put, verdict: scanner.verdict };
    const { first, second, counts } = await two((key, rel) => {
      // The scanner of its own, so that a broken get is the run's get.
      scanner = { verdict: async (k) => (step === "verdict" && k === key ? boom() : "clean") };
      if (step === "get") store.get = only(key, real.get);
      if (step === "put") store.put = only(rel, real.put);
    });
    expect(counts).toEqual({ ...none, clean: 1, failed: 1 });
    expect(results.map((r) => r.p_id)).toEqual([second.id]);
    expect(released()).toEqual([second.released]);
    store.get = real.get;
    store.put = real.put;
    scanner = { verdict: async () => "clean" };
    expect(await run()).toEqual({ ...none, clean: 1 });
    expect(results.map((r) => r.p_id)).toEqual([second.id, first.id]);
  });

  it("when the result call fails after the copy was made: the copy stays and the next pass decides", async () => {
    const first = await add(marksheet);
    const second = await add(marksheet);
    let n = 0;
    answer.svc_document_result = () => {
      if (++n === 1) return refuse();
      return Response.json(true);
    };
    expect(await run()).toEqual({ ...none, clean: 1, failed: 1 });
    expect(released()).toEqual([first.released, second.released].sort());
    expect(await store.get(first.key)).not.toBeNull();
  });

  it("when a refusal cannot be recorded: it is counted as failed and asked for again", async () => {
    await add(aadhaar);
    answer.svc_document_result = refuse;
    expect(await run()).toEqual({ ...none, failed: 1 });
    expect(released()).toEqual([]);
    delete answer.svc_document_result;
    expect(await run()).toEqual({ ...none, refused: 1 });
  });

  it("when the database does not want the copy: it is deleted", async () => {
    const f = await add(marksheet);
    answer.svc_document_result = () => Response.json(false);
    await run();
    expect(released()).toEqual([]);
    expect(await store.get(f.key)).not.toBeNull();
  });

  it("when deleting the unwanted copy throws: it is counted as failed and the pass goes on", async () => {
    const first = await add(marksheet);
    const second = await add(marksheet);
    answer.svc_document_result = () => Response.json(false);
    store.delete = only(first.released, store.delete);
    expect(await run()).toEqual({ ...none, clean: 1, failed: 1 });
    // The copy of the first stays in the store: the database's queue names it.
    expect(released()).toEqual([first.released]);
    expect(second.released).not.toBe(first.released);
  });
});

describe("the deletion queue", () => {
  async function queued(): Promise<{ id: string; key: string }> {
    const f = { id: randomUUID(), key: `quarantine/${randomUUID()}` };
    await store.put(f.key, marksheet, PDF);
    queue.push(f);
    return f;
  }

  it("is read a hundred at a time, each file deleted from the store and only then taken off", async () => {
    const f = await queued();
    answer.svc_file_deleted = () => {
      expect(files.keys()).not.toContain(f.key);
      return Response.json(true);
    };
    expect(await run()).toEqual({ ...none, deleted: 1 });
    expect(calls.find((c) => c.name === "svc_files_to_delete")?.args).toEqual({ p_limit: 100 });
    expect(calls.find((c) => c.name === "svc_file_deleted")?.args).toEqual({ p_id: f.id });
  });

  it("keeps a file whose delete throws, and goes on with the next", async () => {
    const first = await queued();
    const second = await queued();
    const real = store.delete;
    store.delete = async (key) => {
      if (key === first.key) throw new Error("secret detail");
      await real(key);
    };
    expect(await run()).toEqual({ ...none, deleted: 1, failed: 1 });
    expect(done).toEqual([second.id]);
    expect(queue).toEqual([first]);
    store.delete = real;
    expect(await run()).toEqual({ ...none, deleted: 1 });
    expect(queue).toEqual([]);
  });

  it("keeps a file it could not take off the list, and takes it off the next time", async () => {
    const f = await queued();
    answer.svc_file_deleted = refuse;
    expect(await run()).toEqual({ ...none, failed: 1 });
    delete answer.svc_file_deleted;
    expect(await run()).toEqual({ ...none, deleted: 1 });
    expect(done).toEqual([f.id]);
  });

  it("is emptied after the verdicts, so a refused file's upload goes in the same pass", async () => {
    await add(aadhaar);
    await run();
    expect(calls.map((c) => c.name)).toEqual(["svc_documents_to_scan", "svc_document_result", "svc_files_to_delete"]);
  });
});

describe("what is told", () => {
  it("raises one error line with the count for files waiting more than an hour, and counts no others", async () => {
    await add(marksheet, { waiting_seconds: 3601 });
    await add(marksheet, { waiting_seconds: 3600 });
    await add(marksheet, { waiting_seconds: 99_999 });
    await add(marksheet, { waiting_seconds: 7200 });
    scanner = verdicts("pending", "pending", "pending", "clean");
    answer.svc_document_result = refuse;
    expect(await run()).toEqual({ ...none, waiting: 3, failed: 1, late: 3 });
    expect(lines).toEqual([{ level: "error", event: "documents.scan_late", fields: { count: 3 } }]);
  });

  it("says nothing when nothing is late, and a file done in this pass is not late", async () => {
    await add(marksheet, { waiting_seconds: 7200 });
    expect(await run()).toEqual({ ...none, clean: 1 });
    expect(lines).toEqual([]);
  });

  it("answers numbers only", async () => {
    await add(marksheet);
    for (const v of Object.values(await run())) expect(typeof v).toBe("number");
  });

  it("fails the pass when the list of waiting files cannot be read", async () => {
    answer.svc_documents_to_scan = refuse;
    await expect(run()).rejects.toThrow();
  });
});
