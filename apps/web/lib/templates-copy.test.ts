import { describe, expect, it } from "vitest";
import { errorText, moveDone, tpl } from "./templates-copy";

// Every code api.save_template and api.move_template can answer with has a sentence of its own, in both languages.
const CODES = [
  "mfa_required", "cannot_publish", "no_access", "setup_only", "not_found", "changed", "bad_state", "note_required", "use_taken", "locked",
  "invalid", "bad_change", "bad_input", "bad_words", "needs_reference", "needs_withdraw_link", "withdraw_link_not_allowed",
  "tpl_duplicate", "tpl_needs_resume", "tpl_resume_only", "tpl_dlt_id", "tpl_dlt_header", "tpl_dlt_class", "tpl_dlt_class_missing", "tpl_wa_name",
  "tpl_code", "tpl_name", "tpl_subject", "tpl_body", "tpl_system",
];

describe("the words of the Templates pages", () => {
  it("has a sentence for every refusal of the database, in both languages", () => {
    for (const lang of ["en", "hi"] as const) {
      const unknown = errorText("no_such_code", lang);
      for (const code of CODES) expect(errorText(code, lang), `${lang} ${code}`).not.toBe(unknown);
    }
    expect(errorText(undefined, "en")).toBeNull();
  });

  it("calls the marketing kind in Hindi what the form calls it", () => {
    for (const key of ["bodyHint", "needs_withdraw_link", "withdraw_link_not_allowed"] as const) {
      expect(tpl("hi")(key), key).toContain(tpl("hi")("catMarketing"));
      expect(tpl("hi")(key), key).not.toContain("प्रचार");
    }
  });

  it("says what was recorded after each move, and that nothing was sent", () => {
    for (const code of ["saved", "moved_submit", "moved_approve", "moved_reject", "moved_pause", "moved_reopen", "moved_off", "moved_on"]) {
      for (const lang of ["en", "hi"] as const) expect(moveDone(code, lang), `${lang} ${code}`).toBeTruthy();
    }
    expect(moveDone("bogus", "en")).toBeNull();
    expect(moveDone("toString", "en")).toBeNull();
    for (const key of ["moved_submit_sms", "moved_submit_whatsapp"] as const) expect(tpl("en")(key)).not.toMatch(/sent/i);
  });
});
