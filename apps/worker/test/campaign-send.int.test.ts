import { protectContact } from "@newage/core/crypto";
import { handleMessagingWebhook, LocalProvider, runMessagingCycle, type MessagingProviders, type Sent } from "@newage/core/messaging";
import { parseWithdrawLink } from "@newage/core/privacy";
import { ID } from "@newage/core/rbac";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshNumber, onCycleError, rpc, runKeys, serviceApi, settleFixture, tokens } from "./messaging-support";
import { sql } from "./payments-support";

// R3-M4 (blueprint 7.23): a campaign walked from a saved view to the phone, through PostgREST, the real messaging cycle and the real sender,
// with the local provider standing in for the operator and the do-not-disturb register. It makes its own people (by SQL, with a source no other
// test uses), its own SMS text and its own campaigns; it stops them all at the end and leaves the fixture's texts and settings alone.
// Every cycle runs at a time of day in India that the test chooses, tomorrow, so it does not matter when CI runs.
const HOUR = 3600_000;
// The clock is read once: every day in this file comes from this one moment, so no two of them can fall either side of midnight in India.
const NOW = Date.now();
/** `days` from today by the Indian calendar. */
const istDay = (days: number): string => new Date(NOW + 5.5 * HOUR + days * 24 * HOUR).toISOString().slice(0, 10);
/** That day at `time` on the clock of India. */
const ist = (days: number, time: string): Date => new Date(`${istDay(days)}T${time}:00+05:30`);

type Person = { id: string; phone: string };
type Keys = Awaited<ReturnType<typeof runKeys>>;
type Figures = { audience: number; left_out: { code: string; n: number }[]; waiting: number; sent: number; delivered: number; failed: number; replied: number; not_sent: { code: string; n: number }[] };
type Campaign = { seen: string; draft: { in_view: number; audience: number; left_out: { code: string; n: number }[] } | null; figures: Figures | null };

const run = randomBytes(4).toString("hex");
const many = `camp-${run}`;
const few = `few-${run}`;
const header = "CAMPGN";
const text = "Open day on Saturday. {{ref}} {{withdraw}}";
const dltId = (): string => `1107${String(randomBytes(6).readUIntBE(0, 6)).padStart(15, "0")}`;
const withdraw = { baseUrl: "https://college.example.test", secret: randomBytes(32).toString("hex") };
const local = new LocalProvider({ webhookSecret: randomBytes(24).toString("hex") });

// Twenty-six ordinary adults, a second profile on the first one's number, and one of each kind that must be left out.
const adults: Person[] = [];
const small: Person[] = [];
let twin: Person, onDnd: Person, minor: Person, noConsent: Person, withdrew: Person, wroteStop: Person, frozen: Person, restricted: Person;
let keys: Keys;
let templateId = "";
const dlt = dltId();
const campaigns: string[] = [];
const api = serviceApi();

const manager = <T>(fn: string, body: unknown = {}) => rpc<T>(tokens.marketingManager, fn, body);
const executive = <T>(fn: string, body: unknown = {}) => rpc<T>(tokens.marketingExecutive, fn, body);

async function cycle(now: Date, providers: MessagingProviders = local.providers()) {
  const r = await runMessagingCycle({ api, ...keys, providers, withdraw, now, onError: onCycleError });
  expect(r.errors).toEqual([]);
  return r;
}
const textsTo = (people: Person[], from = 0): Sent[] => local.sent.slice(from).filter((m) => people.some((p) => p.phone === m.to));

const person = (phone = freshNumber()): Person => ({ id: randomUUID(), phone });

