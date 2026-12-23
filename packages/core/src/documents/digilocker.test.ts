import { describe, expect, it } from "vitest";
import { DigiLockerError } from "../parent/digilocker";
import { GATEWAY_TIMEOUT_MS, HttpDigiLockerDocuments } from "./digilocker";
import { MAX_BYTES } from "./types";

type Init = RequestInit & { body: string };
const make = (answer: (url: string, init: Init) => Response | Promise<Response>, timeoutMs?: number) => {
  const calls: { url: string; init: Init }[] = [];
  const dl = new HttpDigiLockerDocuments({
    baseUrl: "https://dl.example/", clientId: "client-1", redirectUri: "https://app.example/cb", ...(timeoutMs ? { timeoutMs } : {}),
    fetch: (async (url: string, init: Init) => {
      calls.push({ url, init });
      return answer(url, init);
    }) as unknown as typeof fetch,
  });
  return { dl, calls };
};
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
const doc = { ref: "r1", type: "class_12", issuer: "CBSE", holder: { name: "Meera Rao", dob: "1985-02-03" } };
const listing = (documents: unknown[], access: unknown = "acc-1") => () => json({ access, documents });
const code = (c: string) => expect.objectContaining({ code: c });

describe("DigiLocker documents: where the person is sent", () => {
  it("asks for documents, and carries the state back", () => {
    const url = new URL(make(() => json({})).dl.authorizeUrl("state-1"));
    expect(url.origin + url.pathname).toBe("https://dl.example/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({ client_id: "client-1", redirect_uri: "https://app.example/cb", state: "state-1", scope: "documents" });
  });
});

describe("DigiLocker documents: the list", () => {
  it("sends the code and gives back the documents of our four types, newest first, and no others", async () => {
    const { dl, calls } = make(listing([doc, { ...doc, ref: "r2", type: "driving_licence" }, { ...doc, ref: "r3", type: "class_10", holder: { name: "Meera Rao", dob: null } }]));
    await expect(dl.list("code-1")).resolves.toEqual({ access: "acc-1", documents: [doc, { ...doc, ref: "r3", type: "class_10", holder: { name: "Meera Rao", dob: null } }] });
    expect(calls.map((c) => [c.url, c.init.method, JSON.parse(c.init.body)])).toEqual([["https://dl.example/documents", "POST", { code: "code-1", redirect_uri: "https://app.example/cb" }]]);
    expect(calls[0]!.init.redirect).toBe("error");
  });

  it("never sends a code that is not one DigiLocker gives", async () => {
    const { dl, calls } = make(listing([doc]));
    for (const bad of ["", "a b", "x".repeat(513)]) await expect(dl.list(bad)).rejects.toEqual(code("declined"));
    expect(calls).toEqual([]);
  });

  it.each([
    ["no access", { documents: [doc] }],
    ["an empty access", { access: "", documents: [doc] }],
    ["no list", { access: "a" }],
    ["a list that is not one", { access: "a", documents: {} }],
    ["a document that is not an object", { access: "a", documents: ["r1"] }],
    ["no ref", { access: "a", documents: [{ ...doc, ref: "" }] }],
    ["a type that is not text", { access: "a", documents: [{ ...doc, type: 12 }] }],
    ["no issuer", { access: "a", documents: [{ ...doc, issuer: " " }] }],
    ["an issuer too long to keep", { access: "a", documents: [{ ...doc, issuer: "x".repeat(201) }] }],
    ["a ref too long to keep", { access: "a", documents: [{ ...doc, ref: "x".repeat(201) }] }],
    ["no holder", { access: "a", documents: [{ ...doc, holder: null }] }],
    ["no name", { access: "a", documents: [{ ...doc, holder: { dob: null } }] }],
    ["a date in another form", { access: "a", documents: [{ ...doc, holder: { name: "M", dob: "03-02-1985" } }] }],
    ["a date left out", { access: "a", documents: [{ ...doc, holder: { name: "M" } }] }],
    ["one bad document among good ones", { access: "a", documents: [doc, { ...doc, ref: 5 }] }],
    ["nothing at all", null],
  ])("is an error, never a pass, with %s", async (_why, body) => {
    await expect(make(() => json(body)).dl.list("c")).rejects.toEqual(code("bad_response"));
  });

  it("is an error when the answer is not JSON, or longer than any list", async () => {
    await expect(make(() => new Response("<html>")).dl.list("c")).rejects.toEqual(code("bad_response"));
    await expect(make(() => new Response(JSON.stringify({ access: "a", documents: [], pad: "x".repeat(70_000) }))).dl.list("c")).rejects.toEqual(code("bad_response"));
  });

  it.each([[400, "declined"], [401, "declined"], [403, "declined"], [404, "unavailable"], [429, "unavailable"], [500, "unavailable"]])("reads status %i as %s", async (status, want) => {
    await expect(make(() => json({ access: "a", documents: [] }, status)).dl.list("c")).rejects.toEqual(code(want));
    await expect(make(() => new Response("%PDF-", { status })).dl.fetch("a", "r")).rejects.toEqual(code(want));
  });

  it("gives up after its time limit, on both calls", async () => {
    expect(GATEWAY_TIMEOUT_MS).toBe(20_000);
    const hang = (_url: string, init: Init) => new Promise<Response>((_, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason)));
    await expect(make(hang, 10).dl.list("c")).rejects.toEqual(code("unavailable"));
    await expect(make(hang, 10).dl.fetch("a", "r")).rejects.toEqual(code("unavailable"));
  });

  it("says unreachable when the connection drops part way through the answer", async () => {
    const cut = () => new Response(new ReadableStream({ pull: (c) => c.error(new Error("reset")) }));
    await expect(make(cut).dl.list("c")).rejects.toEqual(code("unavailable"));
    await expect(make(cut).dl.fetch("a", "r")).rejects.toEqual(code("unavailable"));
  });
});

