import * as iam from "aws-cdk-lib/aws-iam";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import { Construct } from "constructs";
import { bedrockInvokeStatements, bedrockResidencyDeny } from "./bedrock";
import type { CollegeMail } from "./mail";
import type { CollegeStorage } from "./storage";

export const QUARANTINE_PREFIX = "quarantine/";
export const DOCUMENTS_PREFIX = "documents/";

export interface TaskRoleProps {
  account: string;
  storage: CollegeStorage;
  mail: CollegeMail;
  appSecret: secretsmanager.ISecret;
}

/**
 * Least privilege per service. The web service signs upload and download links and nothing else.
 * Only the worker moves and erases documents, writes the audit bucket, sends email and calls Bedrock.
 */
export function createTaskRoles(scope: Construct, props: TaskRoleProps) {
  const { storage, mail, account, appSecret } = props;
  const ecsTasks = new iam.ServicePrincipal("ecs-tasks.amazonaws.com");

  const execution = new iam.Role(scope, "ExecutionRole", {
    assumedBy: ecsTasks,
    managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName("service-role/AmazonECSTaskExecutionRolePolicy")],
  });
  appSecret.grantRead(execution);

  const web = new iam.Role(scope, "WebTaskRole", { assumedBy: ecsTasks });
  web.addToPolicy(new iam.PolicyStatement({ sid: "SignUploadsToQuarantine", actions: ["s3:PutObject"], resources: [storage.documents.arnForObjects(`${QUARANTINE_PREFIX}*`)] }));
  web.addToPolicy(new iam.PolicyStatement({ sid: "SignDownloadsOfReleasedDocuments", actions: ["s3:GetObject"], resources: [storage.documents.arnForObjects(`${DOCUMENTS_PREFIX}*`)] }));
  web.addToPolicy(new iam.PolicyStatement({ sid: "UseCollegeKey", actions: ["kms:Decrypt", "kms:GenerateDataKey", "kms:DescribeKey"], resources: [storage.key.keyArn] }));
  web.addToPolicy(bedrockResidencyDeny());

  const worker = new iam.Role(scope, "WorkerTaskRole", { assumedBy: ecsTasks });
  worker.addToPolicy(new iam.PolicyStatement({ sid: "ScanQuarantine", actions: ["s3:GetObject", "s3:DeleteObject"], resources: [storage.documents.arnForObjects(`${QUARANTINE_PREFIX}*`)] }));
  worker.addToPolicy(new iam.PolicyStatement({ sid: "ReleaseAndEraseDocuments", actions: ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"], resources: [storage.documents.arnForObjects(`${DOCUMENTS_PREFIX}*`)] }));
  worker.addToPolicy(new iam.PolicyStatement({ sid: "WriteAuditArchive", actions: ["s3:PutObject"], resources: [storage.audit.arnForObjects("*")] }));
  worker.addToPolicy(new iam.PolicyStatement({ sid: "ListOwnBuckets", actions: ["s3:ListBucket"], resources: [storage.documents.bucketArn] }));
  worker.addToPolicy(new iam.PolicyStatement({ sid: "UseCollegeKey", actions: ["kms:Decrypt", "kms:GenerateDataKey", "kms:Encrypt", "kms:DescribeKey"], resources: [storage.key.keyArn] }));
  worker.addToPolicy(new iam.PolicyStatement({
    sid: "SendCollegeEmail",
    actions: ["ses:SendEmail", "ses:SendRawEmail"],
    resources: [mail.identity.emailIdentityArn, `arn:aws:ses:${mail.configurationSet.stack.region}:${account}:configuration-set/${mail.configurationSet.configurationSetName}`],
  }));
  for (const s of bedrockInvokeStatements(account)) worker.addToPolicy(s);
  worker.addToPolicy(bedrockResidencyDeny());

  return { execution, web, worker };
}