/** The profiles and their contact, protected the way the app does it, and a marketing SMS consent for those who gave one. */
async function makePeople(people: { p: Person; source: string; dob?: string; consent?: boolean }[]): Promise<void> {
  const tenant = "(select tenant_id from app.settings)";
  // A consent is taken only under a notice that lists its purpose, and the fixture's notice lists no SMS marketing. One that does is reused; else a
  // Hindi one is added above every Hindi version there is. It is never published through the product, and the English one on offer stays.
  const listsSms = `select id from app.consent_notices where tenant_id = ${tenant} and body -> 'purposes' @> '[{"purpose":"marketing_sms"}]' order by version desc, language limit 1`;
  const notice = `insert into app.consent_notices (tenant_id, version, language, body)
select tenant_id, greatest(coalesce((select max(version) from app.consent_notices h where h.tenant_id = n.tenant_id and h.language = 'hi'), 0), 1) + 1, 'hi',
  jsonb_set(body, '{purposes}', (body -> 'purposes') || '[{"purpose":"marketing_sms","label":"s","detail":"d","required":false}]'::jsonb)
from app.consent_notices n where n.id = '${ID.notice.n1}' and not exists (${listsSms});`;
  const rows = await Promise.all(
    people.map(async ({ p, source, dob = "2000-01-01", consent = true }) => {
      const c = await protectContact(keys.env, keys.bidx, p.id, { phone: p.phone });
      return [
        `insert into app.leads (id, tenant_id, first_name, source, dob_declared, phone_bidx, phone_masked) values ('${p.id}', ${tenant}, 'Int', '${source}', '${dob}', '${c.leads.phone_bidx}', '${c.leads.phone_masked}');`,
        `insert into app.lead_contact (lead_id, tenant_id, phone_enc) values ('${p.id}', ${tenant}, decode('${(c.leadContact.phone_enc as Buffer).toString("hex")}', 'hex'));`,
        consent ? `insert into app.consents (tenant_id, lead_id, purpose, given_at, notice_id, channel) values (${tenant}, '${p.id}', 'marketing_sms', now(), (${listsSms}), 'staff');` : "",
      ].join("\n");
    }),
  );
  sql([notice, ...rows].join("\n"));
}

const refOf = (p: Person): string => sql(`select enquiry_ref from app.leads where id = '${p.id}'`);

type Text = { id: string; updated_at: string; state: string; active: boolean; dlt_template_id: string | null };
async function template(): Promise<Text> {
  const r = await manager<Text[]>("list_templates");
  return r.json.find((t) => t.id === templateId)!;
}
async function moveTemplate(action: "approve" | "reopen", fields: Record<string, string> = {}): Promise<void> {
  const r = await manager<{ moved: boolean }>("move_template", { p_id: templateId, p_action: action, p_seen: (await template()).updated_at, p_fields: fields });
  expect(r.json).toEqual({ moved: true });
}

const read = async (id: string): Promise<Campaign> => (await manager<Campaign>("campaign", { p_id: id })).json;

/** The executive saves the view on the Leads page's filters and drafts the campaign on it. */
async function saveView(source: string): Promise<string> {
  const r = await executive<{ saved: boolean; id: string }>("save_view", { p_name: `Int ${source}`, p_filters: { source }, p_share: false });
  expect(r.json.saved).toBe(true);
  return r.json.id;
}
const saveCampaign = (viewId: string) =>
  executive<{ saved: boolean; id?: string; code?: string }>("save_campaign", { p_id: null, p_seen: null, p_fields: { name: `Int ${run}`, view_id: viewId, template_id: templateId } });
async function draft(source: string): Promise<string> {
  const r = await saveCampaign(await saveView(source));
  expect(r.json.saved).toBe(true);
  campaigns.push(r.json.id!);
  return r.json.id!;
}
async function send(id: string): Promise<number> {
  const r = await manager<{ sent: boolean; audience: number }>("send_campaign", { p_id: id, p_seen: (await read(id)).seen, p_at: null });
  expect(r.json).toMatchObject({ sent: true });
  return r.json.audience;
}

beforeAll(async () => {
  keys = await runKeys();
  // Whatever the files before this one left waiting goes first, so that the cycles below take this file's messages and no others.
  await settleFixture(api);
  for (let i = 0; i < 10; i += 1) {
    const s = (await cycle(ist(1, "09:30"))).sends!;
    if (s.sent + s.failed === 0) break;
  }

  for (let i = 0; i < 26; i += 1) adults.push(person());
  twin = person(adults[0]!.phone);
  [onDnd, minor, noConsent, withdrew, wroteStop, frozen, restricted] = [person(), person(), person(), person(), person(), person(), person()];
  for (let i = 0; i < 3; i += 1) small.push(person());
  await makePeople([
    ...[...adults, twin, onDnd, withdrew, wroteStop, frozen, restricted].map((p) => ({ p, source: many })),
    { p: minor, source: many, dob: istDay(-13 * 365) },
    { p: noConsent, source: many, consent: false },
    ...small.map((p) => ({ p, source: few })),
  ]);
  // A frozen and a restricted profile, as the database shapes them. No day to erase them on is set, so no other test's erasure takes them.
  sql(`update app.leads set erasure_state = 'restricted', frozen_at = now() where id = '${frozen.id}'; update app.leads set erasure_state = 'restricted', restricted_at = now() where id = '${restricted.id}';`);
  local.dnd.add(onDnd.phone);

  // One person withdraws by the one-tap link, the road a person with no account has.
  const w = await rpc<{ status: string }>(tokens.service, "svc_withdraw_by_link", { p_enquiry_ref: refOf(withdrew), p_purpose: "marketing_sms" });
  expect(w.status).toBe(200);
});

