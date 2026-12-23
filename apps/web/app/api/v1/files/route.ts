import { documentsRuntime } from "@newage/core/documents";
import { readCappedBody } from "../../../../lib/read-capped";

// The folder store's own links, in dev and test only; S3 answers its own in staging and production. No session: the signed
// link is the permission, it lives 60 seconds, and the store checks it before anything is read.
export const dynamic = "force-dynamic";

const HEADERS = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
const no = (status: number): Response => new Response(null, { status, headers: HEADERS });

export async function GET(req: Request): Promise<Response> {
  const runtime = documentsRuntime(process.env);
  if (!runtime) return no(404);
  const r = await runtime.store.serve(req.url);
  if (r.status !== 200) return no(r.status);
  return new Response(r.bytes as BodyInit, { headers: { ...HEADERS, "content-type": r.contentType, "content-disposition": "inline" } });
}

export async function PUT(req: Request): Promise<Response> {
  const runtime = documentsRuntime(process.env);
  if (!runtime) return no(404);
  // A connection lost half way is everyday on a phone: the part is not kept and the browser sends it again.
  return no((await runtime.store.receive(req.url, (max) => readCappedBody(req.body, max).catch(() => null))).status);
}
