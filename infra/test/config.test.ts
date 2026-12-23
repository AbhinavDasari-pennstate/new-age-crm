import { describe, expect, it } from "vitest";
import { REGION, bucketNames, originVerifyEnvName, resourcePrefix, validateCollege, type CollegeConfig } from "../src/college-config";
import { fakeApp, fakeConfig } from "./fixtures";

const good: CollegeConfig = {
  id: "fake-one",
  name: "Fake College One",
  domain: "apply.fake-one.example",
  originDomain: "origin.fake-one.example",
  albCertificateArn: "arn:aws:acm:ap-south-1:111111111111:certificate/11111111-1111-1111-1111-111111111111",
  sesDomain: "mail.fake-one.example",
  seal: "FC1",
  dpo: { name: "Fake Officer", email: "dpo@fake-one.example" },
  turnstileSiteKey: "1x00000000000000000000AA",
};

const sms = { senderId: "FAKEID", templateId: "1100000000000000000", templateText: "Your code is {#var#}.", gatewayUrl: "https://sms.fake.example/send" };
// The type does not stop a JSON file from leaving a field out or giving a wrong one.
const bad = (patch: Record<string, unknown>) => validateCollege({ ...good, ...patch } as CollegeConfig).join("; ");

describe("validateCollege", () => {
  it("accepts a complete college", () => {
    expect(validateCollege(good)).toEqual([]);
  });

  it("rejects ids that would break bucket names or be ambiguous", () => {
    for (const id of ["", "A", "Has Space", "UPPER", "-lead", "trail-", "x".repeat(21), "under_score"]) {
      expect(validateCollege({ ...good, id }), id).not.toEqual([]);
    }
  });

  it("rejects an ALB certificate that is not an ap-south-1 ACM certificate", () => {
    expect(validateCollege({ ...good, albCertificateArn: "arn:aws:acm:us-east-1:111111111111:certificate/x" })).not.toEqual([]);
    expect(validateCollege({ ...good, albCertificateArn: "not-an-arn" })).not.toEqual([]);
  });

  it("requires a CloudFront certificate from us-east-1 when one is given", () => {
    const cf = "arn:aws:acm:ap-south-1:111111111111:certificate/22222222-2222-2222-2222-222222222222";
    expect(validateCollege({ ...good, cloudFrontCertificateArn: cf })).not.toEqual([]);
    expect(validateCollege({ ...good, cloudFrontCertificateArn: cf.replace("ap-south-1", "us-east-1") })).toEqual([]);
  });

  it("rejects hostnames with a scheme, path or uppercase", () => {
    expect(validateCollege({ ...good, domain: "https://apply.fake-one.example" })).not.toEqual([]);
    expect(validateCollege({ ...good, originDomain: "origin.fake-one.example/x" })).not.toEqual([]);
    expect(validateCollege({ ...good, sesDomain: "Mail.Fake-One.example" })).not.toEqual([]);
  });

  it("rejects an origin domain equal to the public domain", () => {
    expect(validateCollege({ ...good, originDomain: good.domain })).not.toEqual([]);
  });
});

describe("validateCollege: what the app is told about the college", () => {
  it("accepts every optional field together", () => {
    expect(validateCollege({ ...good, nameHi: "फ़ेक कॉलेज", admissions: { phone: "+91 00000 00000", email: "a@fake.example" }, sms, vapidPublicKey: "A".repeat(87) }, "production")).toEqual([]);
  });

  it("needs a seal of 1 to 4 characters", () => {
    for (const seal of [undefined, "", "  ", "ABCDE", 4]) expect(bad({ seal }), String(seal)).toMatch(/seal/);
    for (const seal of ["A", "ABCD"]) expect(bad({ seal })).toBe("");
  });

  it("refuses an empty Hindi name", () => {
    expect(bad({ nameHi: " " })).toMatch(/nameHi/);
  });

  it("needs a data protection officer with a name and an email or a phone", () => {
    expect(bad({ dpo: undefined })).toMatch(/dpo\.name/);
    expect(bad({ dpo: { email: "x@fake.example" } })).toMatch(/dpo\.name/);
    expect(bad({ dpo: { name: "A", email: "" } })).toMatch(/dpo needs an email or a phone/);
    expect(bad({ dpo: { name: "A", phone: "1" } })).toBe("");
  });

  it("refuses an empty admissions phone or email", () => {
    expect(bad({ admissions: { phone: "" } })).toMatch(/admissions\.phone/);
    expect(bad({ admissions: { email: " " } })).toMatch(/admissions\.email/);
    expect(bad({ admissions: {} })).toBe("");
  });

  it("needs a Turnstile site key", () => {
    expect(bad({ turnstileSiteKey: undefined })).toMatch(/turnstileSiteKey/);
  });

  it("takes all four SMS settings or none, and names the one at fault", () => {
    for (const field of ["senderId", "templateId", "templateText", "gatewayUrl"]) expect(bad({ sms: { ...sms, [field]: undefined } }), field).toContain(`sms.${field}`);
    for (const templateText of ["no slot", "{#var#} and {#var#}"]) expect(bad({ sms: { ...sms, templateText } })).toMatch(/sms\.templateText/);
    for (const gatewayUrl of ["http://sms.fake.example", "sms.fake.example"]) expect(bad({ sms: { ...sms, gatewayUrl } })).toMatch(/sms\.gatewayUrl/);
  });

  it("lets staging and preview wait for DLT registration, and refuses production without it", () => {
    expect(validateCollege(good)).toEqual([]);
    expect(validateCollege(good, "staging")).toEqual([]);
    expect(validateCollege(good, "preview")).toEqual([]);
    expect(validateCollege(good, "production").join("; ")).toMatch(/production needs sms/);
    const plan = (environment: "staging" | "production") => {
      const config = fakeConfig(environment, ["one"]);
      delete config.deployments[0]!.college.sms;
      return fakeApp(config);
    };
    expect(() => plan("staging")).not.toThrow();
    expect(() => plan("production")).toThrow(/production needs sms/);
  });

  it("takes a VAPID public key of 87 base64url characters only", () => {
    for (const vapidPublicKey of ["", "A".repeat(86), "A".repeat(86) + "=", "A".repeat(88)]) expect(bad({ vapidPublicKey }), vapidPublicKey).toMatch(/vapidPublicKey/);
  });
});

describe("naming", () => {
  it("keeps every bucket name within the 63 character S3 limit for the longest id", () => {
    const longest = "x".repeat(20);
    for (const env of ["preview", "staging", "production"] as const) {
      const names = bucketNames(longest, env, "123456789012");
      for (const n of Object.values(names)) expect(n.length, n).toBeLessThanOrEqual(63);
    }
  });

  it("separates colleges and environments", () => {
    expect(resourcePrefix("a", "staging")).not.toBe(resourcePrefix("a", "production"));
    expect(resourcePrefix("a", "staging")).not.toBe(resourcePrefix("b", "staging"));
    expect(bucketNames("a", "staging", "123456789012").documents).not.toBe(bucketNames("b", "staging", "123456789012").documents);
  });

  it("names the origin verification variable after the college", () => {
    expect(originVerifyEnvName("fake-one")).toBe("ORIGIN_VERIFY_SECRET_FAKE_ONE");
  });

  it("pins the region to Mumbai", () => {
    expect(REGION).toBe("ap-south-1");
  });
});
