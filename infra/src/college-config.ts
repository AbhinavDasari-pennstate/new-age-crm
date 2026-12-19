// What a person supplies to stand up one college. Everything else comes from the module.

export const REGION = "ap-south-1";
export const ENVIRONMENTS = ["preview", "staging", "production"] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

export interface CollegeConfig {
  /** Lower-case slug, 2 to 20 characters. Used in every resource name. */
  id: string;
  name: string;
  /** Public hostname applicants and staff use. Served by CloudFront. */
  domain: string;
  /** Hostname CloudFront uses to reach the ALB. Must differ from `domain`. */
  originDomain: string;
  /** ACM certificate in ap-south-1 that covers `originDomain`, for the ALB listener. */
  albCertificateArn: string;
  /** ACM certificate in us-east-1 (a CloudFront rule) that covers `domain`. Without it the default cloudfront.net name is used. */
  cloudFrontCertificateArn?: string;
  /** Domain SES sends from. */
  sesDomain: string;
  /**
   * Hostname of the college's own error tracker (GlitchTip), served by the same load balancer. Leave it out and no error tracker
   * is built: errors are still logged as class and code. The ALB certificate must also cover this name.
   */
  errorsDomain?: string;
  /** The error tracker's address for apps and browsers, copied from GlitchTip once its project exists. Public by design (it holds a public key). */
  errorsDsn?: string;
}

const ID = /^[a-z][a-z0-9-]{0,18}[a-z0-9]$/;
const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;
const ACM = /^arn:aws:acm:([a-z0-9-]+):\d{12}:certificate\/[A-Za-z0-9-]+$/;

/** Returns a list of problems; an empty list means the config is usable. */
export function validateCollege(c: CollegeConfig): string[] {
  const problems: string[] = [];
  if (!ID.test(c.id)) problems.push(`id "${c.id}" must be 2 to 20 characters: lower-case letters, digits and hyphens, starting with a letter and not ending with a hyphen`);
  if (c.name.trim() === "") problems.push("name is empty");
  for (const [field, value] of [["domain", c.domain], ["originDomain", c.originDomain], ["sesDomain", c.sesDomain]] as const) {
    if (!HOST.test(value)) problems.push(`${field} "${value}" must be a bare lower-case hostname (no scheme, path or port)`);
  }
  if (c.originDomain === c.domain) problems.push("originDomain must differ from domain: CloudFront is the public name and the ALB is the origin");
  const alb = ACM.exec(c.albCertificateArn);
  if (!alb || alb[1] !== REGION) problems.push(`albCertificateArn must be an ACM certificate in ${REGION}`);
  if (c.cloudFrontCertificateArn !== undefined) {
    const cf = ACM.exec(c.cloudFrontCertificateArn);
    if (!cf || cf[1] !== "us-east-1") problems.push("cloudFrontCertificateArn must be an ACM certificate in us-east-1 (CloudFront only reads certificates there)");
  }
  if (c.errorsDomain !== undefined) {
    if (!HOST.test(c.errorsDomain)) problems.push(`errorsDomain "${c.errorsDomain}" must be a bare lower-case hostname (no scheme, path or port)`);
    else if (c.errorsDomain === c.domain || c.errorsDomain === c.originDomain) problems.push("errorsDomain must differ from domain and originDomain");
  }
  if (c.errorsDsn !== undefined) problems.push(...dsnProblems(c));
  return problems;
}

// The address must be one of ours: https, with a public key, on the errors domain. A vendor cloud is outside India (blueprint 1.1).
function dsnProblems(c: CollegeConfig): string[] {
  if (c.errorsDomain === undefined) return ["errorsDsn needs errorsDomain: the tracker has to exist before apps can send to it"];
  try {
    const u = new URL(c.errorsDsn ?? "");
    if (u.protocol !== "https:" || !u.username || u.hostname !== c.errorsDomain) return [`errorsDsn must be https, carry a public key and be on ${c.errorsDomain}`];
    return [];
  } catch {
    return ["errorsDsn is not an address"];
  }
}

export const resourcePrefix = (collegeId: string, env: Environment) => `newage-${collegeId}-${env}`;

/** S3 names are global, so the account id keeps them unique. At most 63 characters for a 20 character id. */
export function bucketNames(collegeId: string, env: Environment, account: string) {
  const base = resourcePrefix(collegeId, env);
  return { documents: `${base}-docs-${account}`, audit: `${base}-audit-${account}`, logs: `${base}-logs-${account}` };
}

/** Environment variable holding the shared secret between CloudFront and the ALB for one college. */
export const originVerifyEnvName = (collegeId: string) => `ORIGIN_VERIFY_SECRET_${collegeId.toUpperCase().replace(/-/g, "_")}`;
