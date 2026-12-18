import { expect, it } from "vitest";
import { checkNoIamUsers, checkRetention } from "../../src/live/account-checks";
import { aws } from "../../src/live/aws-cli";
import { liveSuite } from "./gate";

// Roadmap R1-M1 script check: zero IAM users in the production account; CloudTrail and log retention
// report 365 days. Runs against the account the AWS credentials point at. SKIPPED until AWS access exists.
liveSuite("account checks on the real account", "aws", () => {
  it("has zero IAM users and no root access key", () => {
    const r = checkNoIamUsers(aws);
    expect(r.ok, r.lines.join("\n")).toBe(true);
  });
  it("keeps CloudTrail and every /newage/ log group 365 days", () => {
    const r = checkRetention(aws);
    expect(r.ok, r.lines.join("\n")).toBe(true);
  });
});
