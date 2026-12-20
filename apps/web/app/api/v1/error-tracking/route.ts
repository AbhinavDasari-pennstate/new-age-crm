import { browserConfigFor } from "@newage/core/observability-browser-config";

// The college's public error tracking address, for the browser (packages/core/src/observability/browser-loader.ts). The page
// asks for it once, after its first error. It is not written into the pages: reading the server's environment in the root
// layout made every route render per request and cost the public pages their prerendered HTML. The address is public by
// design (it holds a public key); the answer carries no person and no session, so it needs no cookie and no origin check.
export const dynamic = "force-dynamic";

export function GET(): Response {
  const config = browserConfigFor(process.env);
  if (!config) return new Response(null, { status: 404, headers: { "cache-control": "no-store, private" } });
  return Response.json(config, { headers: { "cache-control": "no-store, private" } });
}
