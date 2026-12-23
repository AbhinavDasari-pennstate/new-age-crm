import { readFileSync } from "node:fs";
import { checkAppSecret } from "./app-secrets";
import { ENVIRONMENTS, type CollegeConfig, type Environment } from "./college-config";

// deploy-env.sh step 3: `tsx check-app-secret.ts <environment> <college id> [--first-deploy]` with APP_SECRETS_JSON set. Standard
// output is the college's secret and nothing else (the script sends it to a file); everything said goes to standard error.
const [environment, id, flag] = process.argv.slice(2);
if (!ENVIRONMENTS.includes(environment as Environment) || !id) throw new Error("usage: check-app-secret.ts <environment> <college id> [--first-deploy]");

const college = JSON.parse(readFileSync(new URL(`../colleges/${id}.json`, import.meta.url), "utf8")) as CollegeConfig;
// The file name is the college id (load-config refuses any other), and the key of its entry.
const r = checkAppSecret({ json: process.env.APP_SECRETS_JSON ?? "", college: { id, sms: college.sms }, environment: environment as Environment, firstDeploy: flag === "--first-deploy" });
for (const w of r.warnings) console.error(`::warning::${w}`);
for (const p of r.problems) console.error(p);
if (r.entry) process.stdout.write(JSON.stringify(r.entry));
else process.exitCode = 1;
