import { defaultNotices } from "@newage/core/enquiry";
import { SAMPLE_FORM } from "@newage/core/forms-sample";
import { LocalProvider, runMessagingCycle, type ClaimedSend } from "@newage/core/messaging";
import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { enquire, onCycleError, rpc, runKeys, serviceApi, settleFixture, tokens } from "./messaging-support";

// R2-M3 acceptance: a draft left alone gets one counsellor task and one service reminder at 48 hours and nothing more, ever. The person
// enquires the way the web does, gives the application consent and starts an application with their own token; the job is then called
// through PostgREST with a fake clock, and one messaging cycle sends the reminder with a provider that records it.
type Send = { id: string; status: string; cancel_code: string | null; template_id: string; scheduled_at: string };
type FollowUp = { due_at: string; status: string };
const HOUR = 3_600_000;

async function ask<T>(token: string, fn: string, body: unknown): Promise<T> {
  const r = await rpc<T>(token, fn, body);
  expect(r.status, `${fn}: ${JSON.stringify(r.json)}`).toBe(200);
  return r.json;
}
const run = (at: number) => ask<{ abandoned: number; tasks: number; reminders: number }>(tokens.service, "svc_abandonment_run", { p_now: new Date(at).toISOString(), p_limit: 500 });

/** The first 12:00 IST at or after a time: never inside quiet hours, so the reminder is due the moment the job runs. */
const noonIst = (after: number): number => {
  const d = new Date(after);
  d.setUTCHours(6, 30, 0, 0);
  return d.getTime() < after ? d.getTime() + 24 * HOUR : d.getTime();
};

let keys: Awaited<ReturnType<typeof runKeys>>;
let person: Awaited<ReturnType<typeof enquire>>;
let applicationId: string;
let startedAfter: number;
let templateId: string;

beforeAll(async () => {
  keys = await runKeys();
  const notices = defaultNotices({ en: "Int College", hi: "इंट कॉलेज" });
  const published = await ask<{ en: string }>(tokens.service, "svc_publish_consent_notice", { p_en: notices.en, p_hi: notices.hi });

  const tag = randomBytes(4).toString("hex");
  const programmeId = await ask<string>(tokens.admin, "save_programme", {
    p: { name: `Drafts ${tag}`, name_hi: "मसौदा", slug: `drafts-${tag}`, level: "UG", summary: { en: "s", hi: "सा" }, listed: true },
  });
  const intakeId = await ask<string>(tokens.admin, "save_intake", { p: { academic_year: "2027-28", opens_on: "2020-01-01" } });
  const saved = await ask<{ code: string; revision: number }>(tokens.admin, "save_application_form", { p_programme_id: programmeId, p_definition: SAMPLE_FORM, p_revision: 0 });
  expect((await ask<{ code: string }>(tokens.admin, "publish_application_form", { p_programme_id: programmeId, p_revision: saved.revision })).code).toBe("ok");

  // The college's reminder text: an approved WhatsApp template, entered by the administrator unless an earlier run left one.
  const have = await ask<{ id: string; system_use: string | null; active: boolean; channel: string; language: string }[]>(tokens.admin, "list_templates", {});
  const found = have.find((t) => t.system_use === "draft_reminder" && t.active && t.channel === "whatsapp" && t.language === "en");
  if (found) templateId = found.id;
  else {
    const r = await ask<{ saved: boolean; id: string }>(tokens.admin, "save_template", {
      p_id: null,
      p_fields: {
        code: `draft_int_${tag}`, name: "Int draft reminder", channel: "whatsapp", language: "en", category: "utility", body: "Your application is waiting: {{resume}}",
        wa_template_name: `draft_int_${tag}`, wa_approval_status: "approved", system_use: "draft_reminder", active: true,
      },
    });
    expect(r.saved).toBe(true);
    templateId = r.id;
  }

  person = await enquire(keys);
  expect((await ask<{ status: string }>(person.token, "give_application_consent", { p_lead_id: person.leadId, p_notice_id: published.en })).status).toBe("given");
  startedAfter = Date.now();
  applicationId = (await ask<{ id: string }>(person.token, "start_application", { p_lead_id: person.leadId, p_intake_id: intakeId, p_programme_ids: [programmeId] })).id;
  expect(applicationId).toBeTruthy();
});

describe("a draft left unfinished", () => {
  it("gets one task and one reminder at 48 hours, sent with a link to that application, and nothing more", async () => {
    const api = serviceApi();
    await settleFixture(api);
    const sends = async (): Promise<Send[]> => ask<Send[]>(tokens.director, "lead_sends", { p_lead_id: person.leadId });
    const followUps = async (): Promise<FollowUp[]> => ask<FollowUp[]>(tokens.director, "lead_follow_ups", { p_lead_id: person.leadId });

    await run(startedAfter + 47 * HOUR);
    expect(await sends()).toEqual([]);
    expect(await followUps()).toEqual([]);

    const at = noonIst(Date.now() + 48 * HOUR + 60_000);
    await run(at);
    expect((await sends()).map((s) => [s.status, s.template_id])).toEqual([["queued", templateId]]);
    const tasks = await followUps();
    expect(tasks.map((t) => [t.status, Date.parse(t.due_at) - at])).toEqual([["open", 24 * HOUR]]);

    const claimed: ClaimedSend[] = [];
    const watched = new Proxy(api, {
      get(target, name) {
        const f = Reflect.get(target, name) as unknown;
        if (typeof f !== "function") return f;
        const bound = (f as (...a: unknown[]) => Promise<unknown>).bind(target);
        if (name !== "claimSends") return bound;
        return async (...a: unknown[]) => {
          const jobs = (await bound(...a)) as ClaimedSend[];
          claimed.push(...jobs);
          return jobs;
        };
      },
    });
    const local = new LocalProvider({ webhookSecret: randomBytes(24).toString("hex") });
    const cycle = await runMessagingCycle({
      api: watched, ...keys, providers: local.providers(), now: new Date(at + 60_000), onError: onCycleError,
      withdraw: { baseUrl: "https://college.example", secret: randomBytes(32).toString("hex") },
    });
    expect(cycle.errors).toEqual([]);
    const mine = claimed.filter((j) => j.lead_id === person.leadId);
    expect(mine.map((j) => [j.purpose, j.resume_application_id])).toEqual([["application_processing", applicationId]]);
    const texts = local.sent.filter((m) => m.to === person.phone);
    expect(texts.map((m) => m.variables)).toEqual([[`https://college.example/account/resume/${applicationId}`]]);

    await run(at + 12 * HOUR);
    await run(at + 152 * HOUR);
    expect((await sends()).map((s) => s.status)).toEqual(["sent"]);
    expect(await followUps()).toHaveLength(1);
  });
});
