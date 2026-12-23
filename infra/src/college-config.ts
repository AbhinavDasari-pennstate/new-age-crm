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
  /** 1 to 4 characters shown in the header of the applicant pages. */
  seal: string;
  /** The college's name in Hindi, where it has one. */
  nameHi?: string;
  /** The Data Protection Officer every public page names. A phone or an email is enough. */
  dpo: { name: string; email?: string; phone?: string };
  /** The admissions office, where a parent is sent. */
  admissions?: { phone?: string; email?: string };
  /** Cloudflare Turnstile site key. Public by design; the secret half is in the app secret. */
  turnstileSiteKey: string;
  /** The college's DLT registration and SMS gateway. Production needs it; staging and preview can wait, and send no SMS codes. */
  sms?: { senderId: string; templateId: string; templateText: string; gatewayUrl: string };
  /** Public half of the Web Push key pair. Without it staff cannot subscribe to reminders. */
  vapidPublicKey?: string;
}

const ID = /^[a-z][a-z0-9-]{0,18}[a-z0-9]$/;
const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;
const ACM = /^arn:aws:acm:([a-z0-9-]+):\d{12}:certificate\/[A-Za-z0-9-]+$/;

// The app's own rule (apps/web/lib/config.ts vapidPublicKey).
const VAPID = /^[A-Za-z0-9_-]{87}$/;
const blank = (v: unknown) => typeof v !== "string" || v.trim() === "";

/** Returns a list of problems; an empty list means the config is usable. Name the environment to also hold it to that one's rules. */
export function validateCollege(c: CollegeConfig, environment?: Environment): string[] {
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
  if (blank(c.seal) || [...c.seal.trim()].length > 4) problems.push("seal must be 1 to 4 characters");
  if (c.nameHi !== undefined && blank(c.nameHi)) problems.push("nameHi is empty");
  if (blank(c.dpo?.name)) problems.push("dpo.name is empty");
  if (blank(c.dpo?.email) && blank(c.dpo?.phone)) problems.push("dpo needs an email or a phone");
  for (const key of ["phone", "email"] as const) {
    if (c.admissions?.[key] !== undefined && blank(c.admissions[key])) problems.push(`admissions.${key} is empty`);
  }
  if (blank(c.turnstileSiteKey)) problems.push("turnstileSiteKey is empty");
  if (c.sms !== undefined) problems.push(...smsProblems(c.sms));
  else if (environment === "production") problems.push("production needs sms (senderId, templateId, templateText, gatewayUrl): no sign-in code can go by SMS without the college's DLT registration");
  if (c.vapidPublicKey !== undefined && !VAPID.test(c.vapidPublicKey)) problems.push("vapidPublicKey must be 87 base64url characters");
  return problems;
}

function smsProblems(sms: NonNullable<CollegeConfig["sms"]>): string[] {
  const problems = (["senderId", "templateId", "templateText", "gatewayUrl"] as const).filter((k) => blank(sms[k])).map((k) => `sms.${k} is empty`);
  if (!blank(sms.templateText) && sms.templateText.split("{#var#}").length !== 2) problems.push("sms.templateText must hold exactly one {#var#}");
  if (!blank(sms.gatewayUrl) && !(URL.canParse(sms.gatewayUrl) && new URL(sms.gatewayUrl).protocol === "https:")) problems.push("sms.gatewayUrl must be an https address");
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
