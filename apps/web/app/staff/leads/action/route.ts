import { ApiError } from "@newage/core/auth";
import { normaliseEmail, normalisePhone, protectContact } from "@newage/core/crypto";
import { createLeadArgs, filtersToQuery, isAdultOn, LEAD_SORTS, parseFilters, sealNote, toPgBytea, updateLeadContactArgs } from "@newage/core/leads";
import { containsAadhaar } from "@newage/core/aadhaar";
import { checkValues, fieldNames, messagingOn, RenderError } from "@newage/core/messaging";
import { randomUUID } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { ConfigError } from "../../../../lib/config";
import { keepDraft, type LeadDraft } from "../../../../lib/lead-draft";
import { keepSearch } from "../../../../lib/lead-search";
import { contactCrypto } from "../../../../lib/leads-crypto";
import { fromInputValue } from "../../../../lib/dates";
import { raisedCode, staffPost, type StaffPost } from "../../../../lib/staff-route";

// Every change on the Leads pages. The database decides whether the signed-in person may do it; this checks the shape of the
// form, turns contact data into ciphertext, a blind index and a mask (protectContact) and turns a refusal into a code.
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const KINDS = ["call", "whatsapp", "sms", "email", "visit", "note"];
const OUTCOMES = ["connected", "no_answer", "wrong_number", "call_back", "not_interested"];

type Reply = { ok?: string; code?: string };

async function protect(c: StaffPost, leadId: string, contact: { phone?: string | null; email?: string | null }) {
  try {
    const x = await contactCrypto();
    return await protectContact(x.env, x.bidx, leadId, contact);
  } catch (e) {
    if (e instanceof ConfigError) return null;
    throw e;
  }
}

// What the contact fields hold, read once: a phone in E.164 and an email in lower case, or the code to give back.
function contactFields(c: StaffPost): { phone: string | null; email: string | null } | { code: string } {
  const rawPhone = c.get("phone");
  const rawEmail = c.get("email");
  const phone = rawPhone ? normalisePhone(rawPhone) : null;
  const email = rawEmail ? normaliseEmail(rawEmail) : null;
  if (rawPhone && !phone) return { code: "bad_phone" };
  if (rawEmail && !email) return { code: "bad_email" };
  return { phone, email };
}

async function createLead(c: StaffPost): Promise<NextResponse> {
  const dob = c.get("dob");
  if (!DAY.test(dob)) return c.go("/staff/leads/new", { error: "dob_required" });
  const programme = c.uuid("programme");
  // Under 18: nothing is encrypted, sent or stored. The browser already gives the parent link to a minor (blueprint 7.0), so this is
  // a stale page or a forged form: nothing is kept, and the person is asked for the date again.
  const minor = () => c.go("/staff/leads/new", { error: "minor" });
  if (!isAdultOn(dob, new Date())) return minor();
  // Nothing typed is put in the address. An adult's draft comes back in a short sealed cookie, so the form opens at its second step again
  // with the date and every field still filled in, exactly as typed.
  const draft: LeadDraft = {
    dob, first_name: c.get("first_name"), last_name: c.get("last_name"), phone: c.get("phone"), email: c.get("email"), state: c.get("state"), city: c.get("city"),
    programme: programme ?? "", source: c.get("source"), assign: c.get("assign") === "1",
  };
  const fail = (code: string) => keepDraft(c.go("/staff/leads/new", { error: code }), c.cfg, draft);
  if (!c.get("first_name")) return fail("name_required");
  // An Aadhaar number is never kept, in any field (blueprint C-4).
  if ([draft.first_name, draft.last_name, draft.state, draft.city, draft.source].some(containsAadhaar)) return fail("has_aadhaar");
  const contact = contactFields(c);
  if ("code" in contact) return fail(contact.code);
  if (!contact.phone && !contact.email) return fail("contact_required");
  const id = randomUUID();
  const protectedContact = await protect(c, id, contact);
  if (!protectedContact) return fail("crypto");
  const r = await c.call<{ created: boolean; id?: string; code?: string }>(
    "create_lead",
    createLeadArgs({ id, firstName: c.get("first_name"), lastName: c.get("last_name") || null, dob, state: c.get("state") || null, city: c.get("city") || null, programmeIds: programme ? [programme] : [], source: c.get("source") || "walk-in", assignNow: c.get("assign") === "1" }, protectedContact),
  );
  if (r.created && r.id) return c.go(`/staff/leads/${r.id}`, { done: "created" });
  if (r.code === "minor") return minor();
  return fail(r.code ?? "failed");
}

