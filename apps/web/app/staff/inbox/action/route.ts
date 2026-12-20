import { ApiError } from "@newage/core/auth";
import { sealNote, toPgBytea } from "@newage/core/leads";
import { containsAadhaar } from "@newage/core/aadhaar";
import { checkValues, fieldNames, messagingOn, RenderError } from "@newage/core/messaging";
import type { NextRequest, NextResponse } from "next/server";
import { ConfigError } from "../../../../lib/config";
import { fromInputValue } from "../../../../lib/dates";
import type { InboxThread } from "../../../../lib/inbox-api";
import { contactCrypto } from "../../../../lib/leads-crypto";
import { raisedCode, staffPost, type StaffPost } from "../../../../lib/staff-route";

// Every change on the Inbox pages: pick the profile a thread is about, assign it, reply, send a template, schedule a follow-up. The database
// decides whether the signed-in person may (scope, second factor, the 24 hour window); this checks the shape of the form, turns what is typed
// into ciphertext bound to the conversation, and turns a refusal into a code the page has a sentence for.
type Reply = { ok?: string; code?: string };
const MAX_TEXT = 1000;

async function seal(field: string, text: string, subject: string): Promise<string | null> {
  try {
    return toPgBytea(await (await contactCrypto()).env.encrypt(text, { field, subjectId: subject })) as string;
  } catch (e) {
    if (e instanceof ConfigError) return null;
    throw e;
  }
}

async function pick(c: StaffPost, conversation: string): Promise<Reply> {
  const lead = c.uuid("lead");
  if (!lead) return { code: "bad_input" };
  const moveEarlier = c.get("move") === "1";
  const r = await c.call<{ picked: boolean; code?: string }>("pick_conversation_profile", { p_conversation_id: conversation, p_lead_id: lead, p_move_earlier: moveEarlier });
  return r.picked ? { ok: moveEarlier ? "picked_all" : "picked" } : { code: r.code };
}

async function assign(c: StaffPost, conversation: string): Promise<Reply> {
  const staff = c.get("staff");
  const target = staff === "" ? null : c.uuid("staff");
  if (staff !== "" && !target) return { code: "bad_input" };
  const r = await c.call<{ assigned: boolean; code?: string }>("assign_conversation", { p_conversation_id: conversation, p_staff_id: target });
  return r.assigned ? { ok: target ? "assigned" : "unassigned" } : { code: r.code };
}

async function reply(c: StaffPost, conversation: string): Promise<Reply> {
  // Nothing sends until a provider is configured; a reply queued now would wait for ever and say it goes out in a minute.
  if (!messagingOn(process.env as Record<string, string | undefined>)) return { code: "sending_off" };
  const text = c.get("text");
  if (text === "") return { code: "empty" };
  if (text.length > MAX_TEXT) return { code: "bad_input" };
  if (containsAadhaar(text)) return { code: "has_aadhaar" };
  const sealed = await seal(fieldNames.text, text, conversation);
  if (!sealed) return { code: "crypto" };
  const r = await c.call<{ queued: boolean; code?: string }>("queue_reply", { p_conversation_id: conversation, p_text_enc: sealed });
  return r.queued ? { ok: "reply" } : { code: r.code };
}

async function template(c: StaffPost, conversation: string): Promise<Reply> {
  if (!messagingOn(process.env as Record<string, string | undefined>)) return { code: "sending_off" };
  const id = c.uuid("template");
  if (!id) return { code: "bad_input" };
  const found = (await c.call<{ id: string; variable_count: number }[]>("list_templates")).find((t) => t.id === id);
  if (!found) return { code: "template_unavailable" };
  const values = Array.from({ length: found.variable_count }, (_, i) => c.get(`v${i + 1}`));
  try {
    checkValues(found.variable_count, values);
  } catch (e) {
    return { code: e instanceof RenderError && e.code === "has_aadhaar" ? "has_aadhaar" : "bad_variables" };
  }
  let vars: string | null = null;
  if (found.variable_count > 0) {
    vars = await seal(fieldNames.vars, JSON.stringify(values), conversation);
    if (!vars) return { code: "crypto" };
  }
  const r = await c.call<{ queued: boolean; code?: string }>("queue_reply_template", { p_conversation_id: conversation, p_template_id: id, p_vars_enc: vars, p_var_count: found.variable_count });
  return r.queued ? { ok: "template" } : { code: r.code };
}

// A follow-up belongs to one profile: the one the thread is about, as the database says it is, never one the form names.
async function follow(c: StaffPost, conversation: string): Promise<Reply> {
  const due = fromInputValue(c.get("when"));
  if (!due) return { code: "bad_input" };
  const thread = await c.call<InboxThread | null>("conversation_thread", { p_conversation_id: conversation });
  if (!thread) return { code: "no_access" };
  const lead = thread.conversation.effective_lead_id;
  if (!lead) return { code: "pick_profile" };
  const note = c.get("note");
  if (containsAadhaar(note)) return { code: "has_aadhaar" };
  let body: string | null = null;
  if (note) {
    try {
      body = await sealNote((await contactCrypto()).env, lead, note);
    } catch (e) {
      if (e instanceof ConfigError) return { code: "crypto" };
      throw e;
    }
  }
  const r = await c.call<{ scheduled: boolean; code?: string }>("schedule_follow_up", { p_lead_id: lead, p_due_at: due, p_note_enc: body, p_assignee_id: null });
  return r.scheduled ? { ok: "follow" } : { code: r.code };
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    const conversation = c.uuid("conversation");
    if (!conversation) return c.go("/staff/inbox", { error: "bad_input" });
    const here = `/staff/inbox/${conversation}`;
    try {
      let r: Reply;
      switch (c.get("intent")) {
        case "pick": r = await pick(c, conversation); break;
        case "assign": r = await assign(c, conversation); break;
        case "reply": r = await reply(c, conversation); break;
        case "template": r = await template(c, conversation); break;
        case "follow": r = await follow(c, conversation); break;
        default: r = { code: "bad_input" };
      }
      return c.back(here, r.ok ? { done: r.ok } : { error: r.code ?? "failed" });
    } catch (e) {
      if (e instanceof ApiError) return c.back(here, { error: raisedCode(e) });
      throw e;
    }
  });
}
