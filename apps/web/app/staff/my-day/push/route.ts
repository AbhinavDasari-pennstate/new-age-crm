import { ApiError } from "@newage/core/auth";
import { parseSubscription } from "@newage/core/push";
import { NextResponse, type NextRequest } from "next/server";
import { staffPost } from "../../../../lib/staff-route";

// A device turns reminders on or off, or asks whose its subscription is. The browser sends the subscription it made; it is stored against the signed-in person only.
// The answer is JSON for the page's own script, not a redirect.
export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    try {
      if (c.get("intent") === "delete") {
        const r = await c.call<{ deleted: boolean }>("delete_push_subscription", { p_endpoint: c.get("endpoint") });
        return NextResponse.json({ deleted: r.deleted });
      }
      if (c.get("intent") === "check") return NextResponse.json(await c.call<{ mine: boolean | null }>("check_push_subscription", { p_endpoint: c.get("endpoint") }));
      const sub = parseSubscription({ endpoint: c.get("endpoint"), keys: { p256dh: c.get("p256dh"), auth: c.get("auth") } });
      if (!sub) return NextResponse.json({ saved: false, code: "invalid" }, { status: 400 });
      const r = await c.call<{ saved: boolean; code?: string }>("save_push_subscription", { p_endpoint: sub.endpoint, p_p256dh: sub.p256dh, p_auth: sub.auth, p_lang: c.lang });
      return NextResponse.json(r, { status: r.saved ? 200 : 400 });
    } catch (e) {
      if (e instanceof ApiError) return NextResponse.json({ saved: false, code: "failed" }, { status: 400 });
      throw e;
    }
  });
}