// Nothing is left waiting, and the two profiles hidden by SQL are as they were made.
afterAll(async () => {
  for (const id of campaigns) await manager("stop_campaign", { p_id: id });
  if (frozen) sql(`update app.leads set erasure_state = 'none', frozen_at = null, restricted_at = null where id in ('${frozen.id}', '${restricted.id}');`);
});

/** A person texts STOP: the webhook stores the event, and the next cycle applies it. */
async function textStop(p: Person, now: Date): Promise<void> {
  const body = JSON.stringify({ type: "message", id: `sms.int.${randomBytes(6).toString("hex")}`, from: p.phone, text: "STOP", at: now.toISOString() });
  const nowSeconds = Math.floor(now.getTime() / 1000);
  const r = await handleMessagingWebhook({ channel: "sms", codec: local.providers().webhooks.sms!, rawBody: body, headers: local.signStandard(body, nowSeconds, `msg_${randomUUID()}`), nowSeconds, env: keys.env, bidx: keys.bidx, api });
  expect(r.status).toBe(200);
}

describe("a campaign, from a saved view to the phone", () => {
  let big = "";

  it("is not drafted on a text nobody has approved, and is once the manager approves it with its DLT id", async () => {
    const code = `camp_${run}`;
    const made = await executive<{ saved: boolean; id: string }>("save_template", {
      p_id: null,
      p_fields: { code, name: `Int ${code}`, channel: "sms", language: "en", category: "marketing", body: text, dlt_header: header, dlt_category: "promotional" },
    });
    expect(made.json).toMatchObject({ saved: true });
    templateId = made.json.id;
    expect(await template()).toMatchObject({ state: "draft" });

    const view = await saveView(many);
    expect((await saveCampaign(view)).json).toEqual({ saved: false, code: "template_unavailable" });
    await moveTemplate("approve", { dlt_template_id: dlt });
    const saved = await saveCampaign(view);
    expect(saved.json.saved).toBe(true);
    big = saved.json.id!;
    campaigns.push(big);
  });

  it("is sent by the manager only, to the hand count of the view", async () => {
    // The person who wrote STOP: stored by the webhook, applied by a cycle.
    await textStop(wroteStop, ist(1, "10:00"));
    expect((await cycle(ist(1, "10:01"))).inbound).toMatchObject({ applied: 1, failed: 0 });

    // 26 adults and the one on the register. Left out: the minor, the one with no consent, the two who withdrew and the second profile on one
    // number. The frozen and the restricted profile are not there at all.
    const preview = (await read(big)).draft!;
    expect(preview).toMatchObject({ in_view: 32, audience: 27 });
    expect(Object.fromEntries(preview.left_out.map((x) => [x.code, x.n]))).toEqual({ minor_marketing: 1, no_opt_in: 1, withdrawn: 2, same_contact: 1 });

    const refused = await executive("send_campaign", { p_id: big, p_seen: (await read(big)).seen, p_at: null });
    expect(refused.json).toEqual({ sent: false, code: "cannot_send" });
    expect(await send(big)).toBe(27);
  });

  it("takes twenty a cycle and never sends to a person who says no while waiting", async () => {
    const everyone = [...adults, twin, onDnd, minor, noConsent, withdrew, wroteStop, frozen, restricted];
    const before = local.sent.length;
    const first = await cycle(ist(1, "11:00"));
    expect(first.sends!.sent + first.sends!.failed).toBe(20);
    expect(textsTo(everyone, before)).toHaveLength(first.sends!.sent);

    const waiting = new Set(sql(`select lead_id from app.message_sends where campaign_id = '${big}' and status = 'queued'`).split(/\r?\n/));
    expect(waiting.size).toBe(7);
    // Two of those still waiting, not on the register and not sharing a number.
    const [byLink, byText] = adults.slice(1).filter((p) => waiting.has(p.id));
    const w = await rpc(tokens.service, "svc_withdraw_by_link", { p_enquiry_ref: refOf(byLink!), p_purpose: "marketing_sms" });
    expect(w.status).toBe(200);
    await textStop(byText!, ist(1, "11:00"));

    await cycle(ist(1, "11:01"));
    await cycle(ist(1, "11:02"));
    expect(textsTo([byLink!, byText!])).toEqual([]);
    // The number on the do-not-disturb register was in the audience, and nothing went to it.
    expect(textsTo([onDnd])).toEqual([]);
    const got = textsTo(everyone);
    expect(got.map((m) => m.to).sort()).toEqual(adults.filter((p) => p !== byLink && p !== byText).map((p) => p.phone).sort());
    expect(sql(`select count(*) from app.message_sends where campaign_id = '${big}' and status in ('queued', 'sending')`)).toBe("0");

    // What left: the registered DLT template and header, the person's own reference, and a link that withdraws this consent and no other.
    const refs = new Map(adults.slice(1).map((p) => [p.phone, refOf(p)]));
    for (const m of got) {
      expect(m).toMatchObject({ channel: "sms", templateId: dlt, senderId: header });
      const link = parseWithdrawLink(withdraw.secret, /https:\S+/.exec(m.text!)![0]);
      expect(link).toMatchObject({ purpose: "marketing_sms" });
      // The first number has two profiles, and one of them was written to.
      if (refs.has(m.to)) expect(link!.enquiryRef).toBe(refs.get(m.to));
      else expect([refOf(adults[0]!), refOf(twin)]).toContain(link!.enquiryRef);
      expect(m.text).toContain(link!.enquiryRef);
    }

    const figures = (await read(big)).figures!;
    expect(figures).toMatchObject({ audience: 27, waiting: 0, sent: got.length, delivered: 0, failed: 0, replied: 0 });
    expect(figures.not_sent).toEqual([{ code: "withdrawn", n: 2 }, { code: "dnd", n: 1 }]);
  });

  it("waits through the night and leaves at nine", async () => {
    const night = await draft(few);
    expect(await send(night)).toBe(3);
    const before = local.sent.length;
    expect((await cycle(ist(1, "22:00"))).sends).toMatchObject({ sent: 0, failed: 0 });
    expect(textsTo(small, before)).toEqual([]);
    expect((await read(night)).figures).toMatchObject({ waiting: 3, sent: 0 });

    await cycle(ist(2, "09:00"));
    expect(textsTo(small, before)).toHaveLength(3);
    expect((await read(night)).figures).toMatchObject({ waiting: 0, sent: 3, not_sent: [] });
  });

  it("does not send a promotional SMS when there is no do-not-disturb register", async () => {
    const id = await draft(few);
    expect(await send(id)).toBe(3);
    const before = local.sent.length;
    await cycle(ist(1, "11:10"), { ...local.providers(), dnd: null });
    expect(textsTo(small, before)).toEqual([]);
    expect((await read(id)).figures).toMatchObject({ waiting: 0, sent: 0, not_sent: [{ code: "dnd_not_configured", n: 3 }] });
  });

  it("sends nothing once the text has lost its DLT id", async () => {
    const id = await draft(few);
    expect(await send(id)).toBe(3);
    // Approved and switched on, the same words, and only the DLT id gone: nothing but the DLT rule can stop it now.
    const r = await manager("save_template", {
      p_id: templateId,
      p_fields: { code: `camp_${run}`, name: `Int camp_${run}`, channel: "sms", language: "en", category: "marketing", body: text, dlt_header: header, dlt_category: "promotional", active: true },
    });
    expect(r.json).toMatchObject({ saved: true });
    expect(await template()).toMatchObject({ state: "approved", active: true, dlt_template_id: null });
    const before = local.sent.length;
    await cycle(ist(1, "11:20"));
    expect(textsTo(small, before)).toEqual([]);
    expect((await read(id)).figures).toMatchObject({ waiting: 0, sent: 0, not_sent: [{ code: "template_unregistered", n: 3 }] });
    // Nor is a new campaign drafted on it.
    expect((await saveCampaign(await saveView(few))).json).toEqual({ saved: false, code: "template_unregistered" });
    await moveTemplate("reopen");
  });
});
