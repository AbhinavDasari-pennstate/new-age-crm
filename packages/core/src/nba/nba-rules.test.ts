import { describe, expect, it } from "vitest";
import { compareQueue, DEFAULT_RULESET, DISMISS_REASONS, groupOf, NBA_RULES, parseRuleSet, suggest, type LeadFacts, type RuleSet } from "./index";

// R1-M9 acceptance: each R1 rule fires on its fixture, in the order of the version in force. The rules are plain tests on a
// lead's facts, no scoring: the first enabled rule that matches and was not dismissed wins.
const NOW = new Date("2026-12-19T06:30:00Z"); // 12:00 in India
const ago = (ms: number): string => new Date(NOW.getTime() - ms).toISOString();
const ahead = (ms: number): string => new Date(NOW.getTime() + ms).toISOString();
const H = 3_600_000;
const D = 24 * H;

const facts = (over: Partial<LeadFacts> = {}): LeadFacts => ({ verifiedAt: ago(5 * D), createdAt: ago(5 * D), lastContactAt: ago(1 * H), nextDueAt: null, ...over });
const set = (over: Partial<RuleSet> = {}): RuleSet => ({ ...DEFAULT_RULESET, version: 1, ...over });

describe("the two R2 rules", () => {
  it("remind_draft: an application left untouched for the set days (3 by default)", () => {
    expect(suggest(facts({ draftSince: ago(3 * D) }), set(), NOW, [])).toMatchObject({ rule: "remind_draft", days: 3 });
    expect(suggest(facts({ draftSince: ago(3 * D - H) }), set(), NOW, [])).toBeNull();
    expect(suggest(facts({ draftSince: ago(1 * D) }), set({ params: { ...DEFAULT_RULESET.params, remind_days: 1 } }), NOW, [])).toMatchObject({ rule: "remind_draft", days: 1 });
  });

  it("chase_fee: an unpaid admission fee due by the end of tomorrow in India, and it comes before the draft", () => {
    // NOW is 12:00 IST on the 19th: the end of the 20th is 18:30 UTC on the 20th.
    expect(suggest(facts({ feeDueAt: "2026-12-20T18:29:00Z", draftSince: ago(9 * D) }), set(), NOW, [])).toMatchObject({ rule: "chase_fee" });
    expect(suggest(facts({ feeDueAt: ago(2 * D) }), set(), NOW, [])).toMatchObject({ rule: "chase_fee" });
    expect(suggest(facts({ feeDueAt: "2026-12-20T18:30:00Z" }), set(), NOW, [])).toBeNull();
  });

  it("drafts and fees are group 3, after a follow-up and before quiet, and only while the rule is on", () => {
    const f = { nextDueAt: null, lastContactAt: ago(10 * D), createdAt: ago(10 * D), draftSince: ago(5 * D) };
    expect(groupOf(f, NOW, DEFAULT_RULESET)).toBe(3);
    expect(groupOf({ ...f, draftSince: null, feeDueAt: ahead(H) }, NOW, DEFAULT_RULESET)).toBe(3);
    expect(groupOf({ ...f, nextDueAt: ago(H) }, NOW, DEFAULT_RULESET)).toBe(1);
    const off = { ...DEFAULT_RULESET, rules: DEFAULT_RULESET.rules.map((r) => (r.code === "remind_draft" ? { ...r, enabled: false } : r)) };
    expect(groupOf(f, NOW, off)).toBe(4);
  });
});

