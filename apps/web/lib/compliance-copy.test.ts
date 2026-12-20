import { describe, expect, it } from "vitest";
import { AUDIT_TABLES, ccopy, cfill, clockName, complianceError, ctext, kindName, ruleName, tableName } from "./compliance-copy";

// R1-M13 slop round: the words a person reads, in both languages. The rules behind them are proven where they live; these hold the copy that was wrong.
describe("the compliance copy", () => {
  it("names the college's clock for what it is and takes the hours from the signed agreement", () => {
    expect(clockName("college", "en")).toBe("New Age tells the college");
    expect(clockName("college", "hi")).toBe("New Age कॉलेज को बताता है");
    expect(cfill(ruleName("contract", "en", 1), {})).toBe("Within 1 hours, from the signed agreement");
    expect(ruleName("contract", "hi", 2)).toBe("हस्ताक्षरित समझौते के अनुसार 2 घंटे के भीतर");
    expect(ruleName("cert_in_6h", "en")).toBe("Within 6 hours");
  });

  it("says a drill takes a list of test enquiries, in both languages", () => {
    expect(complianceError("drill_list_only", "en")).toBe("A drill takes a list of test enquiries, not every live profile.");
    expect(complianceError("drill_list_only", "hi")).toBe("अभ्यास में परीक्षण पूछताछ की सूची दें, हर सक्रिय प्रोफ़ाइल नहीं।");
    expect(ctext("hi", "drillWarn")).toBe("अभ्यास: यहाँ सूचीबद्ध हर पूछताछ को सूचना सच में जाती है। सिर्फ़ परीक्षण पूछताछ सूचीबद्ध करें।");
  });

  it("reads the people count, the day's reveals and the send result the way a person says them in Hindi", () => {
    const t = ccopy("hi");
    expect(cfill(t("whatCounts"), { n: 120, m: 14 })).toBe("120 लोग प्रभावित, इनमें 14 की उम्र 18 से कम");
    expect(t("kReveals")).toBe("आज खोले गए संपर्क");
    expect(t("kRevealsBy")).toBe("आज सबसे ज़्यादा संपर्क खोलने वाले");
    expect(cfill(t("sendTold"), { told: 2, email: 1, sms: 0, portal: 1, skipped: 0 })).toBe("इस बार 2 को बताया: 1 ईमेल से, 0 SMS से, 1 सिर्फ़ उनके पेज पर। 0 को बताया नहीं जा सका।");
    expect(cfill(t("sendWait"), { n: 3 })).toBe("3 SMS पंजीकरण के इंतज़ार में हैं।");
  });

  it("puts the send result in two separate lines: the people told, and the texts that wait", () => {
    const t = ccopy("en");
    expect(cfill(t("sendTold"), { told: 2, email: 0, sms: 0, portal: 2, skipped: 0 })).toBe("2 told this time: 0 by email, 0 by SMS, 2 on their page only. 0 could not be told.");
    expect(cfill(t("sendWait"), { n: 2 })).toBe("2 text messages wait for the SMS registration.");
  });

  it("gives the audit log's tables and alerts a name a person reads, and leaves an unknown one as it is", () => {
    expect(AUDIT_TABLES.map((x) => tableName(x, "en"))).toEqual(["Enquiries", "Contact details", "Privacy requests", "Messages sent", "Breach Register"]);
    expect(tableName("lead_contact", "hi")).toBe("संपर्क विवरण");
    expect(tableName("something_else", "en")).toBe("something_else");
    expect(kindName("breach_opened", "en")).toBe("A breach was opened");
    expect(kindName("breach_opened", "hi")).toBe("एक उल्लंघन दर्ज हुआ");
  });

  it("words the next-deadline line", () => {
    expect(cfill(ctext("en", "nextLine"), { clock: "CERT-In", when: "13 Mar, 06:00", span: "2 h" })).toBe("Next: CERT-In, due 13 Mar, 06:00, 2 h left.");
    expect(cfill(ctext("hi", "owedLine"), { list: "क, ख" })).toBe("बिना देरी के यह भी बाकी: क, ख।");
  });

  it("names both late clocks and their spans in both languages", () => {
    const line = (lang: "en" | "hi", college: string, cert: string) => {
      const item = (to: string, span: string) => cfill(ctext(lang, "lateItem"), { clock: clockName(to, lang), span });
      return cfill(ctext(lang, "lateLine"), { list: [item("college", college), item("cert_in", cert)].join("; ") });
    };
    expect(line("en", "6 h 1 min", "2 h 1 min")).toBe("Late: New Age tells the college, 6 h 1 min over; CERT-In, 2 h 1 min over.");
    expect(line("hi", "6 घंटे 1 मिनट", "2 घंटे 1 मिनट")).toBe("देर: New Age कॉलेज को बताता है, समय से 6 घंटे 1 मिनट ज़्यादा; CERT-In, समय से 2 घंटे 1 मिनट ज़्यादा।");
  });

  it("sentAfter reads as a sentence in both languages", () => {
    expect(cfill(ctext("en", "sentAfter"), { when: "13 Mar, 05:00", span: "1 h" })).toBe("13 Mar, 05:00, 1 h after it was noticed");
    expect(cfill(ctext("hi", "sentAfter"), { when: "13 Mar, 05:00", span: "1 घंटे" })).toBe("13 Mar, 05:00, पता चलने के 1 घंटे बाद");
  });
});
