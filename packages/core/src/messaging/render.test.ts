import { describe, expect, it } from "vitest";
import { previewBody, renderBody } from "./render";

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
  it("leaves the reference slot as it is when the person has no reference to show", () => {
    expect(previewBody({ channel: "whatsapp", body: "Hi {{1}}. Ref {{ref}}" }, null)).toBe("Hi [1]. Ref {{ref}}");
  });
});
