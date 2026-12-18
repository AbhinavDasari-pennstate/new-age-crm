import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DeploymentConfig, EnvironmentConfig, InfraConfig } from "./app";
import { ENVIRONMENTS, originVerifyEnvName, validateCollege, type CollegeConfig, type Environment } from "./college-config";

const infraRoot = fileURLToPath(new URL("../", import.meta.url));

/** infra/colleges/<id>.json: the college's settings and the environments it is deployed to. */
export type CollegeFile = CollegeConfig & { deployTo: Environment[] };

/**
 * Reads `environments.json` (accounts and alert addresses) and `colleges/*.json` from the infra folder.
 * Files starting with `_` are examples and are skipped. With neither present the plan is empty.
 * The image tag comes from IMAGE_TAG and each college's origin secret from ORIGIN_VERIFY_SECRETS or ORIGIN_VERIFY_SECRET_<ID>.
 */
export function loadInfraConfig(env: NodeJS.ProcessEnv = process.env, root: string = infraRoot): InfraConfig {
  const envFile = join(root, "environments.json");
  const environments: EnvironmentConfig[] = existsSync(envFile) ? (JSON.parse(readFileSync(envFile, "utf8")) as EnvironmentConfig[]) : [];

  const dir = join(root, "colleges");
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json") && !f.startsWith("_")).sort() : [];
  const deployments: DeploymentConfig[] = [];
  for (const f of files) {
    const { deployTo, ...college } = JSON.parse(readFileSync(join(dir, f), "utf8")) as CollegeFile;
    if (f !== `${college.id}.json`) throw new Error(`colleges/${f}: file name must be the college id (${college.id}.json)`);
    const problems = validateCollege(college);
    if (problems.length > 0) throw new Error(`colleges/${f}: ${problems.join("; ")}`);
    if (!Array.isArray(deployTo) || deployTo.length === 0 || !deployTo.every((e) => ENVIRONMENTS.includes(e))) {
      throw new Error(`colleges/${f}: deployTo must list one or more of ${ENVIRONMENTS.join(", ")}`);
    }
    // The workflow passes one JSON map {"<college id>": "<secret>"}; a per-college variable also works.
    const secretVar = originVerifyEnvName(college.id);
    const originVerifySecret = (JSON.parse(env.ORIGIN_VERIFY_SECRETS ?? "{}") as Record<string, string>)[college.id] ?? env[secretVar];
    if (!originVerifySecret) throw new Error(`colleges/${f}: no origin secret (set ORIGIN_VERIFY_SECRETS or ${secretVar} in the GitHub environment)`);
    const imageTag = env.IMAGE_TAG;
    if (!imageTag) throw new Error("IMAGE_TAG is not set");
    for (const environment of deployTo) deployments.push({ environment, college, imageTag, originVerifySecret });
  }
  return { environments, deployments };
}
