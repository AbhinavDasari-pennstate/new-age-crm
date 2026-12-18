import { describe, expect, it } from "vitest";
import { REGION, bucketNames, originVerifyEnvName, resourcePrefix, validateCollege, type CollegeConfig } from "../src/college-config";

const good: CollegeConfig = {
  id: "fake-one",
  name: "Fake College One",
  domain: "apply.fake-one.example",
  originDomain: "origin.fake-one.example",
  albCertificateArn: "arn:aws:acm:ap-south-1:111111111111:certificate/11111111-1111-1111-1111-111111111111",
  sesDomain: "mail.fake-one.example",
};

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