describe("each R1 rule fires on its fixture", () => {
  it("follow_up_overdue: an open follow-up is past its time", () => {
    expect(suggest(facts({ nextDueAt: ago(2 * H) }), set(), NOW, [])).toMatchObject({ rule: "follow_up_overdue", version: 1 });
  });

  it("follow_up_today: an open follow-up is due later today (India time), not tomorrow", () => {
    expect(suggest(facts({ nextDueAt: ahead(3 * H) }), set(), NOW, [])).toMatchObject({ rule: "follow_up_today" });
    // 12:00 IST now: three hours on is still today, twelve hours on is midnight, which is tomorrow.
    expect(suggest(facts({ nextDueAt: ahead(12 * H) }), set(), NOW, [])).toBeNull();
  });

  it("call_new: verified some hours ago and never contacted, with how long ago", () => {
    const s = suggest(facts({ verifiedAt: ago(2 * H + 5 * 60_000), lastContactAt: null, createdAt: ago(2 * H) }), set(), NOW, []);
    expect(s).toMatchObject({ rule: "call_new", hours: 2 });
    // Not before the wait is up, and not when the lead was already contacted.
    expect(suggest(facts({ verifiedAt: ago(1 * H), lastContactAt: null, createdAt: ago(1 * H) }), set(), NOW, [])).toBeNull();
    expect(suggest(facts({ verifiedAt: ago(5 * H), lastContactAt: ago(1 * H), createdAt: ago(5 * H) }), set(), NOW, [])).toBeNull();
    // An unverified lead gets no call suggestion: the number is not confirmed.
    expect(suggest(facts({ verifiedAt: null, lastContactAt: null, createdAt: ago(1 * H) }), set({ rules: [{ code: "call_new", enabled: true }] }), NOW, [])).toBeNull();
  });

  it("quiet: no contact for the set number of days, counted from the enquiry when there was never any", () => {
    expect(suggest(facts({ lastContactAt: ago(4 * D) }), set(), NOW, [])).toMatchObject({ rule: "quiet", days: 4 });
    expect(suggest(facts({ lastContactAt: null, verifiedAt: null, createdAt: ago(10 * D) }), set(), NOW, [])).toMatchObject({ rule: "quiet", days: 10 });
    expect(suggest(facts({ lastContactAt: ago(2 * D) }), set(), NOW, [])).toBeNull();
  });
});

describe("version order", () => {
  // Overdue, never contacted for ages and verified long ago: three of the rules match (an overdue follow-up is not also due today).
  const all = facts({ nextDueAt: ago(1 * H), lastContactAt: null, verifiedAt: ago(9 * D), createdAt: ago(9 * D) });

  it("the code default is version 0 and lists every rule once", () => {
    expect(DEFAULT_RULESET.version).toBe(0);
    expect(DEFAULT_RULESET.rules.map((r) => r.code).sort()).toEqual([...NBA_RULES].sort());
    expect(suggest(all, DEFAULT_RULESET, NOW, [])).toMatchObject({ rule: "follow_up_overdue", version: 0 });
  });

  it("the first rule in the version's order that matches wins, whatever the others say", () => {
    const first = (code: (typeof NBA_RULES)[number]): RuleSet => set({ rules: [{ code, enabled: true }, ...NBA_RULES.filter((c) => c !== code).map((c) => ({ code: c, enabled: true }))] });
    for (const code of ["call_new", "quiet", "follow_up_overdue"] as const) expect(suggest(all, first(code), NOW, [])?.rule).toBe(code);
  });

  it("a rule that is switched off does not fire, and the next one does", () => {
    const off = set({ rules: DEFAULT_RULESET.rules.map((r) => (r.code === "follow_up_overdue" ? { ...r, enabled: false } : r)) });
    expect(suggest(all, off, NOW, [])?.rule).not.toBe("follow_up_overdue");
    expect(suggest(all, set({ rules: DEFAULT_RULESET.rules.map((r) => ({ ...r, enabled: false })) }), NOW, [])).toBeNull();
  });

  it("the suggestion names the version that produced it", () => {
    expect(suggest(all, set({ version: 7 }), NOW, [])?.version).toBe(7);
  });

  it("uses the version's own wait and day counts", () => {
    const tight = set({ params: { ...DEFAULT_RULESET.params, call_after_hours: 1, quiet_days: 1 } });
    expect(suggest(facts({ verifiedAt: ago(90 * 60_000), lastContactAt: null, createdAt: ago(90 * 60_000) }), tight, NOW, [])).toMatchObject({ rule: "call_new" });
    expect(suggest(facts({ lastContactAt: ago(30 * H) }), tight, NOW, [])).toMatchObject({ rule: "quiet", days: 1 });
  });
});

describe("dismissals", () => {
  const f = facts({ nextDueAt: ago(1 * H), lastContactAt: ago(4 * D) });

  it("a dismissed rule is quiet for that lead for the set number of days, then the next matching rule shows", () => {
    const next = suggest(f, DEFAULT_RULESET, NOW, [{ rule: "follow_up_overdue", at: ago(1 * D) }]);
    expect(next?.rule).toBe("quiet");
    // The follow-up is still overdue, but the counsellor said not now; with nothing else to suggest, nothing shows.
    expect(suggest(facts({ nextDueAt: ago(1 * H) }), set({ rules: [{ code: "follow_up_overdue", enabled: true }] }), NOW, [{ rule: "follow_up_overdue", at: ago(1 * D) }])).toBeNull();
  });

  it("comes back after the days are up", () => {
    expect(suggest(f, DEFAULT_RULESET, NOW, [{ rule: "follow_up_overdue", at: ago(3 * D + H) }])?.rule).toBe("follow_up_overdue");
  });

  it("a dismissal of one rule does not silence another", () => {
    expect(suggest(f, DEFAULT_RULESET, NOW, [{ rule: "call_new", at: ago(1 * H) }])?.rule).toBe("follow_up_overdue");
  });

  it("lists the reasons a counsellor can give, none of them free text", () => {
    expect(DISMISS_REASONS).toEqual(["already_done", "wrong_time", "not_relevant", "asked_not_to_contact", "other"]);
  });
});

