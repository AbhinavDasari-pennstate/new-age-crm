import { stdoutSink, whereFrom } from "@newage/core/observability-node";
import { handleDrain, MAX_BODY_BYTES } from "@newage/core/supabase-drain";

// The collector for the Supabase log drain (blueprint 1.1 Logs). Supabase sends batches of its auth, API and Postgres logs
// here; each event is cut down to ids and written to this service's stdout, which is the same CloudWatch log group as the
// app's own lines (365 days, archived to S3). Supabase calls it with a bearer token, so no cookie and no origin check.
// The token is LOG_DRAIN_TOKEN; with none set the route answers 503, it never accepts without one.
export async function POST(req: Request): Promise<Response> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return Response.json({ error: "body too large" }, { status: 413 });
  const body = new Uint8Array(await req.arrayBuffer());
  const result = handleDrain(
    { body, headers: { authorization: req.headers.get("authorization") ?? undefined, "content-encoding": req.headers.get("content-encoding") ?? undefined } },
    { token: process.env.LOG_DRAIN_TOKEN?.trim(), sink: stdoutSink, ...whereFrom(process.env) },
  );
  return Response.json(result.body, { status: result.status });
}
