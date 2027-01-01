import { Duration, RemovalPolicy } from "aws-cdk-lib";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as elbv2 from "aws-cdk-lib/aws-elasticloadbalancingv2";
import * as logs from "aws-cdk-lib/aws-logs";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import { Construct } from "constructs";
import { appSecretKeys } from "./app-secrets";
import { BEDROCK_INFERENCE_PROFILE_ID } from "./bedrock";
import { REGION, resourcePrefix, type CollegeConfig, type Environment } from "./college-config";
import type { CollegeMail } from "./mail";
import type { CollegeStorage } from "./storage";
import { createTaskRoles, DOCUMENTS_PREFIX, QUARANTINE_PREFIX } from "./task-roles";

export const WEB_PORT = 3000;
export const HEALTH_PATH = "/api/health";
export const ORIGIN_VERIFY_HEADER = "x-origin-verify";
/** CloudFront caches only these. Everything else, HTML and /api included, goes to the origin every time. */
export const CACHED_PATHS = ["/_next/static/*", "/icons/*", "/images/*", "/fonts/*"] as const;
export const LOG_RETENTION = logs.RetentionDays.ONE_YEAR; // 365 days
export { APP_SECRET_KEYS } from "./app-secrets";
export const appSecretName = (collegeId: string, env: Environment) => `newage/${collegeId}/${env}/app`;

const SIZING: Record<Environment, { cpu: number; memory: number; webCount: number }> = {
  preview: { cpu: 512, memory: 1024, webCount: 1 },
  staging: { cpu: 1024, memory: 2048, webCount: 2 },
  production: { cpu: 1024, memory: 2048, webCount: 2 },
};

/** Plain settings only the web app reads, from the college file. None of these is a secret. */
function webSettings(c: CollegeConfig): Record<string, string> {
  const all: Record<string, string | undefined> = {
    COLLEGE_NAME: c.name,
    COLLEGE_NAME_HI: c.nameHi,
    COLLEGE_SEAL: c.seal,
    DPO_NAME: c.dpo.name,
    DPO_EMAIL: c.dpo.email,
    DPO_PHONE: c.dpo.phone,
    ADMISSIONS_PHONE: c.admissions?.phone,
    ADMISSIONS_EMAIL: c.admissions?.email,
    TURNSTILE_SITE_KEY: c.turnstileSiteKey,
    DLT_SENDER_ID: c.sms?.senderId,
    DLT_TEMPLATE_ID: c.sms?.templateId,
    DLT_TEMPLATE_TEXT: c.sms?.templateText,
    SMS_GATEWAY_URL: c.sms?.gatewayUrl,
    VAPID_PUBLIC_KEY: c.vapidPublicKey,
    // CloudFront records the visitor and the load balancer then records CloudFront, so one hop is ours (clientIp, core/auth/otp-policy.ts).
    TRUSTED_PROXY_HOPS: "1",
  };
  return Object.fromEntries(Object.entries(all).filter((e): e is [string, string] => Boolean(e[1]?.trim())));
}

export interface ServiceProps {
  college: CollegeConfig;
  environment: Environment;
  account: string;
  vpc: ec2.IVpc;
  repository: ecr.IRepository;
  imageTag: string;
  originVerifySecret: string;
  storage: CollegeStorage;
  mail: CollegeMail;
}

/** One web service and one worker service from the same image, the ALB in front, CloudFront in front of that. */
export class CollegeService extends Construct {
  readonly distribution: cloudfront.Distribution;
  readonly alb: elbv2.ApplicationLoadBalancer;
  readonly listener: elbv2.ApplicationListener;
  readonly cluster: ecs.Cluster;
  /** Where the app's own lines land. The Supabase log drain collector is a route of the web service, so it writes to the first. */
  readonly appLogGroups: logs.ILogGroup[];

