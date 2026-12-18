import { App, type AppProps } from "aws-cdk-lib";
import { BaselineStack } from "./baseline-stack";
import { CollegeStack } from "./college-stack";
import { ENVIRONMENTS, REGION, type CollegeConfig, type Environment } from "./college-config";
import { PlatformStack } from "./platform-stack";

export interface EnvironmentConfig {
  name: Environment;
  /** 12 digit AWS account id for this environment. Production has its own account. */
  account: string;
  /** Owner and college DPO, for break-glass and IAM user alerts. Environments in one account must agree. */
  breakGlassNotifyEmails: string[];
}

export interface DeploymentConfig {
  environment: Environment;
  college: CollegeConfig;
  /** Image tag in the environment's registry, normally `sha-<commit>`. */
  imageTag: string;
  /** Shared secret CloudFront sends to the ALB. Comes from the GitHub environment, never the repo. */
  originVerifySecret: string;
}

export interface InfraConfig {
  environments: EnvironmentConfig[];
  deployments: DeploymentConfig[];
}

/** Builds the whole plan in memory. Needs no AWS credentials: nothing here calls AWS. */
export function buildInfra(config: InfraConfig, props?: AppProps): App {
  const app = new App({ analyticsReporting: false, ...props });
  const seenAccounts = new Map<string, string[]>();
  const platforms = new Map<Environment, PlatformStack>();

  for (const env of config.environments) {
    if (!ENVIRONMENTS.includes(env.name)) throw new Error(`unknown environment ${env.name}`);
    if (!/^\d{12}$/.test(env.account)) throw new Error(`environment ${env.name}: account must be a 12 digit AWS account id`);
    if (platforms.has(env.name)) throw new Error(`environment ${env.name} is listed twice`);
    // CDK asks AWS which zones an account has, which needs credentials. Mumbai has had zones a, b and c in every
    // account since launch, so state them here and the plan stays offline. This is the same cache `cdk.context.json` keeps.
    app.node.setContext(`availability-zones:account=${env.account}:region=${REGION}`, ["ap-south-1a", "ap-south-1b", "ap-south-1c"]);
    platforms.set(env.name, new PlatformStack(app, `newage-platform-${env.name}`, { environment: env.name, account: env.account }));

    const emails = seenAccounts.get(env.account);
    if (!emails) {
      seenAccounts.set(env.account, env.breakGlassNotifyEmails);
      new BaselineStack(app, `newage-baseline-${env.account}`, { account: env.account, notifyEmails: env.breakGlassNotifyEmails });
    } else if (JSON.stringify(emails) !== JSON.stringify(env.breakGlassNotifyEmails)) {
      throw new Error(`environments in account ${env.account} must list the same breakGlassNotifyEmails`);
    }
  }

  const seen = new Set<string>();
  for (const d of config.deployments) {
    const platform = platforms.get(d.environment);
    const env = config.environments.find((e) => e.name === d.environment);
    if (!platform || !env) throw new Error(`deployment ${d.college.id} names environment ${d.environment}, which is not configured`);
    const key = `${d.college.id}/${d.environment}`;
    if (seen.has(key)) throw new Error(`college ${d.college.id} is deployed twice to ${d.environment}`);
    seen.add(key);
    new CollegeStack(app, `newage-${d.college.id}-${d.environment}`, {
      college: d.college,
      environment: d.environment,
      account: env.account,
      vpc: platform.vpc,
      repository: platform.repository,
      imageTag: d.imageTag,
      originVerifySecret: d.originVerifySecret,
    });
  }
  return app;
}

export { REGION };
