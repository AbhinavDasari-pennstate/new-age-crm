import { Duration, RemovalPolicy, Stack, Tags, type StackProps } from "aws-cdk-lib";
import * as cloudtrail from "aws-cdk-lib/aws-cloudtrail";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cwActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as iam from "aws-cdk-lib/aws-iam";
import * as kms from "aws-cdk-lib/aws-kms";
import * as logs from "aws-cdk-lib/aws-logs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as sns from "aws-cdk-lib/aws-sns";
import * as subs from "aws-cdk-lib/aws-sns-subscriptions";
import type { Construct } from "constructs";
import { REGION } from "./college-config";
import { ALERTS_TOPIC_NAME, LOG_ARCHIVE_TAG } from "./observability";

export const TRAIL_RETENTION_DAYS = 365;
export const BREAK_GLASS_ROLE_NAME = "newage-break-glass";
export const BREAK_GLASS_LOG_GROUP = "/newage/break-glass";
export const TRAIL_LOG_GROUP = "/newage/cloudtrail";
export const BREAK_GLASS_SESSION_PREFIX = "BG-";
/** The sealed IAM Identity Center permission set the break-glass person signs in with. Created by hand once (runbook). */
export const BREAK_GLASS_PERMISSION_SET = "NewAgeBreakGlass";
export const BREAK_GLASS_MAX_HOURS = 4; // blueprint 1.3: a time box of at most 4 hours

export interface BaselineStackProps extends StackProps {
  account: string;
  /** Abhinav and the college's DPO. Each gets every break-glass and IAM user alert. */
  notifyEmails: string[];
}

/**
 * Once per AWS account: CloudTrail kept 365 days, the break-glass role, and alarms for the two things that
 * must never happen quietly: someone assumes the break-glass role, or an IAM user or access key is created.
 * (SSO roles only, no IAM users: blueprint 1.3.)
 */
export class BaselineStack extends Stack {
  readonly breakGlassRole: iam.Role;

  constructor(scope: Construct, id: string, props: BaselineStackProps) {
    super(scope, id, { ...props, env: { account: props.account, region: REGION } });
    if (props.notifyEmails.length < 2) throw new Error("notifyEmails needs at least two addresses: the owner and the college DPO (the two-person rule)");

    const trailKey = new kms.Key(this, "TrailKey", { enableKeyRotation: true, removalPolicy: RemovalPolicy.RETAIN, description: "CloudTrail log encryption" });
    const trailBucket = new s3.Bucket(this, "TrailBucket", {
      encryption: s3.BucketEncryption.KMS,
      encryptionKey: trailKey,
      bucketKeyEnabled: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      removalPolicy: RemovalPolicy.RETAIN,
      lifecycleRules: [{ id: "expire-after-365-days", expiration: Duration.days(TRAIL_RETENTION_DAYS) }],
    });
    Tags.of(trailBucket).add(LOG_ARCHIVE_TAG.key, LOG_ARCHIVE_TAG.value);
    const trailLogs = new logs.LogGroup(this, "TrailLogs", { logGroupName: TRAIL_LOG_GROUP, retention: logs.RetentionDays.ONE_YEAR, removalPolicy: RemovalPolicy.RETAIN });
    new cloudtrail.Trail(this, "Trail", {
      bucket: trailBucket,
      encryptionKey: trailKey,
      isMultiRegionTrail: true,
      includeGlobalServiceEvents: true,
      enableFileValidation: true,
      sendToCloudWatchLogs: true,
      cloudWatchLogGroup: trailLogs,
    });

    const breakGlassLog = new logs.LogGroup(this, "BreakGlassLog", { logGroupName: BREAK_GLASS_LOG_GROUP, retention: logs.RetentionDays.ONE_YEAR, removalPolicy: RemovalPolicy.RETAIN });

    this.breakGlassRole = new iam.Role(this, "BreakGlassRole", {
      roleName: BREAK_GLASS_ROLE_NAME,
      description: "Sealed emergency access. Two named people, a written reason, at most 4 hours. See infra/runbooks/break-glass.md",
      maxSessionDuration: Duration.hours(BREAK_GLASS_MAX_HOURS),
      // Only the sealed SSO permission set may assume it, and only with a session name that carries the ticket (BG-...).
      assumedBy: new iam.PrincipalWithConditions(new iam.AccountRootPrincipal(), {
        ArnLike: { "aws:PrincipalArn": `arn:aws:iam::${props.account}:role/aws-reserved/sso.amazonaws.com/*/AWSReservedSSO_${BREAK_GLASS_PERMISSION_SET}_*` },
        StringLike: { "sts:RoleSessionName": `${BREAK_GLASS_SESSION_PREFIX}*` },
      }),
      managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName("AdministratorAccess")],
    });
    // Emergency access must not be able to cover its tracks or create a standing way in.
    this.breakGlassRole.addToPolicy(new iam.PolicyStatement({
      sid: "CannotTamperWithEvidenceOrCreateStandingAccess",
      effect: iam.Effect.DENY,
      actions: [
        "cloudtrail:StopLogging", "cloudtrail:DeleteTrail", "cloudtrail:UpdateTrail", "cloudtrail:PutEventSelectors",
        "s3:BypassGovernanceRetention", "s3:PutBucketObjectLockConfiguration", "s3:PutObjectRetention", "s3:PutObjectLegalHold",
        "logs:DeleteLogGroup", "logs:DeleteLogStream", "logs:PutRetentionPolicy", "logs:DeleteRetentionPolicy",
        "kms:ScheduleKeyDeletion", "kms:DisableKey",
        "iam:CreateUser", "iam:CreateAccessKey", "iam:CreateLoginProfile",
      ],
      resources: ["*"],
    }));
    breakGlassLog.grantWrite(this.breakGlassRole);

