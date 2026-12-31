import { verhoeffCheckDigit } from "../aadhaar";
import { describe, expect, it } from "vitest";
import { checkValues, previewBody, renderBody } from "./render";

describe("renderBody", () => {
  it("fills {#var#} in order for an SMS", () => {
    expect(renderBody({ channel: "sms", body: "Dear {#var#}, see {#var#}.", variable_count: 2 }, ["Asha", "the portal"])).toBe("Dear Asha, see the portal.");
  });
  it("fills {{n}} by number for WhatsApp and email, in any order and more than once", () => {
    expect(renderBody({ channel: "whatsapp", body: "{{2}} for {{1}}. Again {{1}}.", variable_count: 2 }, ["Asha", "A seat"])).toBe("A seat for Asha. Again Asha.");
  });
  it("does not let a value inject another placeholder or HTML-looking markup into the text it fills", () => {
    expect(renderBody({ channel: "whatsapp", body: "Hi {{1}}", variable_count: 1 }, ["{{2}}"])).toBe("Hi {{2}}");
    expect(renderBody({ channel: "sms", body: "Hi {#var#}", variable_count: 1 }, ["{#var#}"])).toBe("Hi {#var#}");
  });
  it("refuses a body whose placeholders are not the count it says", () => {
    expect(() => renderBody({ channel: "sms", body: "Hi {#var#}", variable_count: 2 }, ["a", "b"])).toThrow();
    expect(() => renderBody({ channel: "whatsapp", body: "Hi {{3}}", variable_count: 1 }, ["a"])).toThrow();
  });
  it("fills the reference slot with the person's enquiry reference, in every channel, and does not count it as a value", () => {
    expect(renderBody({ channel: "sms", body: "Dear {#var#}. Ref {{ref}}", variable_count: 1 }, ["Asha"], "NA-27-000123")).toBe("Dear Asha. Ref NA-27-000123");
    expect(renderBody({ channel: "whatsapp", body: "Hi {{1}}. Ref {{ref}}", variable_count: 1 }, ["Asha"], "NA-27-000123")).toBe("Hi Asha. Ref NA-27-000123");
    expect(renderBody({ channel: "email", body: "Ref {{ref}} and again {{ref}}", variable_count: 0 }, [], "NA-27-000123")).toBe("Ref NA-27-000123 and again NA-27-000123");
  });
  it("leaves a text with no slot alone, with or without a reference", () => {
    expect(renderBody({ channel: "whatsapp", body: "Hi {{1}}", variable_count: 1 }, ["Asha"], "NA-27-000123")).toBe("Hi Asha");
    expect(renderBody({ channel: "whatsapp", body: "Hi {{1}}", variable_count: 1 }, ["Asha"])).toBe("Hi Asha");
  });
  it("refuses a text with the slot when there is no reference to put in it, or one that is not a reference", () => {
    expect(() => renderBody({ channel: "whatsapp", body: "Hi {{1}}. Ref {{ref}}", variable_count: 1 }, ["Asha"], null)).toThrow(expect.objectContaining({ code: "no_reference" }));
    expect(() => renderBody({ channel: "whatsapp", body: "Ref {{ref}}", variable_count: 0 }, [], "NA-27-000123 and a line\nbreak")).toThrow(expect.objectContaining({ code: "no_reference" }));
  });
  it("does not let a value put the slot into the text: only the template's own slot is filled", () => {
    expect(renderBody({ channel: "whatsapp", body: "Hi {{1}}. Ref {{ref}}", variable_count: 1 }, ["{{ref}}"], "NA-27-000123")).toBe("Hi {{ref}}. Ref NA-27-000123");
  });
  it("fills the withdraw link slot of a marketing text with the link, in every channel, and does not count it as a value", () => {
    const link = "https://college.example/privacy/withdraw?ref=NA-27-000123&purpose=marketing_sms&t=abc";
    expect(renderBody({ channel: "sms", body: "Offer {#var#}. Ref {{ref}} Stop: {{withdraw}}", variable_count: 1 }, ["Asha"], "NA-27-000123", link)).toBe(`Offer Asha. Ref NA-27-000123 Stop: ${link}`);
    expect(renderBody({ channel: "whatsapp", body: "Hi {{1}}. Stop: {{withdraw}}", variable_count: 1 }, ["Asha"], null, link)).toBe(`Hi Asha. Stop: ${link}`);
    expect(renderBody({ channel: "email", body: "Ref {{ref}}\n{{withdraw}}", variable_count: 0 }, [], "NA-27-000123", link)).toBe(`Ref NA-27-000123\n${link}`);
  });
  it("refuses a text with the withdraw slot when there is no link to put in it, or one that is not an address", () => {
    expect(() => renderBody({ channel: "email", body: "Stop: {{withdraw}}", variable_count: 0 }, [])).toThrow(expect.objectContaining({ code: "no_withdraw_link" }));
    expect(() => renderBody({ channel: "email", body: "Stop: {{withdraw}}", variable_count: 0 }, [], null, "javascript:alert(1)")).toThrow(expect.objectContaining({ code: "no_withdraw_link" }));
    expect(() => renderBody({ channel: "email", body: "Stop: {{withdraw}}", variable_count: 0 }, [], null, "https://x.example/a b")).toThrow(expect.objectContaining({ code: "no_withdraw_link" }));
  });
  it("fills the slot of the link back to an unfinished application, which is not a value", () => {
    const link = "https://college.example/account/resume/0f0f0f0f-0000-4000-8000-000000000001?lang=hi";
    expect(renderBody({ channel: "sms", body: "Go on, {#var#}: {{resume}}", variable_count: 1 }, ["Asha"], null, null, link)).toBe(`Go on, Asha: ${link}`);
    expect(renderBody({ channel: "email", body: "{{resume}} Ref {{ref}}", variable_count: 0 }, [], "NA-27-000123", null, link)).toBe(`${link} Ref NA-27-000123`);
    expect(() => renderBody({ channel: "email", body: "{{resume}}", variable_count: 0 }, [])).toThrow(expect.objectContaining({ code: "no_resume_link" }));
    expect(() => renderBody({ channel: "email", body: "{{resume}}", variable_count: 0 }, [], null, null, "javascript:alert(1)")).toThrow(expect.objectContaining({ code: "no_resume_link" }));
    expect(renderBody({ channel: "whatsapp", body: "Hi {{1}}: {{resume}}", variable_count: 1 }, ["{{resume}}"], null, null, link)).toBe(`Hi {{resume}}: ${link}`);
    expect(previewBody({ channel: "email", body: "Go on: {{resume}}" }, null)).toBe("Go on: [application link]");
  });
  it("does not let a value put the withdraw slot into the text", () => {
    expect(renderBody({ channel: "whatsapp", body: "Hi {{1}}. Stop: {{withdraw}}", variable_count: 1 }, ["{{withdraw}}"], null, "https://x.example/w")).toBe("Hi {{withdraw}}. Stop: https://x.example/w");
  });
  it("accepts a Hindi value", () => {
    expect(renderBody({ channel: "whatsapp", body: "नमस्ते {{1}}", variable_count: 1 }, ["आशा"])).toBe("नमस्ते आशा");
  });
});