describe("parseRuleSet", () => {
  const ok = { rules: NBA_RULES.map((c) => ({ code: c, enabled: true })), params: { call_after_hours: 2, quiet_days: 3, dismiss_days: 3, remind_days: 3 } };

  it("accepts every rule once with the params in range", () => {
    expect(parseRuleSet(ok)).toEqual(ok);
  });

  it.each([
    ["a rule missing", { ...ok, rules: ok.rules.slice(1) }],
    ["a setting missing", { ...ok, params: { call_after_hours: 2, quiet_days: 3, dismiss_days: 3 } }],
    ["a rule twice", { ...ok, rules: [ok.rules[0], ...ok.rules.slice(0, -1)] }],
    ["an unknown rule", { ...ok, rules: [{ code: "ai_score", enabled: true }, ...ok.rules.slice(1)] }],
    ["hours out of range", { ...ok, params: { ...ok.params, call_after_hours: 0 } }],
    ["days out of range", { ...ok, params: { ...ok.params, quiet_days: 31 } }],
    ["a fraction", { ...ok, params: { ...ok.params, dismiss_days: 2.5 } }],
    ["enabled not a boolean", { ...ok, rules: ok.rules.map((r) => ({ ...r, enabled: "yes" })) }],
    ["not an object", "x"],
  ])("refuses %s", (_name, input) => {
    expect(parseRuleSet(input)).toBeNull();
  });
});

describe("the queue", () => {
  const q = (over: Partial<Parameters<typeof groupOf>[0]> = {}) => ({ nextDueAt: null, lastContactAt: ago(1 * H), createdAt: ago(10 * D), ...over });

  it("puts overdue first, then due today, then no contact in 3 days, and leaves the rest out", () => {
    expect(groupOf(q({ nextDueAt: ago(H) }), NOW, DEFAULT_RULESET)).toBe(1);
    expect(groupOf(q({ nextDueAt: ahead(2 * H) }), NOW, DEFAULT_RULESET)).toBe(2);
    expect(groupOf(q({ lastContactAt: ago(4 * D) }), NOW, DEFAULT_RULESET)).toBe(4);
    expect(groupOf(q({ nextDueAt: ahead(2 * D), lastContactAt: ago(4 * D) }), NOW, DEFAULT_RULESET)).toBe(4);
    expect(groupOf(q({ nextDueAt: ahead(2 * D) }), NOW, DEFAULT_RULESET)).toBeNull();
    expect(groupOf(q(), NOW, DEFAULT_RULESET)).toBeNull();
  });

  it("orders by group, then follow-up due time, then enquiry age (oldest first); a lead with no follow-up comes after the ones with one", () => {
    const rows = [
      { id: "g3-old", g: 3, nextDueAt: null, createdAt: ago(20 * D) },
      { id: "g2-late", g: 2, nextDueAt: ahead(5 * H), createdAt: ago(1 * D) },
      { id: "g1-late", g: 1, nextDueAt: ago(1 * H), createdAt: ago(1 * D) },
      { id: "g1-early-new", g: 1, nextDueAt: ago(5 * H), createdAt: ago(1 * D) },
      { id: "g1-early-old", g: 1, nextDueAt: ago(5 * H), createdAt: ago(9 * D) },
      { id: "g2-soon", g: 2, nextDueAt: ahead(1 * H), createdAt: ago(1 * D) },
      { id: "g3-new", g: 3, nextDueAt: null, createdAt: ago(5 * D) },
      { id: "g3-due-tomorrow", g: 3, nextDueAt: ahead(1 * D), createdAt: ago(5 * D) },
    ];
    expect([...rows].sort(compareQueue).map((r) => r.id)).toEqual(["g1-early-old", "g1-early-new", "g1-late", "g2-soon", "g2-late", "g3-due-tomorrow", "g3-old", "g3-new"]);
  });
});
