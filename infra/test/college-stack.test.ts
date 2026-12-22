import { Match, Template } from "aws-cdk-lib/assertions";
import { beforeAll, describe, expect, it } from "vitest";
import { fakeApp, fakeConfig, FAKE_ACCOUNT } from "./fixtures";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const stackOf = (app: ReturnType<typeof fakeApp>, name: string) => Template.fromStack(app.node.findChild(name) as never);
let prod: Template;
let staging: Template;

beforeAll(() => {
  prod = stackOf(fakeApp(fakeConfig("production", ["one"])), "newage-fake-one-production");
  staging = stackOf(fakeApp(fakeConfig("staging", ["one"])), "newage-fake-one-staging");
});

const allStatements = (t: Template): Json[] =>
  Object.values(t.findResources("AWS::IAM::Policy")).flatMap((r) => (r as Json).Properties.PolicyDocument.Statement as Json[]);
const policyOf = (t: Template, rolePrefix: string): Json[] => {
  const policies = Object.values(t.findResources("AWS::IAM::Policy")) as Json[];
  const mine = policies.find((p) => JSON.stringify(p.Properties.Roles).includes(rolePrefix));
  if (!mine) throw new Error(`no policy for ${rolePrefix}`);
  return mine.Properties.PolicyDocument.Statement as Json[];
};
const asArray = (v: unknown) => (Array.isArray(v) ? v : [v]);

describe("storage", () => {
  it("encrypts all three buckets (documents, audit, log archive) with the college key and blocks all public access", () => {
    for (const t of [prod, staging]) {
      const buckets = Object.values(t.findResources("AWS::S3::Bucket")) as Json[];
      expect(buckets).toHaveLength(3);
      for (const b of buckets) {
        expect(b.Properties.BucketEncryption.ServerSideEncryptionConfiguration[0].ServerSideEncryptionByDefault.SSEAlgorithm).toBe("aws:kms");
        expect(b.Properties.PublicAccessBlockConfiguration).toEqual({ BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true });
        expect(b.DeletionPolicy).toBe("Retain");
      }
    }
  });

  it("rotates the college key and keeps it when the stack is deleted", () => {
    prod.hasResourceProperties("AWS::KMS::Key", { EnableKeyRotation: true });
    expect(Object.values(prod.findResources("AWS::KMS::Key"))[0]).toMatchObject({ DeletionPolicy: "Retain" });
    prod.hasResourceProperties("AWS::KMS::Alias", { AliasName: "alias/newage-fake-one-production" });
  });

  it("refuses plain HTTP on all three buckets", () => {
    const policies = Object.values(prod.findResources("AWS::S3::BucketPolicy")) as Json[];
    expect(policies).toHaveLength(3);
    for (const p of policies) expect(JSON.stringify(p)).toContain('"aws:SecureTransport":"false"');
  });

  it("locks the audit bucket for 365 days, in compliance mode only in production", () => {
    prod.hasResourceProperties("AWS::S3::Bucket", {
      ObjectLockEnabled: true,
      ObjectLockConfiguration: { ObjectLockEnabled: "Enabled", Rule: { DefaultRetention: { Mode: "COMPLIANCE", Days: 365 } } },
      VersioningConfiguration: { Status: "Enabled" },
    });
    staging.hasResourceProperties("AWS::S3::Bucket", { ObjectLockConfiguration: { Rule: { DefaultRetention: { Mode: "GOVERNANCE", Days: 365 } } } });
  });

  it("keeps the documents bucket erasable: no Object Lock, no versioning, quarantine expiry", () => {
    prod.hasResourceProperties("AWS::S3::Bucket", {
      BucketName: `newage-fake-one-production-docs-${FAKE_ACCOUNT}`,
      LifecycleConfiguration: {
        Rules: [
          Match.objectLike({ Prefix: "quarantine/", ExpirationInDays: 30, Status: "Enabled" }),
          // An upload nobody checked can hold a minor's row. The run closes after 24 hours, and the sheet goes with it.
          Match.objectLike({ Prefix: "imports/", ExpirationInDays: 1, Status: "Enabled" }),
        ],
      },
    });
    const docs = (Object.values(prod.findResources("AWS::S3::Bucket")) as Json[]).find((b) => b.Properties.BucketName.includes("-docs-"));
    expect(docs?.Properties.ObjectLockEnabled).toBeUndefined();
    expect(docs?.Properties.VersioningConfiguration).toBeUndefined();
  });

  it("lets browsers upload only from the college's own site", () => {
    prod.hasResourceProperties("AWS::S3::Bucket", { CorsConfiguration: { CorsRules: [Match.objectLike({ AllowedOrigins: ["https://apply.fake-one.example"], AllowedMethods: ["PUT"] })] } });
  });
});

