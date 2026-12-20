import { Match, Template } from "aws-cdk-lib/assertions";
import { beforeAll, describe, expect, it } from "vitest";
import { buildInfra } from "../src/app";
import { bucketNames, validateCollege, type CollegeConfig } from "../src/college-config";
import { lintTemplate } from "../../ci/src/lint-infra";
import { exampleCollege, exampleConfig } from "../src/example-config";
import { APP_SECRET_KEYS } from "../src/service";
import { FAKE_ACCOUNT, fakeApp, fakeConfig } from "./fixtures";

// Roadmap R1-M2: logs, errors and product events stay in Mumbai for 365 days. These check the PLAN (CloudFormation from
// the CDK code) with no AWS account; nothing here has been deployed, and CloudFormation has not validated any of it.

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const stackOf = (app: ReturnType<typeof fakeApp>, name: string) => Template.fromStack(app.node.findChild(name) as never);
const resources = (t: Template, type: string): Json[] => Object.values(t.findResources(type)) as Json[];

const withGlitchtip = (): CollegeConfig => ({ ...exampleCollege("one"), errorsDomain: "errors.fake-one.example", errorsDsn: "https://fakekey0123456789@errors.fake-one.example/1" });
const glitchtipConfig = () => {
  const c = exampleConfig("production", ["one"]);
  c.deployments[0]!.college = withGlitchtip();
  return c;
};

let prod: Template;
let staging: Template;
let glitch: Template;
let baseline: Template;
beforeAll(() => {
  const app = fakeApp(fakeConfig("production", ["one"]));
  prod = stackOf(app, "newage-fake-one-production");
  baseline = stackOf(app, `newage-baseline-${FAKE_ACCOUNT}`);
  staging = stackOf(fakeApp(fakeConfig("staging", ["one"])), "newage-fake-one-staging");
  glitch = stackOf(buildInfra(glitchtipConfig()), "newage-fake-one-production");
});

