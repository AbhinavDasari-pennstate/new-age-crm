import * as iam from "aws-cdk-lib/aws-iam";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import { Construct } from "constructs";
import { bedrockInvokeStatements, bedrockResidencyDeny } from "./bedrock";
import type { CollegeMail } from "./mail";
import type { CollegeStorage } from "./storage";

export const QUARANTINE_PREFIX = "quarantine/";
export const DOCUMENTS_PREFIX = "documents/";
/** Where an import sheet waits (packages/core/src/imports/flow.ts). */
export const IMPORTS_PREFIX = "imports/";

export interface TaskRoleProps {
  account: string;
  storage: CollegeStorage;
  mail: CollegeMail;
  appSecret: secretsmanager.ISecret;
}

/**
 * Least privilege per service. The web service signs upload and download links and holds import sheets while they are imported.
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
  // Which parts of an interrupted upload arrived, so the browser carries on from there. Not the file itself.
  web.addToPolicy(new iam.PolicyStatement({ sid: "SeePartsOfAnUpload", actions: ["s3:ListMultipartUploadParts"], resources: [storage.documents.arnForObjects(`${QUARANTINE_PREFIX}*`)] }));
  // The import runs in the web process: the sheet goes in, is read back and is deleted at the end of the run.
  web.addToPolicy(new iam.PolicyStatement({ sid: "HoldImportSheets", actions: ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"], resources: [storage.documents.arnForObjects(`${IMPORTS_PREFIX}*`)] }));
  // S3 answers 403 instead of 404 for a missing key to a caller that may not list the bucket. No prefix condition: a GetObject
  // carries none, so it would never match and the 403 would stay.
  web.addToPolicy(new iam.PolicyStatement({ sid: "SayWhenASheetIsGone", actions: ["s3:ListBucket"], resources: [storage.documents.bucketArn] }));
  web.addToPolicy(new iam.PolicyStatement({ sid: "UseCollegeKey", actions: ["kms:Decrypt", "kms:GenerateDataKey", "kms:DescribeKey"], resources: [storage.key.keyArn] }));
  web.addToPolicy(bedrockResidencyDeny());

  const worker = new iam.Role(scope, "WorkerTaskRole", { assumedBy: ecsTasks });
  worker.addToPolicy(new iam.PolicyStatement({ sid: "ScanQuarantine", actions: ["s3:GetObject", "s3:DeleteObject"], resources: [storage.documents.arnForObjects(`${QUARANTINE_PREFIX}*`)] }));
  // An erased document takes its unfinished uploads with it, so a link already handed out writes nothing.
  worker.addToPolicy(new iam.PolicyStatement({ sid: "FindUnfinishedUploads", actions: ["s3:ListBucketMultipartUploads"], resources: [storage.documents.bucketArn] }));
  worker.addToPolicy(new iam.PolicyStatement({ sid: "EndUnfinishedUploads", actions: ["s3:AbortMultipartUpload"], resources: [storage.documents.arnForObjects(`${QUARANTINE_PREFIX}*`)] }));
  worker.addToPolicy(new iam.PolicyStatement({ sid: "ReleaseAndEraseDocuments", actions: ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"], resources: [storage.documents.arnForObjects(`${DOCUMENTS_PREFIX}*`)] }));
  worker.addToPolicy(new iam.PolicyStatement({ sid: "WriteAuditArchive", actions: ["s3:PutObject"], resources: [storage.audit.arnForObjects("*")] }));
  // The shipper starts from the newest object in the bucket and proves each new one is locked. It can read and list there, never
  // delete and never set a retention: the bucket's own default does that (storage.ts).
  worker.addToPolicy(new iam.PolicyStatement({ sid: "ReadAuditArchiveBack", actions: ["s3:GetObject", "s3:GetObjectRetention"], resources: [storage.audit.arnForObjects("*")] }));
  worker.addToPolicy(new iam.PolicyStatement({ sid: "ListAuditArchive", actions: ["s3:ListBucket"], resources: [storage.audit.bucketArn] }));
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
