import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Template } from "aws-cdk-lib/assertions";
import { beforeAll, describe, expect, it } from "vitest";
import {
  admissionsContact, baseConfig, cryptoConfig, dpoContact, enquiryConfig, importStoreConfig, otpConfig, smsHookConfig, vapidPublicKey,
} from "../../apps/web/lib/config";
import { auditShipper } from "../../apps/worker/src/audit-ship";
import { messagingMode } from "../../packages/core/src/messaging/runtime";
import { paymentsMode } from "../../packages/core/src/payments/runtime";
import { appSecretKeys } from "../src/app-secrets";
import { ENVIRONMENTS, type CollegeConfig, type Environment } from "../src/college-config";
import { exampleCollege, exampleConfig } from "../src/example-config";
import { fakeApp } from "./fixtures";

// The drift test: the stack must give the web app and the worker every setting their code reads. Plan only; nothing runs on AWS.

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Service = "web" | "worker";
type Container = { plain: Record<string, unknown>; secrets: string[] };

// The example college, with an error tracker too, so GLITCHTIP_DSN is covered.
const college: CollegeConfig = { ...exampleCollege("one"), errorsDomain: "errors.fake-one.example", errorsDsn: "https://fakekey0123456789@errors.fake-one.example/1" };

/** Names the code reads and the stack leaves unset, each on purpose. */
const NOT_GIVEN: Record<string, string> = {
  TURNSTILE_VERIFY_URL: "tests only",
  TURNSTILE_SCRIPT_URL: "tests only",
  IMPORT_STORE_DIR: "dev and test only",
  DOCUMENT_STORE_DIR: "dev and test only",
  PROSPECTUS_DIR: "there is no folder in the image yet",
  DIGILOCKER_BASE_URL: "no partner approval",
  DIGILOCKER_CLIENT_ID: "no partner approval",
  ANALYTICS_URL: "analytics is off",
  ANALYTICS_KEY: "analytics is off",
  GLITCHTIP_PUBLIC_DSN: "falls back to GLITCHTIP_DSN",
  TRACES: "tuning, has a default",
  TRACE_SAMPLE_RATIO: "tuning, has a default",
  MESSAGING_WEBHOOK_SECRET: "only once a messaging provider is chosen",
  PAYMENT_GATEWAY_URL: "dev and test only",
  RAZORPAY_KEY_ID: "no merchant account yet",
  RAZORPAY_KEY_SECRET: "no merchant account yet",
  RAZORPAY_WEBHOOK_SECRET: "no merchant account yet",
  NEXT_RUNTIME: "Next sets it",
};

function containersOf(environment: Environment, c: CollegeConfig): Record<Service, Container> {
  const config = exampleConfig(environment, ["one"]);
  config.deployments[0]!.college = c;
  const template = Template.fromStack(fakeApp(config).node.findChild(`newage-${c.id}-${environment}`) as never);
  const all = (Object.values(template.findResources("AWS::ECS::TaskDefinition")) as Json[]).flatMap((d) => d.Properties.ContainerDefinitions as Json[]);
  const of = (name: Service): Container => {
    const found = all.find((x) => x.Name === name) as Json;
    return {
      plain: Object.fromEntries((found.Environment as Json[]).map((e) => [e.Name, e.Value])),
      secrets: (found.Secrets as Json[]).map((s) => s.Name as string),
    };
  };
  return { web: of("web"), worker: of("worker") };
}

/** The environment a container would start with: plain values from the template, made-up ones where AWS would fill them in. */
function processEnv(c: Container): Record<string, string> {
  return {
    ...Object.fromEntries(Object.entries(c.plain).map(([k, v]) => [k, typeof v === "string" ? v : `made-up-${k.toLowerCase()}`])),
    ...Object.fromEntries(c.secrets.map((k) => [k, k === "SUPABASE_URL" ? "https://fake.supabase.example" : randomBytes(32).toString("base64")])),
  };
}

const templates = {} as Record<"staging" | "production", Record<Service, Container>>;
beforeAll(() => {
  for (const environment of ["staging", "production"] as const) templates[environment] = containersOf(environment, college);
});

