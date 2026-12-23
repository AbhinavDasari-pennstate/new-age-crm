import type { DeploymentConfig, InfraConfig } from "./app";
import type { CollegeConfig, Environment } from "./college-config";

// Two invented colleges in an invented account. Used by the tests and by `synth --example`
// so CI has a full plan to check. Nothing here is real and nothing contacts AWS.
export const EXAMPLE_ACCOUNT = "111111111111";
export const EXAMPLE_SECRET = "example-origin-verify-secret-0123456789abcdef";

export type ExampleCollege = "one" | "two";

export const exampleCollege = (n: ExampleCollege): CollegeConfig => ({
  id: `fake-${n}`,
  name: `Fake College ${n}`,
  domain: `apply.fake-${n}.example`,
  originDomain: `origin.fake-${n}.example`,
  albCertificateArn: `arn:aws:acm:ap-south-1:${EXAMPLE_ACCOUNT}:certificate/${n === "one" ? "11111111" : "22222222"}-aaaa-bbbb-cccc-dddddddddddd`,
  sesDomain: `mail.fake-${n}.example`,
  seal: n === "one" ? "FC1" : "FC2",
  nameHi: n === "one" ? "फ़ेक कॉलेज एक" : "फ़ेक कॉलेज दो",
  dpo: { name: "Fake Officer", email: `dpo@fake-${n}.example`, phone: "+91 00000 00000" },
  admissions: { phone: "+91 00000 00001", email: `admissions@fake-${n}.example` },
  turnstileSiteKey: "1x00000000000000000000AA",
  sms: { senderId: "FAKEID", templateId: "1100000000000000000", templateText: `Your Fake College ${n} code is {#var#}.`, gatewayUrl: "https://sms.fake.example/send" },
  vapidPublicKey: "A".repeat(87),
});

export function exampleConfig(environment: Environment = "production", colleges: ExampleCollege[] = ["one", "two"]): InfraConfig {
  const deployments: DeploymentConfig[] = colleges.map((n) => ({
    environment,
    college: exampleCollege(n),
    imageTag: "sha-0000000",
    originVerifySecret: EXAMPLE_SECRET,
  }));
  return {
    environments: [{ name: environment, account: EXAMPLE_ACCOUNT, breakGlassNotifyEmails: ["owner@fake.example", "dpo@fake-one.example"] }],
    deployments,
  };
}
