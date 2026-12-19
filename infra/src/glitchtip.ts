import { CfnOutput, Duration, RemovalPolicy } from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as elbv2 from "aws-cdk-lib/aws-elasticloadbalancingv2";
import * as logs from "aws-cdk-lib/aws-logs";
import * as rds from "aws-cdk-lib/aws-rds";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import { Construct } from "constructs";
import { resourcePrefix, type CollegeConfig, type Environment } from "./college-config";
import type { CollegeService } from "./service";
import type { CollegeStorage } from "./storage";

// The college's own error tracker (blueprint 1.1 Error tracking): GlitchTip, a Sentry-protocol server, on ECS in ap-south-1
// with its own encrypted Postgres, so an error that carries a WhatsApp message or a form value never leaves India (audit M15).
//
// NOT VERIFIED, because GlitchTip has not been deployed anywhere: the image tag, the names of the settings it reads (the
// DATABASE_* group, SERVER_ROLE, GLITCHTIP_MAX_EVENT_LIFE_DAYS, ENABLE_*), its health path, and that one container can run
// the web server and the worker. infra/runbooks/observability.md lists what to check at the first staging deploy. What the
// plan tests is the shape: private encrypted database, no registration, a 365 day event life, only its own host name routed.

/** A major-version tag: pin it to a released version once Docker Hub has been looked at (the tag below is not confirmed to exist). */
export const GLITCHTIP_IMAGE = "glitchtip/glitchtip:v5";
export const GLITCHTIP_PORT = 8000;
export const GLITCHTIP_HEALTH_PATH = "/_health/";
/** Errors older than this are deleted by GlitchTip. Its own default is 90 days; the roadmap says errors stay 365. */
export const GLITCHTIP_EVENT_LIFE_DAYS = 365;

export interface GlitchtipProps {
  college: CollegeConfig;
  environment: Environment;
  vpc: ec2.IVpc;
  storage: CollegeStorage;
  service: CollegeService;
}

export class CollegeGlitchtip extends Construct {
  constructor(scope: Construct, id: string, props: GlitchtipProps) {
    super(scope, id);
    const { college, environment, vpc, storage, service } = props;
    const errorsDomain = college.errorsDomain;
    if (!errorsDomain) throw new Error(`College ${college.id}: GlitchTip needs errorsDomain`);
    const prefix = resourcePrefix(college.id, environment);
    const production = environment === "production";

    const db = new rds.DatabaseInstance(this, "Db", {
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_16 }),
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO),
      allocatedStorage: 20,
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      publiclyAccessible: false,
      databaseName: "glitchtip",
      credentials: rds.Credentials.fromGeneratedSecret("glitchtip"),
      storageEncrypted: true,
      storageEncryptionKey: storage.key,
      backupRetention: Duration.days(7),
      deletionProtection: production,
      removalPolicy: RemovalPolicy.SNAPSHOT,
    });
    const secretKey = new secretsmanager.Secret(this, "SecretKey", { generateSecretString: { passwordLength: 50, excludePunctuation: true } });

    const logGroup = new logs.LogGroup(this, "Logs", { logGroupName: `/newage/${prefix}/glitchtip`, retention: logs.RetentionDays.ONE_YEAR, removalPolicy: RemovalPolicy.RETAIN });
    const task = new ecs.FargateTaskDefinition(this, "Task", { cpu: 512, memoryLimitMiB: 1024 });
    const dbSecret = db.secret!;
    task.addContainer("glitchtip", {
      image: ecs.ContainerImage.fromRegistry(GLITCHTIP_IMAGE),
      portMappings: [{ containerPort: GLITCHTIP_PORT }],
      environment: {
        PORT: String(GLITCHTIP_PORT),
        GLITCHTIP_DOMAIN: `https://${errorsDomain}`,
        DEFAULT_FROM_EMAIL: `errors@${college.sesDomain}`,
        SERVER_ROLE: "all_in_one",
        // People are invited by an administrator; nobody signs themselves up, and no second organisation can be made.
        ENABLE_USER_REGISTRATION: "false",
        ENABLE_ORGANIZATION_CREATION: "false",
        GLITCHTIP_MAX_EVENT_LIFE_DAYS: String(GLITCHTIP_EVENT_LIFE_DAYS),
        DATABASE_HOST: db.dbInstanceEndpointAddress,
        DATABASE_PORT: db.dbInstanceEndpointPort,
        DATABASE_NAME: "glitchtip",
      },
      secrets: {
        SECRET_KEY: ecs.Secret.fromSecretsManager(secretKey),
        DATABASE_USER: ecs.Secret.fromSecretsManager(dbSecret, "username"),
        DATABASE_PASSWORD: ecs.Secret.fromSecretsManager(dbSecret, "password"),
      },
      logging: ecs.LogDrivers.awsLogs({ logGroup, streamPrefix: "glitchtip" }),
    });

    const glitchtip = new ecs.FargateService(this, "Service", {
      cluster: service.cluster,
      taskDefinition: task,
      desiredCount: 1,
      assignPublicIp: false,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      circuitBreaker: { rollback: true },
      healthCheckGracePeriod: Duration.seconds(120),
    });
    db.connections.allowDefaultPortFrom(glitchtip);

    // Only requests for the errors host name reach it. The app's rule (the origin secret header) and the 403 default stay as they are.
    const targets = new elbv2.ApplicationTargetGroup(this, "Targets", {
      vpc,
      port: GLITCHTIP_PORT,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targetType: elbv2.TargetType.IP,
      deregistrationDelay: Duration.seconds(30),
      healthCheck: { path: GLITCHTIP_HEALTH_PATH, healthyHttpCodes: "200" },
    });
    glitchtip.attachToApplicationTargetGroup(targets);
    service.listener.addAction("ErrorTracker", { priority: 2, conditions: [elbv2.ListenerCondition.hostHeaders([errorsDomain])], action: elbv2.ListenerAction.forward([targets]) });

    new CfnOutput(this, "ErrorsTarget", { value: service.alb.loadBalancerDnsName, description: `Point ${errorsDomain} here (CNAME). The ALB certificate must cover this name.` });
  }
}
