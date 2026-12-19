import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// Policy check over synthesized CloudFormation (infra/cdk.out). It reads what would be deployed,
// not the TypeScript that produced it, so a mistake in any construct shows up here.

export type Finding = { file: string; resource: string; rule: string; message: string };
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const MIN_RETENTION_DAYS = 365;
const BREAK_GLASS_ROLE = "newage-break-glass";
// The tag infra/src/observability.ts puts on a bucket that holds archived logs, and the days its files are kept.
const LOG_ARCHIVE_TAG_KEY = "newage:purpose";
const LOG_ARCHIVE_TAG_VALUE = "log-archive";
const LOG_ARCHIVE_DAYS = 365;

const asArray = (v: unknown): unknown[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const isTrue = (v: unknown) => v === true || v === "true";

function statementsOf(doc: Json | undefined): Json[] {
  return asArray(doc?.Statement) as Json[];
}

export function lintTemplate(file: string, template: Json): Finding[] {
  const out: Finding[] = [];
  const resources = (template.Resources ?? {}) as Record<string, Json>;
  const add = (resource: string, rule: string, message: string) => out.push({ file, resource, rule, message });

  for (const [name, r] of Object.entries(resources)) {
    const p = (r.Properties ?? {}) as Json;
    switch (r.Type) {
      case "AWS::IAM::User":
      case "AWS::IAM::AccessKey":
      case "AWS::IAM::UserToGroupAddition":
        add(name, "iam-user", `${r.Type} is not allowed: production access is SSO roles only, no IAM users or access keys`);
        break;

      case "AWS::S3::Bucket": {
        const pab = (p.PublicAccessBlockConfiguration ?? {}) as Json;
        const all = ["BlockPublicAcls", "BlockPublicPolicy", "IgnorePublicAcls", "RestrictPublicBuckets"].every((k) => isTrue(pab[k]));
        if (!all) add(name, "public-bucket", "bucket does not block all public access");
        const enc = asArray(p.BucketEncryption?.ServerSideEncryptionConfiguration)[0] as Json | undefined;
        if (enc?.ServerSideEncryptionByDefault?.SSEAlgorithm !== "aws:kms") add(name, "bucket-unencrypted", "bucket is not encrypted with a KMS key");
        // A log archive keeps files for the year and then lets them go: every whole-bucket rule expires at exactly 365 days, and there is at least one. A second, shorter rule would delete files early.
        if ((asArray(p.Tags) as Json[]).some((t) => t.Key === LOG_ARCHIVE_TAG_KEY && t.Value === LOG_ARCHIVE_TAG_VALUE)) {
          const rules = (asArray(p.LifecycleConfiguration?.Rules) as Json[]).filter((rule) => rule.Status === "Enabled" && rule.Prefix === undefined && rule.TagFilters === undefined && rule.ExpirationInDays !== undefined);
          const days = rules.map((rule) => rule.ExpirationInDays);
          if (days.length === 0 || !days.every((d) => d === LOG_ARCHIVE_DAYS)) add(name, "log-archive-lifecycle", `log archive ${days.length === 0 ? "never expires its files (no whole-bucket rule)" : `expires its files after ${days.join(", ")} days`}, needs exactly ${LOG_ARCHIVE_DAYS}`);
        }
        break;
      }

      case "AWS::S3::BucketPolicy":
        for (const s of statementsOf(p.PolicyDocument)) {
          const principal = JSON.stringify(s.Principal ?? "");
          const open = s.Principal === "*" || /"AWS":"\*"/.test(principal) || /"AWS":\["\*"\]/.test(principal);
          if (s.Effect === "Allow" && open && s.Condition === undefined) add(name, "public-bucket", "bucket policy allows any principal with no condition");
        }
        break;

      case "AWS::Logs::LogGroup": {
        const days = p.RetentionInDays;
        if (typeof days !== "number" || days < MIN_RETENTION_DAYS) add(name, "log-retention", `log group keeps ${days === undefined ? "forever (no retention set; set 365)" : `${days} days`}, needs at least ${MIN_RETENTION_DAYS}`);
        break;
      }

      case "AWS::ECS::Service": {
        const ip = p.NetworkConfiguration?.AwsvpcConfiguration?.AssignPublicIp;
        if (ip === "ENABLED") add(name, "ecs-public-ip", "service tasks get public IP addresses; they belong in private subnets");
        break;
      }

      case "AWS::IAM::Policy":
      case "AWS::IAM::ManagedPolicy":
        wildcardCheck(name, p.PolicyDocument, add);
        break;

      case "AWS::IAM::Role": {
        for (const inline of asArray(p.Policies) as Json[]) wildcardCheck(name, inline.PolicyDocument, add);
        const managed = JSON.stringify(p.ManagedPolicyArns ?? []);
        if (/AdministratorAccess|:policy\/PowerUserAccess/.test(managed) && p.RoleName !== BREAK_GLASS_ROLE) {
          add(name, "admin-outside-break-glass", "only the break-glass role may carry an administrator policy");
        }
        break;
      }
    }
  }
  return out;
}

function wildcardCheck(resource: string, doc: Json | undefined, add: (r: string, rule: string, m: string) => void) {
  for (const s of statementsOf(doc)) {
    if (s.Effect !== "Allow") continue;
    const actions = asArray(s.Action) as string[];
    if (actions.some((a) => a === "*" || /:\*$/.test(a))) add(resource, "wildcard-action", `allows ${actions.filter((a) => a === "*" || /:\*$/.test(a)).join(", ")}; list exact actions`);
  }
}

function main(argv: string[]): number {
  const dir = argv[0];
  if (!dir || !existsSync(dir)) {
    console.error("usage: lint-infra <dir with *.template.json> (run `pnpm infra:synth` first)");
    return 2;
  }
  const files = readdirSync(dir).filter((f) => f.endsWith(".template.json")).sort();
  if (files.length === 0) {
    console.log(`FAIL: no *.template.json in ${dir}; a check that read nothing proves nothing`);
    return 1;
  }
  const findings = files.flatMap((f) => lintTemplate(f, JSON.parse(readFileSync(join(dir, f), "utf8")) as Json));
  for (const f of findings) console.log(`${f.file}: ${f.resource}: [${f.rule}] ${f.message}`);
  console.log(findings.length === 0 ? `OK: ${files.length} templates checked` : `FAIL: ${findings.length} finding(s) in ${files.length} templates`);
  return findings.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2)));
}
