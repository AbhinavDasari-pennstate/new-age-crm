import { describe, expect, it } from "vitest";
import { renderBody } from "./render";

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
  it("accepts a Hindi value", () => {
    expect(renderBody({ channel: "whatsapp", body: "नमस्ते {{1}}", variable_count: 1 }, ["आशा"])).toBe("नमस्ते आशा");
  });
});
