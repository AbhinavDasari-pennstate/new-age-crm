import { describe, expect, it } from "vitest";
import { verhoeffCheckDigit } from "../aadhaar";
import { checkNoticeItems, noticeLanguage, noticeVars, NOTICE_KEYS } from "./notice";

const full = { what_happened: "A mailbox was exposed.", consequences: "Your name may be seen.", what_we_did: "We closed it.", what_to_do: "Ignore unknown callers.", contact: "dpo@college.example" };
// A twelve digit number whose last digit is the Verhoeff check digit of the first eleven.
const aadhaar = (() => {
  const head = "23456789012";
  return head + verhoeffCheckDigit(head);
})();

describe("the five items of a breach notice", () => {
  it("takes five filled items, trimmed, in the order the templates carry them", () => {
    const r = checkNoticeItems({ ...full, contact: "  dpo@college.example  " });
    expect(r.ok).toBe(true);
    if (r.ok) expect(noticeVars(r.items)).toEqual(["A mailbox was exposed.", "Your name may be seen.", "We closed it.", "Ignore unknown callers.", "dpo@college.example"]);
  });

  it("names the first item that is empty", () => {
    for (const key of NOTICE_KEYS) expect(checkNoticeItems({ ...full, [key]: "   " })).toEqual({ ok: false, code: "empty", key });
    expect(checkNoticeItems({})).toEqual({ ok: false, code: "empty", key: "what_happened" });
  });

  it("refuses an item over 200 characters, counting characters and not bytes", () => {
    expect(checkNoticeItems({ ...full, consequences: "x".repeat(200) }).ok).toBe(true);
    expect(checkNoticeItems({ ...full, consequences: "x".repeat(201) })).toEqual({ ok: false, code: "too_long", key: "consequences" });
    expect(checkNoticeItems({ ...full, what_to_do: "अ".repeat(200) }).ok).toBe(true);
  });

  it("saves a line break as a space", () => {
    expect(checkNoticeItems({ ...full, what_we_did: "a\nb" })).toEqual({ ok: true, items: { ...full, what_we_did: "a b" } });
  });

  it("refuses other control characters", () => {
    expect(checkNoticeItems({ ...full, what_we_did: "a\u0001b" })).toEqual({ ok: false, code: "bad_text", key: "what_we_did" });
  });

  it("refuses an item that holds an Aadhaar number, however it is spaced", () => {
    const spaced = `${aadhaar.slice(0, 4)} ${aadhaar.slice(4, 8)} ${aadhaar.slice(8)}`;
    expect(checkNoticeItems({ ...full, contact: `Ask for ${spaced}` })).toEqual({ ok: false, code: "has_aadhaar", key: "contact" });
    expect(checkNoticeItems({ ...full, contact: `Ask for ${aadhaar}` })).toEqual({ ok: false, code: "has_aadhaar", key: "contact" });
  });

  it("tells a Hindi reader in Hindi only when the incident has Hindi items", () => {
    const en = checkNoticeItems(full);
    if (!en.ok) throw new Error("fixture");
    expect(noticeLanguage({ en: en.items }, "hi")).toBe("en");
    expect(noticeLanguage({ en: en.items, hi: en.items }, "hi")).toBe("hi");
    expect(noticeLanguage({ en: en.items, hi: en.items }, "en")).toBe("en");
    expect(noticeLanguage({ en: en.items, hi: en.items }, "fr")).toBe("en");
  });
});
