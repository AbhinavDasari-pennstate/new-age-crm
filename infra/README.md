# Infrastructure (R1-M1)

One AWS CDK module stands up a college in Mumbai (ap-south-1) and locks down production access. Plans: `plan/blueprint.md` 1.1, 1.3, 2.1, risk 10.6; `plan/roadmap.md` R1-M1.

Nothing here has touched AWS. There is no AWS account yet, so every check that needs one is listed under "Runs only after AWS access exists" below, and each of those is skipped, never passed, until then.

## Stacks

| Stack | Count | Holds |
|---|---|---|
| `newage-platform-<env>` | one per environment | VPC (two zones, NAT, S3 gateway endpoint) and the ECR image registry |
| `newage-baseline-<account>` | one per AWS account | CloudTrail kept 365 days, the break-glass role, alarms for break-glass use and for any IAM user or access key |
| `newage-<college>-<env>` | one per college per environment | Everything in the table below |

Environments: `preview` (one shared stack on synthetic data), `staging` (production's config, separate keys), `production`.

## Per-college resource set

A college stack has exactly this set of CloudFormation resources, in every environment. `infra/test/infra-plan.test.ts` plans a fake second college with no AWS credentials and fails if the plan differs from this table.

<!-- resource-set:start -->
| CloudFormation type | Count |
|---|---|
| AWS::CloudFront::Distribution | 1 |
| AWS::EC2::SecurityGroup | 3 |
| AWS::EC2::SecurityGroupEgress | 1 |
| AWS::EC2::SecurityGroupIngress | 1 |
| AWS::ECS::Cluster | 1 |
| AWS::ECS::Service | 2 |
| AWS::ECS::TaskDefinition | 2 |
| AWS::ElasticLoadBalancingV2::Listener | 1 |
| AWS::ElasticLoadBalancingV2::ListenerRule | 1 |
| AWS::ElasticLoadBalancingV2::LoadBalancer | 1 |
| AWS::ElasticLoadBalancingV2::TargetGroup | 1 |
| AWS::IAM::Policy | 3 |
| AWS::IAM::Role | 3 |
| AWS::KMS::Alias | 1 |
| AWS::KMS::Key | 1 |
| AWS::Logs::LogGroup | 2 |
| AWS::S3::Bucket | 2 |
| AWS::S3::BucketPolicy | 2 |
| AWS::SES::ConfigurationSet | 1 |
| AWS::SES::EmailIdentity | 1 |
<!-- resource-set:end -->

In words: web and worker on ECS Fargate from one image; an internet-facing ALB that answers 403 to anything without CloudFront's secret header; CloudFront in front; a documents bucket (SSE-KMS with the college's own key, `quarantine/` and `documents/` prefixes, erasable) and a separate Object Lock bucket for audit logs; SES in ap-south-1 with DKIM; web and worker log groups kept 365 days; three roles (execution, web, worker). Only the worker may call Bedrock, only on `in.anthropic.claude-sonnet-5`, and every role has an explicit deny for Bedrock outside ap-south-1 and ap-south-2.

## Adding a college

1. Copy `infra/colleges/_example.json` to `infra/colleges/<id>.json` and fill it in. The file name is the college id.
2. Put `ORIGIN_VERIFY_SECRET_<ID>` (32 or more random characters) in the GitHub environment.
3. Merge. CI plans it, the staging deploy applies it.

Inputs a person supplies once per college, because they depend on the college's own domain: an ACM certificate in ap-south-1 for the origin hostname, optionally one in us-east-1 for the public hostname (CloudFront only reads certificates there), and the DNS records the stack prints as outputs (CloudFront name, ALB name, three SES DKIM records).
