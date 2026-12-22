import { Duration, RemovalPolicy } from "aws-cdk-lib";
import * as kms from "aws-cdk-lib/aws-kms";
import * as s3 from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";
import { bucketNames, resourcePrefix, type CollegeConfig, type Environment } from "./college-config";
import { IMPORTS_PREFIX } from "./task-roles";

/** Days an object stays locked in the audit bucket. Matches the 365 day log rule (blueprint 1.1 Logs, DPDP Rule 8(3)). */
export const AUDIT_RETENTION_DAYS = 365;
/** Uploads that the scanner has not released after this long are deleted. */
export const QUARANTINE_EXPIRY_DAYS = 30;

export interface StorageProps {
  college: CollegeConfig;
  environment: Environment;
  account: string;
}

/** One KMS key per college, one erasable documents bucket, one Object Lock audit bucket. */
export class CollegeStorage extends Construct {
  readonly key: kms.Key;
  readonly documents: s3.Bucket;
  readonly audit: s3.Bucket;

  constructor(scope: Construct, id: string, props: StorageProps) {
    super(scope, id);
    const { college, environment, account } = props;
    const names = bucketNames(college.id, environment, account);

    this.key = new kms.Key(this, "Key", {
      alias: `alias/${resourcePrefix(college.id, environment)}`,
      description: `New Age ${environment} data key for ${college.id}`,
      enableKeyRotation: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const common = {
      encryption: s3.BucketEncryption.KMS,
      encryptionKey: this.key,
      bucketKeyEnabled: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      removalPolicy: RemovalPolicy.RETAIN,
    };

    // Documents must stay erasable per applicant, so no Object Lock and no versioning.
    this.documents = new s3.Bucket(this, "Documents", {
      ...common,
      bucketName: names.documents,
      versioned: false,
      lifecycleRules: [
        {
          id: "expire-unreleased-quarantine",
          prefix: "quarantine/",
          expiration: Duration.days(QUARANTINE_EXPIRY_DAYS),
          abortIncompleteMultipartUploadAfter: Duration.days(1),
        },
        // An import run closes after 24 hours. A sheet abandoned in it can hold a minor's row, so it does not stay.
        { id: "expire-abandoned-imports", prefix: IMPORTS_PREFIX, expiration: Duration.days(1) },
      ],
      // Browsers upload straight to a 60 second signed URL, from the college's own site only.
      cors: [{ allowedOrigins: [`https://${college.domain}`], allowedMethods: [s3.HttpMethods.PUT], allowedHeaders: ["content-type", "content-md5", "x-amz-*"], maxAge: 300 }],
    });

    // Compliance mode in production: nobody, not even the root user, can shorten or delete before 365 days.
    // Staging and preview use governance mode so they can be torn down.
    const retention = environment === "production"
      ? s3.ObjectLockRetention.compliance(Duration.days(AUDIT_RETENTION_DAYS))
      : s3.ObjectLockRetention.governance(Duration.days(AUDIT_RETENTION_DAYS));
    this.audit = new s3.Bucket(this, "Audit", {
      ...common,
      bucketName: names.audit,
      versioned: true,
      objectLockEnabled: true,
      objectLockDefaultRetention: retention,
    });
  }
}
