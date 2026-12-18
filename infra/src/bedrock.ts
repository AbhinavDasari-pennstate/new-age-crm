import * as iam from "aws-cdk-lib/aws-iam";

// Claude Sonnet 5 through the India geographic cross-region profile. It routes only between
// Mumbai (ap-south-1) and Hyderabad (ap-south-2) (blueprint 1.1 AI model, C-9, CONFIRMED B2).
export const BEDROCK_INFERENCE_PROFILE_ID = "in.anthropic.claude-sonnet-5";
export const BEDROCK_SOURCE_REGION = "ap-south-1";
export const BEDROCK_DESTINATION_REGIONS = ["ap-south-1", "ap-south-2"] as const;
// The foundation model id carries no version suffix here. UNVERIFIED until the live smoke runs
// (infra/test/live/bedrock-smoke.int.test.ts): the wildcard tolerates a suffix such as "-v1:0".
const FOUNDATION_MODEL = "anthropic.claude-sonnet-5*";

const INVOKE = ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"];

/** Invoke permission for the India profile, and nothing else on Bedrock. */
export function bedrockInvokeStatements(account: string): iam.PolicyStatement[] {
  const profileArn = `arn:aws:bedrock:${BEDROCK_SOURCE_REGION}:${account}:inference-profile/${BEDROCK_INFERENCE_PROFILE_ID}`;
  return [
    new iam.PolicyStatement({ sid: "InvokeIndiaProfile", actions: INVOKE, resources: [profileArn] }),
    new iam.PolicyStatement({
      sid: "InvokeIndiaModelsViaProfileOnly",
      actions: INVOKE,
      resources: BEDROCK_DESTINATION_REGIONS.map((r) => `arn:aws:bedrock:${r}::foundation-model/${FOUNDATION_MODEL}`),
      conditions: { StringLike: { "bedrock:InferenceProfileArn": profileArn } },
    }),
  ];
}

/** Any Bedrock call outside the two India regions is refused, whatever else is allowed. */
export const bedrockResidencyDeny = (): iam.PolicyStatement =>
  new iam.PolicyStatement({
    sid: "DenyBedrockOutsideIndia",
    effect: iam.Effect.DENY,
    actions: ["bedrock:*"],
    resources: ["*"],
    conditions: { StringNotEquals: { "aws:RequestedRegion": [...BEDROCK_DESTINATION_REGIONS] } },
  });