describe("DigiLocker documents: the file", () => {
  const pdf = new TextEncoder().encode("%PDF-1.7 body");
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1]);

  it("asks for one document and knows a PDF or a JPEG by its first bytes", async () => {
    const { dl, calls } = make(() => new Response(pdf, { headers: { "content-type": "text/html" } }));
    const file = await dl.fetch("acc-1", "r1");
    expect([file.contentType, Buffer.from(file.bytes).toString()]).toEqual(["application/pdf", "%PDF-1.7 body"]);
    expect(calls.map((c) => [c.url, JSON.parse(c.init.body)])).toEqual([["https://dl.example/document", { access: "acc-1", ref: "r1" }]]);
    expect((await make(() => new Response(jpeg)).dl.fetch("a", "r")).contentType).toBe("image/jpeg");
  });

  it("refuses anything else, and nothing at all", async () => {
    for (const bytes of ["<html>no</html>", ""]) await expect(make(() => new Response(bytes)).dl.fetch("a", "r")).rejects.toEqual(code("bad_response"));
  });

  it("takes a file of exactly the limit, and stops reading as soon as one is over it", async () => {
    const full = new Uint8Array(MAX_BYTES);
    full.set(pdf);
    expect((await make(() => new Response(full)).dl.fetch("a", "r")).bytes.length).toBe(MAX_BYTES);

    const MB = 1024 * 1024;
    let pulled = 0;
    let cancelled = false;
    // Sixteen megabytes and no length given: a reader with no limit would take them all.
    const endless = new ReadableStream<Uint8Array>(
      {
        pull(c) {
          pulled += MB;
          c.enqueue(new Uint8Array(MB).fill(37));
          if (pulled >= 16 * MB) c.close();
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    await expect(make(() => new Response(endless)).dl.fetch("a", "r")).rejects.toEqual(code("bad_response"));
    expect([pulled, cancelled]).toEqual([11 * MB, true]);
  });

  it("puts nothing it was given into its errors", async () => {
    const err = await make(() => json({}, 403)).dl.fetch("secret-access", "secret-ref").catch((e: unknown) => e as DigiLockerError);
    expect(JSON.stringify([(err as DigiLockerError).message, err])).not.toMatch(/secret/);
  });
});