    // A fixed name, so a college stack finds this topic without a cross-stack export (observability.ts). The topic carries the
    // break-glass and IAM user alerts and each college's error-rate alarm: one on-call list, two named people at least.
    const alerts = new sns.Topic(this, "Alerts", { topicName: ALERTS_TOPIC_NAME, displayName: "New Age alerts: break-glass, IAM users and error rates" });
    for (const email of props.notifyEmails) alerts.addSubscription(new subs.EmailSubscription(email));

    const alarmOn = (id: string, pattern: logs.IFilterPattern, description: string) => {
      const metric = new logs.MetricFilter(this, `${id}Filter`, {
        logGroup: trailLogs,
        metricNamespace: "NewAge/Security",
        metricName: id,
        filterPattern: pattern,
        metricValue: "1",
      });
      const alarm = new cloudwatch.Alarm(this, `${id}Alarm`, {
        metric: metric.metric({ statistic: "Sum", period: Duration.minutes(1) }),
        threshold: 1,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        alarmDescription: description,
      });
      alarm.addAlarmAction(new cwActions.SnsAction(alerts));
    };
    alarmOn("BreakGlassAssumed", logs.FilterPattern.all(
      logs.FilterPattern.stringValue("$.eventName", "=", "AssumeRole"),
      logs.FilterPattern.stringValue("$.requestParameters.roleArn", "=", `arn:aws:iam::${props.account}:role/${BREAK_GLASS_ROLE_NAME}`),
    ), "The break-glass role was assumed. Confirm the written reason and the second person.");
    alarmOn("IamUserOrKeyCreated", logs.FilterPattern.any(
      logs.FilterPattern.stringValue("$.eventName", "=", "CreateUser"),
      logs.FilterPattern.stringValue("$.eventName", "=", "CreateAccessKey"),
      logs.FilterPattern.stringValue("$.eventName", "=", "CreateLoginProfile"),
    ), "An IAM user or access key was created. Production allows SSO roles only.");
  }
}
