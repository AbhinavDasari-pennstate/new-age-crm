import { DigiLockerError } from "../parent/digilocker";
import { fileKind } from "./check";
import { type ContentType, DIGILOCKER_TYPES, MAX_BYTES } from "./types";

// Documents from DigiLocker (blueprint 6.2), in the same small contract as the identity check in core/parent/digilocker.ts.
// NOT VERIFIED against the real DigiLocker API: no partner approval exists, so no real call has ever been made. A gateway for
// the real service maps its API onto this, and that mapping is the part that is not verified:
//   GET  {base}/authorize?client_id&redirect_uri&state&scope=documents   (the person's browser goes here)
//   POST {base}/documents {code, redirect_uri}  ->  {access, documents: [{ref, type, issuer, holder: {name, dob}}]}, newest first
//   POST {base}/document  {access, ref}         ->  the file's bytes
// Anything not exactly in this shape is an error, never a pass. `access`, the name and the date of birth are used once and are
// never logged, stored or put in an address. Server only.

export type DigiLockerType = (typeof DIGILOCKER_TYPES)[number];
export type DigiLockerListing = { ref: string; type: DigiLockerType; issuer: string; holder: { name: string; dob: string | null } };
export type DigiLockerFile = { bytes: Uint8Array; contentType: ContentType };

export const GATEWAY_TIMEOUT_MS = 20_000;
/** No honest list of documents is longer. */
const LIST_BYTES = 65_536;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const bad = () => new DigiLockerError("bad_response", "DigiLocker answered in a shape this code does not know");
const unreachable = () => new DigiLockerError("unavailable", "DigiLocker could not be reached");
const text = (v: unknown, max = 200): v is string => typeof v === "string" && v.trim() !== "" && v.length <= max;
const object = (v: unknown): Record<string, unknown> => {
  if (typeof v !== "object" || v === null) throw bad();
  return v as Record<string, unknown>;
};

export class HttpDigiLockerDocuments {
  constructor(private readonly cfg: { baseUrl: string; clientId: string; redirectUri: string; fetch?: typeof fetch; timeoutMs?: number }) {}

  private get base(): string {
    return this.cfg.baseUrl.replace(/\/$/, "");
  }

  authorizeUrl(state: string): string {
    const q = new URLSearchParams({ client_id: this.cfg.clientId, redirect_uri: this.cfg.redirectUri, state, scope: "documents" });
    return `${this.base}/authorize?${q.toString()}`;
  }

  /** The person's documents of the types we can take, and the pass that fetches one of them. */
  async list(code: string): Promise<{ access: string; documents: DigiLockerListing[] }> {
    if (!/^[A-Za-z0-9._~-]{1,512}$/.test(code)) throw new DigiLockerError("declined", "the code is not one DigiLocker gives");
    const raw = await this.post("documents", { code, redirect_uri: this.cfg.redirectUri }, LIST_BYTES);
    let answer: Record<string, unknown>;
    try {
      answer = object(JSON.parse(Buffer.from(raw).toString("utf8")));
    } catch {
      throw bad();
    }
    const { access, documents } = answer;
    if (!text(access, 4096) || !Array.isArray(documents)) throw bad();
    const read = documents.map((item) => {
      const d = object(item);
      const holder = object(d.holder);
      const dob = holder.dob;
      if (!text(d.ref) || !text(d.type) || !text(d.issuer) || !text(holder.name) || !(dob === null || (typeof dob === "string" && ISO.test(dob)))) throw bad();
      return { ref: d.ref, type: d.type, issuer: d.issuer, holder: { name: holder.name, dob } };
    });
    return { access, documents: read.filter((d): d is DigiLockerListing => (DIGILOCKER_TYPES as readonly string[]).includes(d.type)) };
  }

  /** One document's bytes: a PDF or a JPEG by its first bytes, and never read past the size limit. */
  async fetch(access: string, ref: string): Promise<DigiLockerFile> {
    const bytes = await this.post("document", { access, ref }, MAX_BYTES);
    const contentType = fileKind(Buffer.from(bytes));
    if (!contentType) throw bad();
    return { bytes, contentType };
  }

  private async post(path: string, body: unknown, max: number): Promise<Uint8Array> {
    try {
      const res = await (this.cfg.fetch ?? fetch)(`${this.base}/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? GATEWAY_TIMEOUT_MS),
      });
      if (res.status === 400 || res.status === 401 || res.status === 403) throw new DigiLockerError("declined", "DigiLocker did not confirm the person");
      if (!res.ok) throw new DigiLockerError("unavailable", `DigiLocker answered ${res.status}`);
      const reader = res.body?.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (let next = await reader?.read(); next && !next.done; next = await reader?.read()) {
        size += next.value.byteLength;
        if (size > max) {
          await reader?.cancel();
          throw bad();
        }
        chunks.push(next.value);
      }
      return Buffer.concat(chunks);
    } catch (e) {
      throw e instanceof DigiLockerError ? e : unreachable();
    }
  }
}