describe("access", () => {
  it("gives the web role signing rights on prefixes only, and no Bedrock", () => {
    const stmts = policyOf(prod, "WebTaskRole");
    const text = JSON.stringify(stmts);
    expect(text).not.toContain("bedrock:Invoke");
    expect(text).not.toContain("ses:");
    const put = stmts.find((s) => s.Sid === "SignUploadsToQuarantine") as Json;
    expect(JSON.stringify(put.Resource)).toContain("/quarantine/*");
    const get = stmts.find((s) => s.Sid === "SignDownloadsOfReleasedDocuments") as Json;
    expect(JSON.stringify(get.Resource)).toContain("/documents/*");
  });

  it("lets the web role read, write and delete import sheets, and delete nothing else", () => {
    for (const t of [prod, staging]) {
      const stmts = policyOf(t, "WebTaskRole");
      const sheets = stmts.find((s) => s.Sid === "HoldImportSheets") as Json;
      expect(sheets.Action).toEqual(["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]);
      expect(asArray(sheets.Resource)).toHaveLength(1);
      expect(JSON.stringify(sheets.Resource)).toContain("/imports/*");
      expect(stmts.filter((s) => JSON.stringify(s.Action).includes("s3:DeleteObject"))).toEqual([sheets]);
      // S3 answers 403, not 404, for a missing key to a caller that may not list, and the import flow reads "missing" as such.
      const list = stmts.filter((s) => JSON.stringify(s.Action).includes("s3:ListBucket"));
      expect(list.map((s) => [s.Sid, s.Action])).toEqual([["SayWhenASheetIsGone", "s3:ListBucket"]]);
      expect(JSON.stringify(list[0]?.Resource)).toMatch(/^\{"Fn::GetAtt":\["StorageDocuments[0-9A-F]+","Arn"\]\}$/);
    }
  });

  it("lets the web role see the parts of an upload but never read the file, and the worker end an upload", () => {
    for (const t of [prod, staging]) {
      const web = policyOf(t, "WebTaskRole");
      const parts = web.find((s) => s.Sid === "SeePartsOfAnUpload") as Json;
      expect(parts.Action).toBe("s3:ListMultipartUploadParts");
      expect(JSON.stringify(parts.Resource)).toContain("/quarantine/*");
      for (const s of web.filter((x) => JSON.stringify(x.Action).includes("s3:GetObject"))) expect(JSON.stringify(s.Resource)).not.toContain("quarantine");
      const worker = policyOf(t, "WorkerTaskRole");
      const end = worker.find((s) => s.Sid === "EndUnfinishedUploads") as Json;
      expect(end.Action).toBe("s3:AbortMultipartUpload");
      expect(JSON.stringify(end.Resource)).toContain("/quarantine/*");
      const find = worker.find((s) => s.Sid === "FindUnfinishedUploads") as Json;
      expect(find.Action).toBe("s3:ListBucketMultipartUploads");
      expect(JSON.stringify(find.Resource)).toMatch(/^\{"Fn::GetAtt":\["StorageDocuments[0-9A-F]+","Arn"\]\}$/);
    }
  });

  it("lets the worker find the newest audit object and read its lock, and no more", () => {
    for (const t of [prod, staging]) {
      const stmts = policyOf(t, "WorkerTaskRole");
      const read = stmts.find((s) => s.Sid === "ReadAuditArchiveBack") as Json;
      expect(read.Action).toEqual(["s3:GetObject", "s3:GetObjectRetention"]);
      expect(JSON.stringify(read.Resource)).toMatch(/StorageAudit[0-9A-F]+.*"\/\*"/);
      const list = stmts.find((s) => s.Sid === "ListAuditArchive") as Json;
      expect(list.Action).toBe("s3:ListBucket");
      expect(JSON.stringify(list.Resource)).toMatch(/^\{"Fn::GetAtt":\["StorageAudit[0-9A-F]+","Arn"\]\}$/);
    }
  });

  it("lets only the worker invoke Bedrock, only on the India profile", () => {
    const stmts = policyOf(prod, "WorkerTaskRole");
    const profile = stmts.find((s) => s.Sid === "InvokeIndiaProfile") as Json;
    expect(JSON.stringify(profile.Resource)).toContain(`arn:aws:bedrock:ap-south-1:${FAKE_ACCOUNT}:inference-profile/in.anthropic.claude-sonnet-5`);
    const models = stmts.find((s) => s.Sid === "InvokeIndiaModelsViaProfileOnly") as Json;
    expect(asArray(models.Resource)).toEqual(["arn:aws:bedrock:ap-south-1::foundation-model/anthropic.claude-sonnet-5*", "arn:aws:bedrock:ap-south-2::foundation-model/anthropic.claude-sonnet-5*"]);
    expect(models.Condition.StringLike["bedrock:InferenceProfileArn"]).toContain("in.anthropic.claude-sonnet-5");
    // No wildcard Bedrock allow anywhere in the stack.
    for (const s of allStatements(prod)) {
      if (s.Effect === "Allow") expect(JSON.stringify(s.Action)).not.toMatch(/bedrock:\*|"\*"/);
    }
  });

  it("denies Bedrock outside Mumbai and Hyderabad on both task roles", () => {
    for (const role of ["WebTaskRole", "WorkerTaskRole"]) {
      const deny = policyOf(prod, role).find((s) => s.Sid === "DenyBedrockOutsideIndia") as Json;
      expect(deny.Effect).toBe("Deny");
      expect(deny.Condition.StringNotEquals["aws:RequestedRegion"]).toEqual(["ap-south-1", "ap-south-2"]);
    }
  });

  it("gives nobody delete or retention rights on the audit bucket", () => {
    const text = JSON.stringify(allStatements(prod).filter((s) => JSON.stringify(s.Resource).includes("Audit")));
    expect(text).toContain("s3:PutObject");
    expect(text).not.toMatch(/s3:DeleteObject|s3:PutObjectRetention|BypassGovernanceRetention|s3:\*/);
  });

  it("creates no IAM user, access key or login profile", () => {
    for (const type of ["AWS::IAM::User", "AWS::IAM::AccessKey", "AWS::IAM::UserToGroupAddition"]) expect(Object.keys(prod.findResources(type))).toEqual([]);
  });
});

describe("service and edge", () => {
  it("gives web and worker the same public URL and session secret for withdrawal links", () => {
    for (const Name of ["web", "worker"]) {
      prod.hasResourceProperties("AWS::ECS::TaskDefinition", {
        ContainerDefinitions: Match.arrayWith([Match.objectLike({
          Name,
          Environment: Match.arrayWith([{ Name: "APP_URL", Value: "https://apply.fake-one.example" }]),
          Secrets: Match.arrayWith([Match.objectLike({ Name: "SESSION_SECRET" })]),
        })]),
      });
    }
  });

  it("tells web and worker which environment and college they are on staging and production only", () => {
    const envOf = (t: Template, name: string): Record<string, unknown> => {
      const containers = (Object.values(t.findResources("AWS::ECS::TaskDefinition")) as Json[]).flatMap((d) => d.Properties.ContainerDefinitions as Json[]);
      const c = containers.find((x) => x.Name === name) as Json;
      return Object.fromEntries((c.Environment as Json[]).map((e) => [e.Name, e.Value]));
    };
    const preview = stackOf(fakeApp(fakeConfig("preview", ["one"])), "newage-fake-one-preview");
    for (const name of ["web", "worker"]) {
      expect(envOf(prod, name)).toMatchObject({ APP_ENV: "production", COLLEGE_SLUG: "fake-one", AWS_REGION: "ap-south-1" });
      expect(envOf(staging, name)).toMatchObject({ APP_ENV: "staging", COLLEGE_SLUG: "fake-one", AWS_REGION: "ap-south-1" });
      // APP_ENV has no "preview": left unset, a preview refuses contact data instead of guessing.
      expect(Object.keys(envOf(preview, name))).not.toContain("APP_ENV");
      expect(Object.keys(envOf(preview, name))).not.toContain("COLLEGE_SLUG");
    }
  });

  it("keeps web, worker and log delivery logs for 365 days", () => {
    const groups = Object.values(prod.findResources("AWS::Logs::LogGroup")) as Json[];
    expect(groups).toHaveLength(3);
    for (const g of groups) expect(g.Properties.RetentionInDays).toBe(365);
  });

  it("runs web and worker on Fargate in private subnets without public addresses", () => {
    const services = Object.values(prod.findResources("AWS::ECS::Service")) as Json[];
    expect(services).toHaveLength(2);
    for (const s of services) {
      expect(s.Properties.LaunchType).toBe("FARGATE");
      expect(s.Properties.NetworkConfiguration.AwsvpcConfiguration.AssignPublicIp).toBe("DISABLED");
    }
  });

  it("answers 403 on the ALB unless CloudFront's secret header is present, and serves HTTPS only", () => {
    prod.hasResourceProperties("AWS::ElasticLoadBalancingV2::Listener", { Port: 443, Protocol: "HTTPS", DefaultActions: [Match.objectLike({ Type: "fixed-response", FixedResponseConfig: Match.objectLike({ StatusCode: "403" }) })] });
    prod.hasResourceProperties("AWS::ElasticLoadBalancingV2::ListenerRule", { Conditions: [Match.objectLike({ Field: "http-header", HttpHeaderConfig: Match.objectLike({ HttpHeaderName: "x-origin-verify" }) })] });
    const listeners = Object.values(prod.findResources("AWS::ElasticLoadBalancingV2::Listener")) as Json[];
    expect(listeners.every((l) => l.Properties.Port === 443)).toBe(true);
  });

  it("caches only static and public asset paths; HTML and /api go to the origin every time", () => {
    const dist = (Object.values(prod.findResources("AWS::CloudFront::Distribution")) as Json[])[0]?.Properties.DistributionConfig as Json;
    const CACHING_DISABLED = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad";
    const CACHING_OPTIMIZED = "658327ea-f89d-4fab-a63d-7e88639e58f6";
    expect(dist.DefaultCacheBehavior.CachePolicyId).toBe(CACHING_DISABLED);
    const byPath = Object.fromEntries((dist.CacheBehaviors as Json[]).map((b) => [b.PathPattern, b.CachePolicyId]));
    expect(byPath).toEqual({
      "/api/*": CACHING_DISABLED,
      "/_next/static/*": CACHING_OPTIMIZED,
      "/icons/*": CACHING_OPTIMIZED,
      "/images/*": CACHING_OPTIMIZED,
      "/fonts/*": CACHING_OPTIMIZED,
    });
    for (const b of [dist.DefaultCacheBehavior, ...dist.CacheBehaviors] as Json[]) expect(b.ViewerProtocolPolicy).toBe("redirect-to-https");
    const origin = (dist.Origins as Json[])[0] as Json;
    expect(origin.CustomOriginConfig.OriginProtocolPolicy).toBe("https-only");
    expect(origin.OriginCustomHeaders).toEqual([{ HeaderName: "x-origin-verify", HeaderValue: expect.stringMatching(/^.{32,}$/) }]);
  });

  it("never forwards the viewer's Host header to the origin, whose certificate covers only the origin domain", () => {
    const ALL_VIEWER = "216adef6-5c7f-47e4-b989-5492eafa07d3";
    const ALL_VIEWER_EXCEPT_HOST_HEADER = "b689b0a8-53d0-40ab-baf2-68738e2966ac";
    for (const t of [prod, staging]) {
      const dist = (Object.values(t.findResources("AWS::CloudFront::Distribution")) as Json[])[0]?.Properties.DistributionConfig as Json;
      const behaviors = [dist.DefaultCacheBehavior, ...dist.CacheBehaviors] as Json[];
      for (const b of behaviors) expect(b.OriginRequestPolicyId, b.PathPattern ?? "default").not.toBe(ALL_VIEWER);
      const uncached = behaviors.filter((b) => b.PathPattern === undefined || b.PathPattern === "/api/*");
      expect(uncached).toHaveLength(2);
      for (const b of uncached) expect(b.OriginRequestPolicyId, b.PathPattern ?? "default").toBe(ALL_VIEWER_EXCEPT_HOST_HEADER);
    }
  });

  it("refuses a short origin secret", () => {
    const config = fakeConfig("production", ["one"]);
    (config.deployments[0] as Json).originVerifySecret = "too-short";
    expect(() => fakeApp(config)).toThrow(/at least 32 characters/);
  });

  it("sends mail from ap-south-1 with DKIM and required TLS", () => {
    prod.hasResourceProperties("AWS::SES::EmailIdentity", { EmailIdentity: "mail.fake-one.example", DkimAttributes: { SigningEnabled: true } });
    prod.hasResourceProperties("AWS::SES::ConfigurationSet", { DeliveryOptions: { TlsPolicy: "REQUIRE" } });
  });
});
