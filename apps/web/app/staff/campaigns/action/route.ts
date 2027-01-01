import { ApiError } from "@newage/core/auth";
import { messagingOn } from "@newage/core/messaging";
import type { NextRequest, NextResponse } from "next/server";
import { keepCampaignForm } from "../../../../lib/campaign-form";
import { CAMPAIGNS } from "../../../../lib/campaigns";
import { fromInputValue } from "../../../../lib/dates";
import { raisedCode, staffPost, type StaffPost } from "../../../../lib/staff-route";

// The Campaigns pages: save a draft, send a test, send, stop. The fields are checked for shape here and again by the database,
// which also decides who may (the executive's send is refused there).
type Answer = { saved?: boolean; tested?: boolean; sent?: boolean; stopped?: boolean; id?: string; code?: string };

async function run(c: StaffPost, intent: string, id: string | null): Promise<{ ok: string; code?: string }> {
  // p_seen goes back exactly as api.campaign gave it.
  const seen = c.get("seen");
  if (intent === "save") {
    const r = await c.call<Answer>("save_campaign", {
      // No view chosen on an existing draft keeps the copy it has: null, never an empty string.
      p_id: id, p_seen: id ? seen : null, p_fields: { name: c.get("name"), view_id: c.get("view_id") || null, template_id: c.get("template_id") },
    });
    return r.saved && r.id ? { ok: r.id } : { ok: "", code: r.code ?? "failed" };
  }
  if (!id || (intent !== "stop" && !seen)) return { ok: "", code: "bad_input" };
  // Nothing goes out until a provider is configured: a message queued now would wait for ever, and a campaign is sent only once.
  if (intent !== "stop" && !messagingOn(process.env as Record<string, string | undefined>)) return { ok: "", code: "sending_off" };
  if (intent === "test") {
    const r = await c.call<Answer>("test_campaign", { p_id: id, p_seen: seen, p_enquiry_ref: c.get("ref") });
    return r.tested ? { ok: id } : { ok: "", code: r.code ?? "failed" };
  }
  if (intent === "send") {
    if (c.get("confirm") !== "1") return { ok: "", code: "confirm" };
    const typed = c.get("at");
    const at = typed ? fromInputValue(typed) : null;
    if (typed && !at) return { ok: "", code: "bad_time" };
    const r = await c.call<Answer>("send_campaign", { p_id: id, p_seen: seen, p_at: at });
    return r.sent ? { ok: id } : { ok: "", code: r.code ?? "failed" };
  }
  const r = await c.call<Answer>("stop_campaign", { p_id: id });
  return r.stopped ? { ok: id } : { ok: "", code: r.code ?? "failed" };
}

const DONE: Record<string, string> = { save: "saved", test: "test_queued", send: "sent", stop: "stopped" };

export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    const id = c.uuid("id");
    const intent = c.get("intent");
    const page = id ? `${CAMPAIGNS}/${id}` : intent === "save" ? `${CAMPAIGNS}/new` : CAMPAIGNS;
    const refused = (error: string): NextResponse =>
      keepCampaignForm(
        c.go(error === "not_found" ? CAMPAIGNS : page, { error }),
        c.cfg,
        // A test's reference comes back only when it names nobody: a real one is never put on the page.
        (k) => (k === "ref" && error !== "no_profile" ? "" : c.get(k)),
      );
    if (!Object.hasOwn(DONE, intent)) return refused("bad_input");
    try {
      const r = await run(c, intent, id);
      if (r.code) return refused(r.code);
      // A send with a start time typed was scheduled; one without is waiting to leave.
      return c.go(`${CAMPAIGNS}/${r.ok}`, { done: intent === "send" && c.get("at") ? "scheduled" : DONE[intent] });
    } catch (e) {
      if (e instanceof ApiError) return refused(raisedCode(e));
      throw e;
    }
  });
}