async function logInteraction(c: StaffPost, lead: string): Promise<Reply> {
  const kind = c.get("kind");
  if (!KINDS.includes(kind)) return { code: "bad_input" };
  const outcome = c.get("outcome");
  const minutes = c.get("minutes") ? Number(c.get("minutes")) : null;
  if (outcome && !OUTCOMES.includes(outcome)) return { code: "bad_input" };
  if (minutes !== null && (!Number.isInteger(minutes) || minutes < 0 || minutes > 600)) return { code: "bad_input" };
  const note = c.get("note");
  if (containsAadhaar(note)) return { code: "has_aadhaar" };
  const body = note ? await sealWith(note, lead) : null;
  if (note && !body) return { code: "crypto" };
  const direction = c.get("direction");
  const r = await c.call<{ logged: boolean; code?: string }>("log_interaction", {
    p_lead_id: lead, p_kind: kind, p_direction: direction === "inbound" ? "inbound" : "outbound", p_outcome: outcome || null, p_duration_seconds: minutes === null ? null : minutes * 60, p_body_enc: body,
  });
  return r.logged ? { ok: "logged" } : { code: r.code };
}

async function sealWith(text: string, leadId: string): Promise<string | null> {
  try {
    return await sealNote((await contactCrypto()).env, leadId, text);
  } catch (e) {
    if (e instanceof ConfigError) return null;
    throw e;
  }
}

// Queue one templated message. The values are checked here as well as by the database and the sender, then encrypted with the lead's id
// bound in; nothing typed is kept in the address. Whether the person may be messaged at all (consent for this number, a minor's profile,
// a withdrawal) is the database's call, and it is made again by the job just before the message leaves.
async function sendMessage(c: StaffPost, lead: string): Promise<Reply> {
  // Nothing sends until a provider is configured; a message queued now would wait for ever and say it goes out in a minute.
  if (!messagingOn(process.env as Record<string, string | undefined>)) return { code: "sending_off" };
  const template = c.uuid("template");
  if (!template) return { code: "bad_input" };
  const found = (await c.call<{ id: string; variable_count: number }[]>("list_templates")).find((t) => t.id === template);
  if (!found) return { code: "template_unavailable" };
  const values = Array.from({ length: found.variable_count }, (_, i) => c.get(`v${i + 1}`));
  try {
    checkValues(found.variable_count, values);
  } catch (e) {
    return { code: e instanceof RenderError && e.code === "has_aadhaar" ? "has_aadhaar" : "bad_variables" };
  }
  let vars: string | null = null;
  if (found.variable_count > 0) {
    try {
      vars = toPgBytea(await (await contactCrypto()).env.encrypt(JSON.stringify(values), { field: fieldNames.vars, subjectId: lead }));
    } catch (e) {
      if (e instanceof ConfigError) return { code: "crypto" };
      throw e;
    }
  }
  const r = await c.call<{ queued: boolean; code?: string }>("queue_message", { p_lead_id: lead, p_template_id: template, p_vars_enc: vars, p_var_count: found.variable_count });
  return r.queued ? { ok: "queued" } : { code: r.code };
}

async function schedule(c: StaffPost, lead: string): Promise<Reply> {
  const due = fromInputValue(c.get("when"));
  if (!due) return { code: "bad_input" };
  const note = c.get("note");
  if (containsAadhaar(note)) return { code: "has_aadhaar" };
  const body = note ? await sealWith(note, lead) : null;
  if (note && !body) return { code: "crypto" };
  const r = await c.call<{ scheduled: boolean; code?: string }>("schedule_follow_up", { p_lead_id: lead, p_due_at: due, p_note_enc: body, p_assignee_id: c.uuid("assignee") });
  return r.scheduled ? { ok: "scheduled" } : { code: r.code };
}

async function changeStage(c: StaffPost, ids: string[]): Promise<Reply> {
  if (ids.length === 0 || !c.get("stage")) return { code: "bad_input" };
  const r = await c.call<{ changed: number; code?: string }>("change_stage", { p_lead_ids: ids, p_stage: c.get("stage"), p_sub_reason: c.get("sub_reason") || null });
  return r.changed > 0 ? { ok: "stage" } : { code: r.code };
}

