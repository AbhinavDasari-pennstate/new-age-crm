import { expect, it } from "vitest";
import { awsRaw } from "../../src/live/aws-cli";
import { bedrockSmoke } from "../../src/live/bedrock-smoke";
import { liveSuite } from "./gate";

// Roadmap R1-M1: a completion through in.anthropic.claude-sonnet-5 from ap-south-1, with the request
// log showing the ap-south-1 endpoint. Run it with the staging worker's role (or a role with the same
// Bedrock policy). Costs a few tokens. SKIPPED until AWS access and Bedrock model access exist.
// What this proves is the endpoint the request went to. Whether AWS served it from Mumbai or Hyderabad
// shows only in Bedrock model invocation logs, which are not enabled by this milestone.
liveSuite("Bedrock India smoke", "aws", () => {
  it("returns a completion from the ap-south-1 endpoint on the India profile", () => {
    const r = bedrockSmoke(awsRaw);
    expect(r.ok, r.lines.join("\n")).toBe(true);
  });
});