describe.each(["staging", "production"] as const)("the settings on %s, read by the app's own code", (environment) => {
  it("is enough for every reader in the web app", async () => {
    const env = processEnv(templates[environment].web);
    expect(baseConfig(env)).toMatchObject({ appUrl: "https://apply.fake-one.example", trustedHops: 1 });
    expect(otpConfig(env).turnstileSiteKey).toBe(college.turnstileSiteKey);
    expect(smsHookConfig(env)).toMatchObject(college.sms!);
    expect(cryptoConfig(env)).toMatchObject({ appEnv: environment, college: "fake-one", localRoot: undefined });
    expect(enquiryConfig(env)).toMatchObject({ collegeSlug: "fake-one", blindIndexWrapped: env.BLIND_INDEX_KEY_WRAPPED });
    expect(importStoreConfig(env)).toEqual({ s3: true });
    expect(dpoContact(env)).toEqual(college.dpo);
    expect(admissionsContact(env)).toEqual(college.admissions);
    expect(vapidPublicKey(env)).toBe(college.vapidPublicKey);
    // Named at run time: the infra type check does not read the web app's JSX.
    const portal = "../../apps/web/lib/portal";
    const { college: shown } = (await import(portal)) as { college: (e: typeof env, lang: "en" | "hi") => { name: string; seal: string } };
    expect(shown(env, "en")).toEqual({ name: college.name, seal: college.seal });
    expect(shown(env, "hi").name).toBe(college.nameHi);
  });

  it("is enough for the worker", async () => {
    const env = processEnv(templates[environment].worker);
    expect(await auditShipper(env)).toMatchObject({ mode: environment === "production" ? "COMPLIANCE" : "GOVERNANCE" });
    expect(messagingMode(env)).toBe("none");
    expect(paymentsMode(env)).toBe("none");
  });

  it("holds what the messaging runtime lists, in both services", () => {
    for (const service of ["web", "worker"] as const) {
      const env = processEnv(templates[environment][service]);
      for (const name of ["APP_ENV", "COLLEGE_SLUG", "BLIND_INDEX_KEY_WRAPPED", "SESSION_SECRET", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "AWS_REGION", "APP_URL"]) {
        expect(env[name], `${service} ${name}`).toBeTruthy();
      }
      expect(env.MESSAGING_PROVIDER).toBe("none");
      expect(env.PAYMENT_GATEWAY).toBe("none");
    }
  });

  it("references exactly the secret keys the deploy check asks for", () => {
    const keys = appSecretKeys(college, environment);
    expect(templates[environment].web.secrets).toEqual(keys.web);
    expect(templates[environment].worker.secrets).toEqual(keys.worker);
  });
});

// Every way the code reads a setting by name today.
const READS = [
  /\b(?:env|e)\??\.([A-Z][A-Z0-9_]+)\b/g,
  /\benv\[\s*["']([A-Z][A-Z0-9_]+)["']/g,
  /\b(?:need|opt)\(\s*(?:e\s*,\s*)?["']([A-Z][A-Z0-9_]+)["']/g,
];
function namesIn(source: string): string[] {
  const found = READS.flatMap((re) => [...source.matchAll(re)].map((m) => m[1]!));
  for (const call of source.matchAll(/\bawsSettings\(\s*[\w.]+\s*,([^)]*)\)/g)) found.push(...[...call[1]!.matchAll(/["']([A-Z][A-Z0-9_]+)["']/g)].map((m) => m[1]!));
  return [...new Set(found)];
}

const root = fileURLToPath(new URL("../../", import.meta.url));
const SKIP = new Set(["node_modules", ".next", "fixtures", "e2e", "scripts", "test"]);
function sources(dir: string): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((n) => {
    if (n.isDirectory()) return SKIP.has(n.name) ? [] : sources(`${dir}/${n.name}`);
    return /\.tsx?$/.test(n.name) && !/\.(test|config|d)\.tsx?$/.test(n.name) ? [`${dir}/${n.name}`] : [];
  });
}
const readIn = (dir: string): Map<string, string> =>
  new Map(sources(dir).flatMap((file) => namesIn(readFileSync(join(root, file), "utf8")).map((name) => [name, file] as const)));

describe("every setting the code reads is given to the service that reads it", () => {
  it("finds each way of reading one", () => {
    const sample = `process.env.ONE; env.TWO?.trim(); e.THREE; env?.FOUR; process.env["FIVE"];
      r.need("SIX"); r.opt("SEVEN"); need(e, "EIGHT", missing);
      awsSettings(env, "NINE", "TEN"); e.message; other.NOT_THIS;`;
    expect(namesIn(sample).sort()).toEqual(["EIGHT", "FIVE", "FOUR", "NINE", "ONE", "SEVEN", "SIX", "TEN", "THREE", "TWO"]);
  });

  const given = (service: Service): Set<string> =>
    new Set(Object.values(templates).flatMap((t) => [...Object.keys(t[service].plain), ...t[service].secrets]));
  const unset = (dir: string, has: Set<string>): string[] => {
    const read = readIn(dir);
    expect(read.size, dir).toBeGreaterThan(3);
    // On both environments: a name one of them leaves out is caught by the readers above.
    return [...read].filter(([name]) => !has.has(name) && !(name in NOT_GIVEN)).map(([name, file]) => `${name} (read in ${file})`);
  };

  it("in the web app", () => {
    expect(unset("apps/web", given("web"))).toEqual([]);
  });
  it("in the worker", () => {
    expect(unset("apps/worker/src", given("worker"))).toEqual([]);
  });
  it("in the core package, by at least one of the two", () => {
    expect(unset("packages/core/src", new Set([...given("web"), ...given("worker")]))).toEqual([]);
  });
});

describe("secrets", () => {
  it("are never a plain environment value in any template", () => {
    const secretNames = new Set(ENVIRONMENTS.flatMap((e) => Object.values(appSecretKeys(college, e)).flat()));
    for (const environment of ENVIRONMENTS) {
      for (const container of Object.values(containersOf(environment, college))) {
        expect(Object.keys(container.plain).filter((n) => secretNames.has(n))).toEqual([]);
      }
    }
  });
});
