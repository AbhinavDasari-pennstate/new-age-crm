import { stdoutSink, whereFrom } from "@newage/core/observability-node";
import { handleDrain, MAX_BODY_BYTES, refuseDrainCaller } from "@newage/core/supabase-drain";
import { readCappedBody } from "../../../../../lib/read-capped";

// The collector for the Supabase log drain (blueprint 1.1 Logs). Supabase sends batches of its auth, API and Postgres logs
// here; each event is cut down to ids and written to this service's stdout, which is the same CloudWatch log group as the
// app's own lines (365 days, archived to S3). Supabase calls it with a bearer token, so no cookie and no origin check.
// The token is LOG_DRAIN_TOKEN; with none set the route answers 503, it never accepts without one.
//
// The order matters: the token is checked first, before any of the body is read, and the body is then read with a running
// count and refused at MAX_BODY_BYTES. The declared content-length is only a claim, and a chunked upload has none.
export async function POST(req: Request): Promise<Response> {
  const token = process.env.LOG_DRAIN_TOKEN?.trim();
  const authorization = req.headers.get("authorization") ?? undefined;
  const refused = refuseDrainCaller(authorization, token);
  if (refused) return Response.json(refused.body, { status: refused.status });

  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return Response.json({ error: "body too large" }, { status: 413 });
  const body = await readCappedBody(req.body, MAX_BODY_BYTES);
  if (!body) return Response.json({ error: "body too large" }, { status: 413 });

  const result = handleDrain(
    { body, headers: { authorization, "content-encoding": req.headers.get("content-encoding") ?? undefined } },
    { token, sink: stdoutSink, ...whereFrom(process.env) },
  );
  return Response.json(result.body, { status: result.status });
}
