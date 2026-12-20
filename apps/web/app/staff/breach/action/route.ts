import { ApiError } from "@newage/core/auth";
import { containsAadhaar } from "@newage/core/aadhaar";
import { checkNoticeItems, noticeLanguage, noticeVars, NOTICE_KEYS, type NoticeItems, type NoticeSet } from "@newage/core/breach";
import { toPgBytea } from "@newage/core/leads";
import { fieldNames } from "@newage/core/messaging";
import type { NextRequest, NextResponse } from "next/server";
import { ConfigError } from "../../../../lib/config";
import { DATA_CLASSES } from "../../../../lib/compliance-copy";
import { fromInputValue } from "../../../../lib/dates";
import { contactCrypto } from "../../../../lib/leads-crypto";
import { raisedCode, staffPost, type StaffPost } from "../../../../lib/staff-route";

// Every form on the Breach Register (R1-M13). One route, one intent a form. The database decides who may (the DPO, with a second factor); this checks the shape of
// the form, refuses an Aadhaar number in anything typed before the database is asked (blueprint C-4), encrypts the five items for each person for the bulk notice
// (the database never sees them), and turns a result into a code on the way back.
const LIST = "/staff/breach";
const REFERENCE = /^[A-Za-z0-9-]{1,40}$/;
const BATCHES = 20;
const BATCH_SIZE = 500;

type Reply = { code?: string } & Record<string, unknown>;
const int = (v: string): number | null => (/^\d{1,7}$/.test(v) ? Number(v) : null);

