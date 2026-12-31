import { describe, expect, it } from "vitest";
import { errorNotice, fill, text, whyNotSent } from "./leads-copy";

// R1 gate: a person who took back "Contact me about my enquiry" is not called. The database refuses with contact_withdrawn; the page says it in
// plain words, and puts the date in a line where the Call and Reveal buttons were.
describe("reserved stage code", () => {
  it("says to choose another code, in both languages", () => {
    expect(errorNotice("reserved_code", "en")).toBe("That code is kept for applications. Choose another code.");
    expect(errorNotice("reserved_code", "hi")).toBe("यह कोड आवेदनों के लिए रखा गया है। कोई दूसरा कोड चुनें।");
  });
});

describe("the words for a person who withdrew the counselling contact", () => {
  it("the database's refusal has a sentence of its own, in both languages, and is not shown as a plain failure", () => {
    expect(errorNotice("contact_withdrawn", "en")).toBe("They withdrew 'Contact me about my enquiry'. Do not call or message them about it.");
    expect(errorNotice("contact_withdrawn", "en")).not.toBe(errorNotice("no_such_code", "en"));
    expect(errorNotice("contact_withdrawn", "hi")).toBe("उन्होंने 'मेरी पूछताछ के बारे में मुझसे संपर्क करें' वापस ले लिया। इस बारे में उन्हें कॉल या संदेश न करें।");
    expect(errorNotice("contact_withdrawn", "hi")).not.toBe(errorNotice("no_such_code", "hi"));
  });

  it("the line carries the date of the withdrawal, and nothing is left unfilled", () => {
    expect(fill(text("en", "callsOff"), { date: "18 Dec 2026" })).toBe(
      "They withdrew 'Contact me about my enquiry' on 18 Dec 2026. Do not call or message them about it. If they get in touch, you can reply and log it.",
    );
    expect(fill(text("hi", "callsOff"), { date: "18 दिस॰ 2026" })).toBe(
      "उन्होंने 18 दिस॰ 2026 को 'मेरी पूछताछ के बारे में मुझसे संपर्क करें' वापस ले लिया। इस बारे में उन्हें कॉल या संदेश न करें। अगर वे खुद संपर्क करें, तो आप जवाब देकर उसे दर्ज कर सकते हैं।",
    );
    expect(fill(text("hi", "callsOff"), { date: "x" })).not.toMatch(/[{}]/);
  });
});

describe("the words for a merge of a profile that has an application", () => {
  it("has a sentence of its own, in both languages", () => {
    for (const lang of ["en", "hi"] as const) expect(errorNotice("has_application", lang)).not.toBe(errorNotice("no_such_code", lang));
  });
});

describe("why a message did not go", () => {
  it("says that nothing is asked for any more when a request for documents was stopped", () => {
    expect(text("en", whyNotSent("nothing_asked"))).toBe("nothing is asked for any more");
    expect(text("hi", whyNotSent("nothing_asked"))).toBe("अब कोई दस्तावेज़ नहीं माँगा जा रहा");
  });

  it("keeps the older words, and says only that it could not be sent for a code it does not know", () => {
    expect(whyNotSent("lead_unavailable")).toBe("whyGone");
    expect([whyNotSent("bogus"), whyNotSent("toString"), whyNotSent(null)]).toEqual(["whyOther", "whyOther", "whyOther"]);
  });
});