describe("previewBody", () => {
  it("shows each place a value goes as [1], [2] in order, for an SMS and for the numbered channels", () => {
    expect(previewBody({ channel: "sms", body: "Dear {#var#}, your fee is due on {#var#}. Ref {{ref}}" }, "NA-27-000123")).toBe("Dear [1], your fee is due on [2]. Ref NA-27-000123");
    expect(previewBody({ channel: "whatsapp", body: "{{2}} for {{1}}. Ref {{ref}}" }, "NA-27-000123")).toBe("[2] for [1]. Ref NA-27-000123");
    expect(previewBody({ channel: "email", body: "Hi {{1}}" }, null)).toBe("Hi [1]");
  });
  it("shows the withdraw link slot as a placeholder, since the link is made for the person at send time", () => {
    expect(previewBody({ channel: "email", body: "Hi {{1}}. Stop: {{withdraw}}" }, null)).toBe("Hi [1]. Stop: [withdraw link]");
  });
  it("leaves the reference slot as it is when the person has no reference to show", () => {
    expect(previewBody({ channel: "whatsapp", body: "Hi {{1}}. Ref {{ref}}" }, null)).toBe("Hi [1]. Ref {{ref}}");
  });
});

describe("an Aadhaar number in a value", () => {
  it("is refused whatever the template, so it is never sent to anyone and never kept in the timeline", () => {
    const n = "23456789012" + verhoeffCheckDigit("23456789012");
    expect(() => checkValues(1, [`${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)}`])).toThrow(/has_aadhaar/);
    expect(() => checkValues(1, [n])).toThrow(/has_aadhaar/);
    expect(() => checkValues(1, ["Asha"])).not.toThrow();
  });
});