describe("the log archive", () => {
  it("is a private bucket under the college key that expires its objects after exactly 365 days", () => {
    const archive = resources(prod, "AWS::S3::Bucket").find((b) => b.Properties.BucketName === bucketNames("fake-one", "production", FAKE_ACCOUNT).logs) as Json;
    expect(archive).toBeDefined();
    expect(archive.Properties.BucketEncryption.ServerSideEncryptionConfiguration[0].ServerSideEncryptionByDefault.SSEAlgorithm).toBe("aws:kms");
    expect(archive.Properties.PublicAccessBlockConfiguration).toEqual({ BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true });
    expect(archive.DeletionPolicy).toBe("Retain");
    const rules = archive.Properties.LifecycleConfiguration.Rules as Json[];
    expect(rules.filter((r) => r.Status === "Enabled" && r.ExpirationInDays !== undefined).map((r) => [r.Prefix, r.ExpirationInDays])).toEqual([[undefined, 365]]);
    expect(archive.Properties.Tags).toContainEqual({ Key: "newage:purpose", Value: "log-archive" });
  });

  it("is the same in staging, and its name fits the S3 limit for the longest college id", () => {
    expect(resources(staging, "AWS::S3::Bucket").some((b) => String(b.Properties.BucketName).includes("-logs-"))).toBe(true);
    for (const env of ["preview", "staging", "production"] as const) expect(bucketNames("x".repeat(20), env, FAKE_ACCOUNT).logs.length).toBeLessThanOrEqual(63);
  });

  it("is filled by one Firehose stream that writes gzip files to it under the college key", () => {
    const streams = resources(prod, "AWS::KinesisFirehose::DeliveryStream");
    expect(streams).toHaveLength(1);
    const s = streams[0]!.Properties;
    expect(s.DeliveryStreamType).toBe("DirectPut");
    expect(s.DeliveryStreamEncryptionConfigurationInput.KeyType).toBe("CUSTOMER_MANAGED_CMK");
    const d = s.ExtendedS3DestinationConfiguration;
    expect(d.CompressionFormat).toBe("GZIP");
    expect(JSON.stringify(d.BucketARN)).toContain("LogArchive");
    expect(d.EncryptionConfiguration.KMSEncryptionConfig).toBeDefined();
    expect(d.Prefix).toMatch(/^logs\//);
  });

  it("gives the delivery stream's own logs a 365 day group, and no group in the stack keeps less", () => {
    const groups = resources(prod, "AWS::Logs::LogGroup");
    expect(groups).toHaveLength(3);
    for (const g of groups) expect(g.Properties.RetentionInDays).toBe(365);
    expect(groups.map((g) => g.Properties.LogGroupName).sort()).toEqual(["/newage/newage-fake-one-production/firehose", "/newage/newage-fake-one-production/web", "/newage/newage-fake-one-production/worker"]);
  });
});

const streamId = (t: Template): string => Object.keys(t.findResources("AWS::KinesisFirehose::DeliveryStream"))[0]!;

describe("what is archived", () => {
  it("sends every line of the web and worker log groups to the stream, and nothing else", () => {
    const filters = resources(prod, "AWS::Logs::SubscriptionFilter");
    expect(filters).toHaveLength(2);
    for (const f of filters) {
      expect(f.Properties.FilterPattern).toBe("");
      expect(f.Properties.DestinationArn).toEqual({ "Fn::GetAtt": [streamId(prod), "Arn"] });
    }
    expect(filters.map((f) => JSON.stringify(f.Properties.LogGroupName)).sort().map((s) => (s.includes("Web") ? "web" : "worker"))).toEqual(["web", "worker"]);
  });

  it("lets CloudWatch Logs put records on that one stream and nothing wider", () => {
    const stmts = resources(prod, "AWS::IAM::Policy").flatMap((p) => p.Properties.PolicyDocument.Statement as Json[]);
    const put = stmts.find((s) => [s.Action].flat().includes("firehose:PutRecordBatch")) as Json;
    expect(put).toBeDefined();
    expect(put.Resource).toEqual({ "Fn::GetAtt": [streamId(prod), "Arn"] });
    for (const s of stmts.filter((x) => x.Effect === "Allow")) expect(JSON.stringify(s.Action), JSON.stringify(s)).not.toMatch(/firehose:\*|"\*"/);
  });
});

describe("on-call", () => {
  it("counts error lines in the web and worker logs and alarms into the account's alert topic", () => {
    const filters = resources(prod, "AWS::Logs::MetricFilter").filter((f) => f.Properties.MetricTransformations[0].MetricName === "newage-fake-one-production-ErrorLines");
    expect(filters).toHaveLength(2);
    for (const f of filters) {
      expect(f.Properties.FilterPattern).toBe('{ $.level = "error" }');
      expect(f.Properties.MetricTransformations[0]).toMatchObject({ MetricNamespace: "NewAge/Logs", MetricName: "newage-fake-one-production-ErrorLines", MetricValue: "1" });
    }
    prod.hasResourceProperties("AWS::CloudWatch::Alarm", {
      MetricName: "newage-fake-one-production-ErrorLines",
      Namespace: "NewAge/Logs",
      Statistic: "Sum",
      ComparisonOperator: "GreaterThanOrEqualToThreshold",
      TreatMissingData: "notBreaching",
      AlarmActions: [`arn:aws:sns:ap-south-1:${FAKE_ACCOUNT}:newage-alerts`],
    });
  });

  it("counts every audit alert line in the web and worker logs and alarms within a minute into the same topic (R1-M13)", () => {
    const filters = resources(prod, "AWS::Logs::MetricFilter").filter((f) => f.Properties.MetricTransformations[0].MetricName === "newage-fake-one-production-AuditAlerts");
    expect(filters).toHaveLength(2);
    for (const f of filters) {
      expect(f.Properties.FilterPattern).toBe('{ $.event = "audit.alert" }');
      expect(f.Properties.MetricTransformations[0]).toMatchObject({ MetricNamespace: "NewAge/Logs", MetricValue: "1" });
    }
    prod.hasResourceProperties("AWS::CloudWatch::Alarm", {
      MetricName: "newage-fake-one-production-AuditAlerts",
      Namespace: "NewAge/Logs",
      Statistic: "Sum",
      Period: 60,
      Threshold: 1,
      EvaluationPeriods: 1,
      ComparisonOperator: "GreaterThanOrEqualToThreshold",
      TreatMissingData: "notBreaching",
      AlarmActions: [`arn:aws:sns:ap-south-1:${FAKE_ACCOUNT}:newage-alerts`],
    });
  });

  it("does not count a rehearsal: the drill line is another event", () => {
    for (const f of resources(prod, "AWS::Logs::MetricFilter")) expect(f.Properties.FilterPattern).not.toContain("audit.drill");
  });

  it("finds that topic by its fixed name, which the account baseline gives it", () => {
    baseline.hasResourceProperties("AWS::SNS::Topic", { TopicName: "newage-alerts" });
  });
});

describe("the log drain token", () => {
  it("is one more key of the app secret, so a task cannot start without it", () => {
    expect(APP_SECRET_KEYS).toContain("LOG_DRAIN_TOKEN");
    const web = resources(prod, "AWS::ECS::TaskDefinition").find((t) => JSON.stringify(t).includes('"web"')) as Json;
    const secrets = (web.Properties.ContainerDefinitions[0].Secrets as Json[]).map((s) => s.Name);
    expect(secrets).toContain("LOG_DRAIN_TOKEN");
  });

  it("is never a plain environment value", () => {
    for (const t of resources(prod, "AWS::ECS::TaskDefinition")) {
      for (const c of t.Properties.ContainerDefinitions as Json[]) expect((c.Environment as Json[]).map((e) => e.Name)).not.toContain("LOG_DRAIN_TOKEN");
    }
  });

  it("gives both services the release and environment their logs and errors are tagged with", () => {
    for (const t of resources(prod, "AWS::ECS::TaskDefinition")) {
      const env = Object.fromEntries((t.Properties.ContainerDefinitions[0].Environment as Json[]).map((e) => [e.Name, e.Value]));
      expect(env.RELEASE).toBe("sha-0000000");
      expect(env.NEWAGE_ENV).toBe("production");
      expect(env.COLLEGE_ID).toBe("fake-one");
      expect(env.GLITCHTIP_DSN).toBeUndefined();
    }
  });
});

describe("analytics for the pilot (decision L21: none)", () => {
  it("tells both services analytics are off, with no address and no key", () => {
    const tasks = resources(prod, "AWS::ECS::TaskDefinition");
    expect(tasks.length).toBeGreaterThan(0);
    for (const t of tasks) {
      const env = Object.fromEntries((t.Properties.ContainerDefinitions[0].Environment as Json[]).map((e) => [e.Name, e.Value]));
      expect(env.ANALYTICS_PROVIDER).toBe("none");
      expect(env.ANALYTICS_URL).toBeUndefined();
      expect(env.ANALYTICS_KEY).toBeUndefined();
    }
  });

  it("deploys no analytics service, whichever the college later chooses", () => {
    for (const stack of [prod, glitch]) {
      const template = stack.toJSON() as { Resources: Record<string, { Type: string }> };
      // No resource is named for one, no ECS service or task runs one, and the only trace of analytics is the setting that says none.
      expect(Object.keys(template.Resources).filter((id) => /umami|posthog|analytics/i.test(id))).toEqual([]);
      const ecs = Object.entries(template.Resources).filter(([, r]) => r.Type === "AWS::ECS::Service" || r.Type === "AWS::ECS::TaskDefinition");
      expect(JSON.stringify(ecs).replace(/"ANALYTICS_PROVIDER"/g, "")).not.toMatch(/umami|posthog|analytics/i);
    }
  });
});

describe("GlitchTip, when the college has an errors domain", () => {
  it("is absent without one: no database, no extra service", () => {
    expect(resources(prod, "AWS::RDS::DBInstance")).toEqual([]);
    expect(resources(prod, "AWS::ECS::Service")).toHaveLength(2);
  });

  it("validates the errors domain and the DSN that points at it", () => {
    expect(validateCollege(withGlitchtip())).toEqual([]);
    const base = exampleCollege("one");
    expect(validateCollege({ ...base, errorsDomain: "errors.fake-one.example" })).toEqual([]);
    expect(validateCollege({ ...base, errorsDomain: base.domain })).not.toEqual([]);
    expect(validateCollege({ ...base, errorsDomain: "https://errors.fake-one.example" })).not.toEqual([]);
    expect(validateCollege({ ...withGlitchtip(), errorsDsn: "http://k@errors.fake-one.example/1" })).not.toEqual([]);
    expect(validateCollege({ ...withGlitchtip(), errorsDsn: "https://k@elsewhere.example/1" })).not.toEqual([]);
    expect(validateCollege({ ...withGlitchtip(), errorsDsn: "https://k@o1.ingest.sentry.io/1" })).not.toEqual([]);
    expect(validateCollege({ ...base, errorsDsn: "https://k@errors.fake-one.example/1" })).not.toEqual([]);
  });

  it("runs on Fargate with its own encrypted, private database and a 365 day event life", () => {
    expect(resources(glitch, "AWS::ECS::Service")).toHaveLength(3);
    const db = resources(glitch, "AWS::RDS::DBInstance");
    expect(db).toHaveLength(1);
    expect(db[0]!.Properties).toMatchObject({ Engine: "postgres", StorageEncrypted: true, PubliclyAccessible: false, DeletionProtection: true });
    expect(JSON.stringify(db[0]!.Properties.KmsKeyId)).toContain("Key");
    const task = resources(glitch, "AWS::ECS::TaskDefinition").find((t) => JSON.stringify(t).includes("glitchtip/glitchtip")) as Json;
    const env = Object.fromEntries((task.Properties.ContainerDefinitions[0].Environment as Json[]).map((e) => [e.Name, e.Value]));
    expect(env).toMatchObject({ GLITCHTIP_MAX_EVENT_LIFE_DAYS: "365", ENABLE_USER_REGISTRATION: "false", ENABLE_ORGANIZATION_CREATION: "false", GLITCHTIP_DOMAIN: "https://errors.fake-one.example" });
    const secrets = (task.Properties.ContainerDefinitions[0].Secrets as Json[]).map((s) => s.Name);
    expect(secrets).toEqual(expect.arrayContaining(["SECRET_KEY", "DATABASE_PASSWORD"]));
    expect(JSON.stringify(task.Properties.ContainerDefinitions[0].Environment)).not.toMatch(/PASSWORD|SECRET_KEY/);
  });

  it("is reached only by its own host name on the load balancer, and the app's rule is untouched", () => {
    glitch.hasResourceProperties("AWS::ElasticLoadBalancingV2::ListenerRule", { Conditions: [Match.objectLike({ Field: "host-header", HostHeaderConfig: { Values: ["errors.fake-one.example"] } })] });
    glitch.hasResourceProperties("AWS::ElasticLoadBalancingV2::ListenerRule", { Conditions: [Match.objectLike({ Field: "http-header", HttpHeaderConfig: Match.objectLike({ HttpHeaderName: "x-origin-verify" }) })] });
    const listeners = resources(glitch, "AWS::ElasticLoadBalancingV2::Listener");
    expect(listeners).toHaveLength(1);
    expect(listeners[0]!.Properties.DefaultActions[0].Type).toBe("fixed-response");
  });

  it("tells the app and the browser where to send errors", () => {
    for (const t of resources(glitch, "AWS::ECS::TaskDefinition").filter((x) => JSON.stringify(x).includes('"web"') || JSON.stringify(x).includes('"worker"'))) {
      const env = Object.fromEntries((t.Properties.ContainerDefinitions[0].Environment as Json[]).map((e) => [e.Name, e.Value]));
      expect(env.GLITCHTIP_DSN).toBe("https://fakekey0123456789@errors.fake-one.example/1");
    }
  });

  it("passes the infrastructure lint: no public bucket, no wildcard action, nothing under 365 days", () => {
    expect(lintTemplate("glitchtip-stack", glitch.toJSON())).toEqual([]);
    expect(lintTemplate("plain-stack", prod.toJSON())).toEqual([]);
  });

  it("keeps its own logs 365 days", () => {
    const groups = resources(glitch, "AWS::Logs::LogGroup");
    for (const g of groups) expect(g.Properties.RetentionInDays).toBe(365);
    expect(groups.map((g) => g.Properties.LogGroupName)).toContain("/newage/newage-fake-one-production/glitchtip");
  });
});
