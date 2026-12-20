import { Duration, RemovalPolicy, Tags } from "aws-cdk-lib";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cwActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as iam from "aws-cdk-lib/aws-iam";
import * as firehose from "aws-cdk-lib/aws-kinesisfirehose";
import * as logs from "aws-cdk-lib/aws-logs";
import * as logsDestinations from "aws-cdk-lib/aws-logs-destinations";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as sns from "aws-cdk-lib/aws-sns";
import { Construct } from "constructs";
import { bucketNames, REGION, resourcePrefix, type CollegeConfig, type Environment } from "./college-config";
import type { CollegeStorage } from "./storage";

/** Days a log file stays in the archive bucket. Matches the 365 day log group rule (blueprint 1.1 Logs; CERT-In 180 days, DPDP Rule 8(3) one year). */
export const LOG_ARCHIVE_DAYS = 365;
/** The account-wide alert topic the baseline stack creates. Found by this fixed name so the college stack needs no cross-stack export. */
export const ALERTS_TOPIC_NAME = "newage-alerts";
export const alertsTopicArn = (account: string): string => `arn:aws:sns:${REGION}:${account}:${ALERTS_TOPIC_NAME}`;
export const LOG_ARCHIVE_TAG = { key: "newage:purpose", value: "log-archive" } as const;
/** Error lines in five minutes that page someone. A first guess, tuned against real traffic after the first staging run. */
export const ERROR_LINES_ALARM_THRESHOLD = 5;

export interface ObservabilityProps {
  college: CollegeConfig;
  environment: Environment;
  account: string;
  storage: CollegeStorage;
  /** The groups the app's own lines and the Supabase log drain land in. Both are archived and watched. */
  appLogGroups: logs.ILogGroup[];
}

/**
 * What keeps a college's logs for the year and tells someone when they fill with errors: every line of the web and worker
 * log groups (the collector for the Supabase log drain writes to the web group) goes to an S3 archive under the college key,
 * and error lines are counted into an alarm that notifies the account's alert topic.
 */
export class CollegeObservability extends Construct {
  readonly archive: s3.Bucket;

  constructor(scope: Construct, id: string, props: ObservabilityProps) {
    super(scope, id);
    const { college, environment, account, storage, appLogGroups } = props;
    const prefix = resourcePrefix(college.id, environment);

    this.archive = new s3.Bucket(this, "LogArchive", {
      bucketName: bucketNames(college.id, environment, account).logs,
      encryption: s3.BucketEncryption.KMS,
      encryptionKey: storage.key,
      bucketKeyEnabled: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      removalPolicy: RemovalPolicy.RETAIN,
      lifecycleRules: [{ id: "expire-after-365-days", expiration: Duration.days(LOG_ARCHIVE_DAYS), abortIncompleteMultipartUploadAfter: Duration.days(1) }],
    });
    // The lint reads this tag from the synthesized template and holds the bucket to the 365 day rule (ci/src/lint-infra.ts).
    Tags.of(this.archive).add(LOG_ARCHIVE_TAG.key, LOG_ARCHIVE_TAG.value);

    // The delivery stream's own diagnostics: kept as long as everything else.
    const deliveryLogs = new logs.LogGroup(this, "FirehoseLogs", { logGroupName: `/newage/${prefix}/firehose`, retention: logs.RetentionDays.ONE_YEAR, removalPolicy: RemovalPolicy.RETAIN });
    const stream = new firehose.DeliveryStream(this, "LogStream", {
      deliveryStreamName: `${prefix}-logs`,
      encryption: firehose.StreamEncryption.customerManagedKey(storage.key),
      destination: new firehose.S3Bucket(this.archive, {
        compression: firehose.Compression.GZIP,
        dataOutputPrefix: "logs/!{timestamp:yyyy/MM/dd}/",
        errorOutputPrefix: "errors/!{firehose:error-output-type}/!{timestamp:yyyy/MM/dd}/",
        bufferingInterval: Duration.minutes(5),
        encryptionKey: storage.key,
        loggingConfig: new firehose.EnableLogging(deliveryLogs),
      }),
    });

    // One role for both subscription filters: CloudWatch Logs assumes it to put records on this one stream.
    const logsToStream = new iam.Role(this, "LogsToStream", { assumedBy: new iam.ServicePrincipal("logs.amazonaws.com") });
    const alerts = sns.Topic.fromTopicArn(this, "Alerts", alertsTopicArn(account));
    const metricName = `${prefix}-ErrorLines`;
    const alertMetricName = `${prefix}-AuditAlerts`;
    appLogGroups.forEach((group, i) => {
      new logs.SubscriptionFilter(this, `Archive${i}`, { logGroup: group, destination: new logsDestinations.FirehoseDestination(stream, { role: logsToStream }), filterPattern: logs.FilterPattern.allEvents() });
      new logs.MetricFilter(this, `ErrorLines${i}`, {
        logGroup: group,
        metricNamespace: "NewAge/Logs",
        metricName,
        filterPattern: logs.FilterPattern.stringValue("$.level", "=", "error"),
        metricValue: "1",
      });
      // The worker writes one `audit.alert` line for each alert row the audit log wrote (a broken chain, a reveal limit, a flood of refused access, an
      // opened incident, a break-glass session). A rehearsal is logged as `audit.drill` and is not counted.
      new logs.MetricFilter(this, `AuditAlerts${i}`, {
        logGroup: group,
        metricNamespace: "NewAge/Logs",
        metricName: alertMetricName,
        filterPattern: logs.FilterPattern.stringValue("$.event", "=", "audit.alert"),
        metricValue: "1",
      });
    });
    const alarm = new cloudwatch.Alarm(this, "ErrorLinesAlarm", {
      metric: new cloudwatch.Metric({ namespace: "NewAge/Logs", metricName, statistic: "Sum", period: Duration.minutes(5) }),
      threshold: ERROR_LINES_ALARM_THRESHOLD,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: `${college.id} ${environment}: error lines in the web and worker logs. Open GlitchTip, then the matching line in CloudWatch (infra/runbooks/observability.md).`,
    });
    alarm.addAlarmAction(new cwActions.SnsAction(alerts));
    // One alert row is enough, and the watch runs every minute, so someone is told within a few minutes of it (roadmap R1-M13 on-call alerting).
    const auditAlarm = new cloudwatch.Alarm(this, "AuditAlertsAlarm", {
      metric: new cloudwatch.Metric({ namespace: "NewAge/Logs", metricName: alertMetricName, statistic: "Sum", period: Duration.minutes(1) }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: `${college.id} ${environment}: the audit log wrote an alert (broken chain, reveal limit, refused-access flood, an opened breach, a break-glass session). Open Audit Log, filter by action alert (infra/runbooks/observability.md).`,
    });
    auditAlarm.addAlarmAction(new cwActions.SnsAction(alerts));
  }
}
