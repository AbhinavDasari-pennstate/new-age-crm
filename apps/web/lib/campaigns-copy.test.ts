import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { campaignError, campaignDone } from "./campaigns-copy";
import { text, whyNotSent } from "./leads-copy";

const sql = readFileSync(join(__dirname, "../../../supabase/migrations/20270102110000_campaigns.sql"), "utf8");
// Every code the campaign functions can answer with, read from the migration itself.
const codes = (re: RegExp): string[] => [...sql.matchAll(re)].map((m) => m[1] as string);
const answered = [...codes(/'code', '([a-z_0-9]+)'/g), ...codes(/v_code := '([a-z_]+)'/g), ...codes(/then '(template_[a-z]+|not_marketing|has_blanks)'/g), ...codes(/return '([a-z_]+)';/g)];
// The shared check can refuse a test too (app.send_block_reason).
const shared = ["template_unavailable", "lead_unavailable", "template_unregistered", "no_contact", "marketing_blocked", "minor_marketing", "withdrawn", "no_opt_in", "no_opt_in_for_number"];

describe("the words of the Campaigns pages", () => {
  it("finds the codes in the migration", () => {
    for (const c of ["bad_name", "view_gone", "changed", "nobody", "too_many", "bad_time", "no_profile", "test_waiting", "bad_state", "not_marketing", "has_blanks", "handover_open", "campaign_stopped", "template_changed", "too_late"]) expect(answered).toContain(c);
  });

  it("has a sentence for every refusal, in both languages", () => {
    for (const lang of ["en", "hi"] as const) {
      const unknown = campaignError("no_such_code", lang);
      for (const code of new Set([...answered, ...shared, "confirm", "bad_input", "forbidden"])) {
        if (code === "not_found") continue;
        expect(campaignError(code, lang), `${lang} ${code}`).not.toBe(unknown);
      }
      expect(campaignError("not_found", lang)).toBeTruthy();
    }
    expect(campaignError(undefined, "en")).toBeNull();
    expect(campaignError("toString", "en")).toBe(campaignError("no_such_code", "en"));
  });

  it("says why a queued campaign message stopped in words of its own on the lead's page", () => {
    for (const code of ["campaign_stopped", "template_changed", "too_late", "handover_open"]) {
      for (const lang of ["en", "hi"] as const) expect(text(lang, whyNotSent(code)), code).not.toBe(text(lang, "whyOther"));
    }
  });

  it("says what was done after each post, and nothing for a code it does not know", () => {
    for (const code of ["saved", "test_queued", "sent", "scheduled", "stopped"]) for (const lang of ["en", "hi"] as const) expect(campaignDone(code, lang), code).toBeTruthy();
    expect(campaignDone("bogus", "en")).toBeNull();
    expect(campaignDone("toString", "en")).toBeNull();
  });
});
