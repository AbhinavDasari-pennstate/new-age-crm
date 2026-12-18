// Target of the ALB health check. Answers without touching the database, so a database outage
// cannot make ECS cycle every web task.
export function GET() {
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store, private" } });
}