async function assign(c: StaffPost, ids: string[]): Promise<Reply> {
  const owner = c.uuid("owner");
  if (ids.length === 0 || !owner) return { code: "bad_input" };
  const r = await c.call<{ assigned: number; code?: string }>("assign_leads", { p_lead_ids: ids, p_owner_id: owner });
  return r.assigned > 0 ? { ok: "assigned" } : { code: r.code };
}

async function details(c: StaffPost, lead: string): Promise<Reply> {
  const fields: Record<string, unknown> = { first_name: c.get("first_name"), last_name: c.get("last_name"), state: c.get("state"), city: c.get("city"), source: c.get("source") };
  if (!c.get("first_name")) return { code: "name_required" };
  // An Aadhaar number is never kept, in any field (blueprint C-4), here as in a new lead.
  if (["first_name", "last_name", "state", "city", "source"].some((k) => containsAadhaar(c.get(k)))) return { code: "has_aadhaar" };
  // The programmes ticked replace the list, so they are sent only when the person changed them: a form that was opened with
  // two programmes on it and saved without a touch must not turn them into one.
  const ticked = c.uuids("programme");
  const had = new Set(c.uuids("had"));
  if (ticked.length !== had.size || ticked.some((p) => !had.has(p))) fields.programme_ids = [...new Set(ticked)];
  const r = await c.call<{ updated: boolean; code?: string }>("update_lead", { p_id: lead, p_fields: fields });
  return r.updated ? { ok: "details" } : { code: r.code };
}

async function contact(c: StaffPost, lead: string): Promise<Reply> {
  const fields = contactFields(c);
  if ("code" in fields) return { code: fields.code };
  if (!fields.phone && !fields.email) return { code: "bad_input" };
  const p = await protect(c, lead, fields);
  if (!p) return { code: "crypto" };
  const r = await c.call<{ updated: boolean; code?: string }>("update_lead_contact", updateLeadContactArgs(lead, p));
  return r.updated ? { ok: "contact" } : { code: r.code };
}

// A search from the Leads page (with its other filters) or the box in the staff shell. The text goes into a short sealed cookie and the
// other filters into the address, so the list can be paged and filtered without the name or number ever being written there.
function search(c: StaffPost): NextResponse {
  const filters = parseFilters((k) => c.get(k));
  const sort = LEAD_SORTS.find((s) => s === c.get("sort"));
  const query = filtersToQuery(filters, { sort: sort === "recent" ? undefined : sort, searched: filters.q ? "1" : undefined });
  return keepSearch(c.go(`/staff/leads${query}`), c.cfg, c.session.sub, filters.q);
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    const intent = c.get("intent");
    const lead = c.uuid("lead");
    const record = lead ? `/staff/leads/${lead}` : "/staff/leads";
    try {
      if (intent === "create") return await createLead(c);
      if (intent === "search") return search(c);
      if (intent === "save_view") {
        const name = c.get("name");
        if (!name) return c.back("/staff/leads", { error: "bad_input" });
        const r = await c.call<{ saved: boolean; code?: string }>("save_view", { p_name: name, p_filters: parseFilters((k) => c.get(k)), p_share: c.get("share") === "1" });
        return c.back("/staff/leads", r.saved ? { done: "view_saved" } : { error: r.code ?? "failed" });
      }
      if (intent === "delete_view") {
        const id = c.uuid("view");
        if (!id) return c.back("/staff/leads", { error: "bad_input" });
        await c.call("delete_saved_view", { p_id: id });
        return c.back("/staff/leads", { done: "view_deleted" });
      }
      const ids = lead ? [lead] : c.uuids("ids");
      let r: Reply;
      switch (intent) {
        case "log": r = lead ? await logInteraction(c, lead) : { code: "bad_input" }; break;
        case "schedule": r = lead ? await schedule(c, lead) : { code: "bad_input" }; break;
        case "send": r = lead ? await sendMessage(c, lead) : { code: "bad_input" }; break;
        case "stage": r = await changeStage(c, ids); break;
        case "assign": r = await assign(c, ids); break;
        case "details": r = lead ? await details(c, lead) : { code: "bad_input" }; break;
        case "contact": r = lead ? await contact(c, lead) : { code: "bad_input" }; break;
        default: r = { code: "bad_input" };
      }
      return c.back(record, r.ok ? { done: r.ok } : { error: r.code ?? "failed" });
    } catch (e) {
      if (e instanceof ApiError || e instanceof ConfigError) return c.back(record, { error: e instanceof ConfigError ? "crypto" : raisedCode(e) });
      throw e;
    }
  });
}

