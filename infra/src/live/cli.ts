import { pathToFileURL } from "node:url";
import { aws, awsRaw } from "./aws-cli";
import { checkNoIamUsers, checkRetention, type CheckResult } from "./account-checks";
import { bedrockSmoke } from "./bedrock-smoke";

// Usage: tsx src/live/cli.ts account | bedrock
// Run only against a real account, by a person or by the live-checks workflow.
export function print(title: string, r: CheckResult): number {
  console.log(`${r.ok ? "OK  " : "FAIL"} ${title}`);
  for (const l of r.lines) console.log(`     ${l}`);
  return r.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const which = process.argv[2];
  if (which === "account") {
    process.exit(print("zero IAM users", checkNoIamUsers(aws)) + print("365 day retention", checkRetention(aws)) > 0 ? 1 : 0);
  } else if (which === "bedrock") {
    const r = bedrockSmoke(awsRaw);
    process.exit(print("Bedrock India smoke", r));
  } else {
    console.error("usage: tsx src/live/cli.ts account | bedrock");
    process.exit(2);
  }
}