async function send(c: StaffPost, id: string): Promise<NextResponse> {
  const page = `${LIST}/${id}`;
  const got = await c.call<{ granted: boolean; code?: string; breach?: { notice_items: NoticeSet | null } }>("get_breach", { p_id: id });
  if (!got.granted || !got.breach) return c.go(page, { error: got.code ?? "not_found" });
  const set = got.breach.notice_items;
  if (!set?.en) return c.go(page, { error: "no_notice" });
  let env;
  try {
    env = (await contactCrypto()).env;
  } catch (e) {
    if (e instanceof ConfigError) return c.go(page, { error: "crypto" });
    throw e;
  }
  const total = { told: 0, email: 0, sms: 0, portal: 0, wait: 0, skipped: 0 };
  // A batch at a time, until nobody is left to tell. A batch that tells nobody ends it, so a profile that cannot be told never loops.
  for (let n = 0; n < BATCHES; n += 1) {
    const rec = await c.call<{ granted: boolean; code?: string; recipients?: { lead_id: string; language: string }[] }>("breach_recipients", { p_id: id, p_limit: BATCH_SIZE });
    if (!rec.granted) return c.go(page, { error: rec.code ?? "failed" });
    const people = rec.recipients ?? [];
    if (people.length === 0) break;
    const items = [];
    for (const p of people) {
      const language = noticeLanguage(set, p.language);
      const values = noticeVars((set[language] ?? set.en) as NoticeItems);
      const enc = await env.encrypt(JSON.stringify(values), { field: fieldNames.vars, subjectId: p.lead_id });
      items.push({ lead_id: p.lead_id, language, vars_enc: toPgBytea(enc) });
    }
    const q = await c.call<Reply & { queued?: boolean; told?: number; email?: number; sms?: number; portal_only?: number; no_template?: number; unavailable?: number; not_listed?: number }>("queue_breach_notices", { p_id: id, p_items: items });
    if (!q.queued) return c.go(page, { error: q.code ?? "failed" });
    total.told += q.told ?? 0;
    total.email += q.email ?? 0;
    total.sms += q.sms ?? 0;
    total.portal += q.portal_only ?? 0;
    // A text that waits for its registration is not a person who could not be told: they are on their banner. Skipped is the people the database could not tell at all.
    total.wait += q.no_template ?? 0;
    total.skipped += (q.unavailable ?? 0) + (q.not_listed ?? 0);
    if ((q.told ?? 0) === 0) break;
  }
  return c.go(page, { done: "sent", keep: Object.fromEntries(Object.entries(total).map(([k, v]) => [k, String(v)])) });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    const intent = c.get("intent");
    const fail = (path: string, code: string) => c.go(path, { error: code });
    try {
      // ---- opening an incident ----------------------------------------------------------------------------------------------
      if (intent === "open") {
        const noticed = fromInputValue(c.get("noticed"));
        if (!noticed) return fail(LIST, "bad_time");
        const affected = int(c.get("affected"));
        const minors = int(c.get("minors") || "0");
        if (affected === null || minors === null) return fail(LIST, "bad_counts");
        const classes = c.form.getAll("class").filter((v): v is string => typeof v === "string" && (DATA_CLASSES as readonly string[]).includes(v));
        const nature = c.get("nature");
        const containment = c.get("containment");
        if (containsAadhaar(nature) || containsAadhaar(containment)) return fail(LIST, "has_aadhaar");
        const r = await c.call<Reply & { opened?: boolean; id?: string }>("open_breach", {
          p_noticed_at: noticed, p_nature: nature, p_data_classes: classes, p_affected: affected, p_minors: minors, p_containment: containment || null, p_drill: c.get("drill") === "1",
        });
        return r.opened && r.id ? c.go(`${LIST}/${r.id}`, { done: "opened" }) : fail(LIST, r.code ?? "failed");
      }

      // ---- one incident --------------------------------------------------------------------------------------------------------
      const id = c.uuid("breach");
      if (!id || !["update", "notice", "record", "add", "send"].includes(intent)) return fail(LIST, "bad_input");
      const page = `${LIST}/${id}`;
      const refused = (r: Reply) => fail(page, typeof r.code === "string" ? r.code : "failed");
      if (intent === "send") return await send(c, id);

      if (intent === "update") {
        const fields: Record<string, unknown> = {};
        const status = c.get("status");
        if (status) fields.status = status;
        for (const [form, key] of [["affected", "affected_count"], ["minors", "minors_affected"]] as const) {
          if (c.get(form) === "") continue;
          const n = int(c.get(form));
          if (n === null) return fail(page, "bad_counts");
          fields[key] = n;
        }
        if (c.get("containment")) {
          if (containsAadhaar(c.get("containment"))) return fail(page, "has_aadhaar");
          fields.containment = c.get("containment");
        }
        const r = await c.call<Reply & { updated?: boolean }>("update_breach", { p_id: id, p_fields: fields });
        return r.updated ? c.go(page, { done: "updated" }) : refused(r);
      }

      if (intent === "notice") {
        const read = (lang: "en" | "hi") => Object.fromEntries(NOTICE_KEYS.map((k) => [k, c.get(`${lang}_${k}`)]));
        const en = checkNoticeItems(read("en"));
        if (!en.ok) return fail(page, en.code);
        const items: Record<string, NoticeItems> = { en: en.items };
        // Hindi is optional, but a half-filled Hindi notice is not: it is all five or none.
        if (NOTICE_KEYS.some((k) => c.get(`hi_${k}`) !== "")) {
          const hi = checkNoticeItems(read("hi"));
          if (!hi.ok) return fail(page, hi.code);
          items.hi = hi.items;
        }
        const r = await c.call<Reply & { saved?: boolean }>("set_breach_notice", { p_id: id, p_items: items });
        return r.saved ? c.go(page, { done: "notice" }) : refused(r);
      }

      if (intent === "record") {
        const given = c.get("when");
        const at = given === "" ? new Date().toISOString() : fromInputValue(given);
        if (!at) return fail(page, "bad_time");
        const note = c.get("note");
        if (containsAadhaar(note)) return fail(page, "has_aadhaar");
        const r = await c.call<Reply & { recorded?: boolean }>("record_breach_notification", { p_id: id, p_recipient: c.get("recipient"), p_sent_at: at, p_via: c.get("via"), p_note: note || null });
        return r.recorded ? c.go(page, { done: "recorded" }) : refused(r);
      }

      // add: references as typed, or every live profile
      const refs = c.get("refs").split(/[\s,;]+/).filter(Boolean);
      if (refs.some((x) => !REFERENCE.test(x))) return fail(page, "bad_input");
      const r = await c.call<Reply & { added?: boolean }>("add_breach_affected", { p_id: id, p_refs: refs, p_all: c.get("all") === "1" });
      return r.added ? c.go(page, { done: "added" }) : refused(r);
    } catch (e) {
      if (e instanceof ApiError) return fail(LIST, raisedCode(e));
      throw e;
    }
  });
}