  constructor(scope: Construct, id: string, props: ServiceProps) {
    super(scope, id);
    const { college, environment, account, vpc, storage, mail } = props;
    const prefix = resourcePrefix(college.id, environment);
    const sizing = SIZING[environment];

    if (props.originVerifySecret.length < 32) {
      throw new Error(`originVerifySecret for ${college.id} must be at least 32 characters (set it in the GitHub environment, never in the repo)`);
    }

    // The deploy workflow creates this secret and fills it from the GitHub environment before `cdk deploy`.
    const appSecret = secretsmanager.Secret.fromSecretNameV2(this, "AppSecret", appSecretName(college.id, environment));
    const roles = createTaskRoles(this, { account, storage, mail, appSecret });

    const logGroup = (name: string) =>
      new logs.LogGroup(this, `${name}Logs`, { logGroupName: `/newage/${prefix}/${name.toLowerCase()}`, retention: LOG_RETENTION, removalPolicy: RemovalPolicy.RETAIN });
    const webLogs = logGroup("Web");
    const workerLogs = logGroup("Worker");

    this.appLogGroups = [webLogs, workerLogs];
    const cluster = new ecs.Cluster(this, "Cluster", { vpc, clusterName: prefix });
    this.cluster = cluster;
    const image = ecs.ContainerImage.fromEcrRepository(props.repository, props.imageTag);
    const environmentVars = {
      NODE_ENV: "production",
      AWS_REGION: REGION,
      NEWAGE_ENV: environment,
      COLLEGE_ID: college.id,
      // What the contact keys, the imports and the audit shipper read. A preview has no APP_ENV to be, so it gets neither and
      // refuses contact data.
      ...(environment === "preview" ? {} : { APP_ENV: environment, COLLEGE_SLUG: college.id }),
      PUBLIC_DOMAIN: college.domain,
      APP_URL: `https://${college.domain}`,
      DOCUMENTS_BUCKET: storage.documents.bucketName,
      AUDIT_BUCKET: storage.audit.bucketName,
      QUARANTINE_PREFIX,
      DOCUMENTS_PREFIX,
      KMS_KEY_ARN: storage.key.keyArn,
      SES_CONFIGURATION_SET: mail.configurationSet.configurationSetName,
      SES_FROM_DOMAIN: college.sesDomain,
      BEDROCK_INFERENCE_PROFILE: BEDROCK_INFERENCE_PROFILE_ID,
      // Tags on every log line and error event: the image the code came from, and where the error tracker is, if the college has one.
      RELEASE: props.imageTag,
      ...(college.errorsDsn ? { GLITCHTIP_DSN: college.errorsDsn } : {}),
      // The pilot runs with no analytics (decision L21) and deploys no analytics service. Umami in ap-south-1 is the chosen tool
      // for when a college wants visitor numbers: set this to "umami" and add ANALYTICS_URL and ANALYTICS_KEY (runbooks/observability.md).
      ANALYTICS_PROVIDER: "none",
      // No messaging provider is chosen yet (packages/core/src/messaging/runtime.ts).
      MESSAGING_PROVIDER: "none",
      // Online payment is off: the college has no merchant account with a payment gateway yet (packages/core/src/payments/runtime.ts).
      PAYMENT_GATEWAY: "none",
    };
    const secretKeys = appSecretKeys(college, environment);
    const secretsFor = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, ecs.Secret.fromSecretsManager(appSecret, k)]));

    const webTask = new ecs.FargateTaskDefinition(this, "WebTask", { cpu: sizing.cpu, memoryLimitMiB: sizing.memory, executionRole: roles.execution, taskRole: roles.web });
    webTask.addContainer("web", {
      image,
      command: ["node", "/app/web/apps/web/server.js"],
      portMappings: [{ containerPort: WEB_PORT }],
      environment: { ...environmentVars, ...webSettings(college), PORT: String(WEB_PORT), HOSTNAME: "0.0.0.0" },
      secrets: secretsFor(secretKeys.web),
      logging: ecs.LogDrivers.awsLogs({ logGroup: webLogs, streamPrefix: "web" }),
      readonlyRootFilesystem: false,
    });

    const workerTask = new ecs.FargateTaskDefinition(this, "WorkerTask", { cpu: 512, memoryLimitMiB: 1024, executionRole: roles.execution, taskRole: roles.worker });
    workerTask.addContainer("worker", {
      image,
      command: ["node", "--import", "tsx", "apps/worker/src/index.ts"],
      environment: environmentVars,
      secrets: secretsFor(secretKeys.worker),
      logging: ecs.LogDrivers.awsLogs({ logGroup: workerLogs, streamPrefix: "worker" }),
    });

    const serviceDefaults = { cluster, assignPublicIp: false, vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS }, circuitBreaker: { rollback: true } };
    const webService = new ecs.FargateService(this, "WebService", { ...serviceDefaults, taskDefinition: webTask, desiredCount: sizing.webCount, healthCheckGracePeriod: Duration.seconds(60) });
    new ecs.FargateService(this, "WorkerService", { ...serviceDefaults, taskDefinition: workerTask, desiredCount: 1 });

    // Only CloudFront, which sends the shared header, gets past the ALB's default 403.
    this.alb = new elbv2.ApplicationLoadBalancer(this, "Alb", { vpc, internetFacing: true, vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC }, dropInvalidHeaderFields: true, deletionProtection: environment === "production" });
    const listener = (this.listener = this.alb.addListener("Https", {
      port: 443,
      protocol: elbv2.ApplicationProtocol.HTTPS,
      certificates: [elbv2.ListenerCertificate.fromArn(college.albCertificateArn)],
      sslPolicy: elbv2.SslPolicy.RECOMMENDED_TLS,
      defaultAction: elbv2.ListenerAction.fixedResponse(403, { contentType: "text/plain", messageBody: "Forbidden" }),
    }));
    const targets = new elbv2.ApplicationTargetGroup(this, "WebTargets", {
      vpc,
      port: WEB_PORT,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targetType: elbv2.TargetType.IP,
      deregistrationDelay: Duration.seconds(30),
      healthCheck: { path: HEALTH_PATH, healthyHttpCodes: "200" },
    });
    webService.attachToApplicationTargetGroup(targets);
    listener.addAction("FromCloudFront", {
      priority: 1,
      conditions: [elbv2.ListenerCondition.httpHeader(ORIGIN_VERIFY_HEADER, [props.originVerifySecret])],
      action: elbv2.ListenerAction.forward([targets]),
    });

    const origin = new origins.HttpOrigin(college.originDomain, {
      protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
      originSslProtocols: [cloudfront.OriginSslPolicy.TLS_V1_2],
      customHeaders: { [ORIGIN_VERIFY_HEADER]: props.originVerifySecret },
    });
    const cachedBehavior: cloudfront.BehaviorOptions = {
      origin,
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
      cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
      compress: true,
    };
    const uncachedBehavior: cloudfront.BehaviorOptions = {
      origin,
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
      cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
      // Everything the viewer sent except Host: the origin's certificate covers only originDomain, so a forwarded
      // viewer Host (the college domain, or dxxx.cloudfront.net) fails the TLS handshake and every request gets a 502.
      originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
    };
    this.distribution = new cloudfront.Distribution(this, "Cdn", {
      comment: `${prefix} public front door`,
      defaultBehavior: uncachedBehavior,
      additionalBehaviors: {
        "/api/*": uncachedBehavior,
        ...Object.fromEntries(CACHED_PATHS.map((p) => [p, cachedBehavior])),
      },
      ...(college.cloudFrontCertificateArn
        ? { domainNames: [college.domain], certificate: acm.Certificate.fromCertificateArn(this, "CdnCert", college.cloudFrontCertificateArn) }
        : {}),
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      priceClass: cloudfront.PriceClass.PRICE_CLASS_200,
    });
  }
}
