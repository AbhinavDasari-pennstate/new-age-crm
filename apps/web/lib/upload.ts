import { PART_BYTES } from "@newage/core/documents-client";

// The upload, as plain functions: the plan of parts, when to try again, how small a photo is made, and the order of the calls.
// Nothing here touches the page or the network itself, so every rule has a unit test.

const partCount = (size: number): number => Math.ceil(size / PART_BYTES);
export const partRange = (size: number, part: number): [number, number] => [(part - 1) * PART_BYTES, Math.min(part * PART_BYTES, size)];
export const missingParts = (size: number, have: readonly number[]): number[] => Array.from({ length: partCount(size) }, (_, i) => i + 1).filter((p) => !have.includes(p));

/** After a failed try: wait 1, 2, 4, 8 seconds, then every 8, and stop once that would pass 2 minutes. */
export function retryDelay(failures: number): number | null {
  const step = (i: number): number => Math.min(1000 * 2 ** i, 8000);
  let total = 0;
  for (let i = 0; i <= failures; i += 1) total += step(i);
  return total <= 120_000 ? step(failures) : null;
}

export const PHOTO_SIDE = 2000;
export function fitWithin(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, PHOTO_SIDE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** The photo at the best quality that comes to about 1 MB or less. */
export async function encodeWithin(encode: (quality: number) => Promise<Blob>): Promise<Blob> {
  let blob = await encode(0.85);
  for (const quality of [0.75, 0.65, 0.55, 0.45]) {
    if (blob.size <= 1_000_000) break;
    blob = await encode(quality);
  }
  return blob;
}

/** By the first bytes, as the server reads it: a file's name and declared type say nothing. */
export const isPdf = (head: Uint8Array): boolean => !(head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) && new TextDecoder("latin1").decode(head).includes("%PDF-");

export type Progress = { state: "sending" | "paused" | "retrying"; percent: number };
export type Outcome = "done" | "signed_out" | "closed" | "consent_needed" | "verified" | "too_many" | "denied" | "off" | "failed";
export type Answer = { status: number; data: { status?: string; document_id?: string; have?: number[]; url?: string } };

export type SendDeps = {
  /** One JSON call to a documents route; rejects when the network fails. */
  post: (path: "start" | "part" | "parts" | "finish", body: Record<string, unknown>) => Promise<Answer>;
  /** PUT one part and answer the HTTP status; rejects when the network fails. */
  put: (url: string, part: Blob, loaded: (bytes: number) => void) => Promise<number>;
  wait: (ms: number) => Promise<void>;
  online: () => boolean;
  backOnline: () => Promise<void>;
  /** Refresh an access token that ran out while the person was still signed in. */
  renew: () => Promise<void>;
};

export type Sending = { applicationId: string; docType: string; blob: Blob; sha256: string; contentType: string };

const FINAL = ["closed", "consent_needed", "verified", "too_many", "denied", "off"] as const;
class Stop extends Error {
  constructor(readonly outcome: Outcome) {
    super(outcome);
  }
}

export async function sendDocument(deps: SendDeps, file: Sending, onProgress: (p: Progress) => void): Promise<Outcome> {
  const size = file.blob.size;
  const put = new Set<number>();
  let documentId: string | null = null;
  let failures = 0;
  let percent = 0;

  const show = (have: readonly number[], loaded: number): void => {
    const done = have.reduce((n, p) => n + partRange(size, p)[1] - partRange(size, p)[0], 0);
    percent = Math.min(99, Math.floor(((done + loaded) * 100) / size));
    onProgress({ state: "sending", percent });
  };

  async function call(path: Parameters<SendDeps["post"]>[0], body: Record<string, unknown>): Promise<Answer["data"]> {
    let a = await deps.post(path, body);
    if (a.status === 401) {
      await deps.renew();
      a = await deps.post(path, body);
    }
    if (a.status === 401) throw new Stop("signed_out");
    if (a.status >= 500 || a.status === 429) throw new Error("try again");
    const final = FINAL.find((s) => s === a.data.status);
    if (final) throw new Stop(final);
    if (a.status !== 200 && a.data.status !== "gone") throw new Stop("failed");
    return a.data;
  }

  for (;;) {
    try {
      // After any interruption the server says which parts it has; the browser's own count is never trusted.
      let have: number[] = [];
      if (documentId) {
        const r = await call("parts", { document_id: documentId });
        if (r.status === "finished") return "done";
        if (r.status === "ok") have = r.have ?? [];
        else documentId = null;
      }
      if (!documentId) {
        const r = await call("start", { application_id: file.applicationId, doc_type: file.docType, size, sha256: file.sha256, content_type: file.contentType });
        if (r.status === "finished") return "done";
        if (r.status !== "started" || !r.document_id) return "failed";
        documentId = r.document_id;
        have = r.have ?? [];
      }
      for (const part of missingParts(size, have)) {
        show(have, 0);
        const r = await call("part", { document_id: documentId, part });
        if (r.status === "finished") return "done";
        if (r.status !== "ok" || !r.url) {
          documentId = null;
          throw new Error("start again");
        }
        const [from, to] = partRange(size, part);
        const sofar = have;
        if ((await deps.put(r.url, file.blob.slice(from, to), (n) => show(sofar, n))) !== 200) throw new Error("part refused");
        have = [...have, part];
        // Only a part that never arrived before counts as progress, so a server that keeps losing one is given up on.
        if (!put.has(part)) failures = 0;
        put.add(part);
      }
      const f = await call("finish", { document_id: documentId });
      if (f.status === "finished") return "done";
      if (f.status === "gone") documentId = null;
      throw new Error("not finished");
    } catch (e) {
      if (e instanceof Stop) return e.outcome;
      if (!deps.online()) {
        onProgress({ state: "paused", percent });
        await deps.backOnline();
        failures = 0;
        continue;
      }
      const delay = retryDelay(failures);
      if (delay === null) return "failed";
      failures += 1;
      onProgress({ state: "retrying", percent });
      await deps.wait(delay);
    }
  }
}
