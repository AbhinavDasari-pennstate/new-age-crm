import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gunzipSync } from "node:zlib";

// A stand-in for GlitchTip, which does not exist yet: it takes the Sentry envelope at /api/<project>/envelope/ and keeps it,
// so a test can read exactly what an SDK sent. It proves nothing about GlitchTip itself. It is used by the error tracking
// tests and by the end-to-end run (apps/web/e2e/support/fake-backend.ts).

export type StoredEnvelope = { path: string; raw: string; header: Record<string, unknown>; items: { type: string; payload: unknown }[] };

export function parseEnvelope(raw: string, path = ""): StoredEnvelope {
  const lines = raw.split("\n").filter((l) => l.length > 0);
  const header = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
  const items: StoredEnvelope["items"] = [];
  for (let i = 1; i + 1 < lines.length + 1; i += 2) {
    if (lines[i] === undefined) break;
    const itemHeader = JSON.parse(lines[i]!) as { type?: string };
    let payload: unknown = lines[i + 1];
    try {
      payload = JSON.parse(lines[i + 1] ?? "null");
    } catch {
      // a binary or text item: keep it as it came
    }
    items.push({ type: itemHeader.type ?? "unknown", payload });
  }
  return { path, raw, header, items };
}

export const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST, OPTIONS" } as const;

export async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = Buffer.concat(chunks);
  return (req.headers["content-encoding"] === "gzip" ? gunzipSync(body) : body).toString("utf8");
}

export type FakeGlitchtip = {
  dsn: string;
  port: number;
  envelopes(): StoredEnvelope[];
  /** The error events, one per envelope item of type event. */
  events(): Record<string, any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any
  clear(): void;
  stop(): Promise<void>;
};

export async function startFakeGlitchtip(port = 0): Promise<FakeGlitchtip> {
  const stored: StoredEnvelope[] = [];
  const server: Server = createServer(async (req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, CORS).end();
      return;
    }
    if (req.method === "POST" && /^\/api\/\d+\/envelope\/?$/.test((req.url ?? "").split("?")[0]!)) {
      stored.push(parseEnvelope(await readBody(req), req.url ?? ""));
      res.writeHead(200, { ...CORS, "content-type": "application/json" }).end('{"id":"fake"}');
      return;
    }
    res.writeHead(404, CORS).end();
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const actual = (server.address() as AddressInfo).port;
  return {
    dsn: `http://fakekey@127.0.0.1:${actual}/1`,
    port: actual,
    envelopes: () => [...stored],
    events: () => stored.flatMap((e) => e.items.filter((i) => i.type === "event").map((i) => i.payload as Record<string, unknown>)),
    clear: () => void (stored.length = 0),
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
