import { NextResponse } from "next/server";

export async function readCappedForm(req: Request, maxBytes = 256 * 1024): Promise<FormData | NextResponse> {
  const bytes = await readCappedBody(req.body, maxBytes);
  if (bytes === null) return new NextResponse(null, { status: 413 });
  try {
    return await new Response(bytes as BodyInit, { headers: { "content-type": req.headers.get("content-type") ?? "" } }).formData();
  } catch {
    return new NextResponse(null, { status: 400 });
  }
}

/**
 * Reads a request body with a running count of bytes and gives up at the first byte over `max`: it returns null and cancels
 * the stream, so the rest of the upload is never taken into memory. A declared content-length is only a claim (a chunked
 * upload has none), so a route that must not be fed gigabytes counts what actually arrives. No body is an empty body.
 */
export async function readCappedBody(body: ReadableStream<Uint8Array> | null, max: number): Promise<Uint8Array | null> {
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}
