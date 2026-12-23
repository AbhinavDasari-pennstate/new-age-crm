import type { CollegeConfig, Environment } from "./college-config";

// Which keys of the college's app secret each service is given. The stack, the deploy's check and the tests all read this, so a
// task never references a key the deploy did not ask for: ECS will not start a task whose secret lacks one.

/** What both services have always had. */
export const APP_SECRET_KEYS = ["SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "DATABASE_URL", "LOG_DRAIN_TOKEN", "SESSION_SECRET"] as const;

export function appSecretKeys(college: Pick<CollegeConfig, "sms">, environment: Environment): { web: string[]; worker: string[] } {
  // A preview has no APP_ENV and refuses contact data, so it has no blind index key.
  const contact = environment === "preview" ? [] : ["BLIND_INDEX_KEY_WRAPPED"];
  return {
    web: [...APP_SECRET_KEYS, "OTP_HASH_SECRET", "TURNSTILE_SECRET", ...contact, ...(college.sms ? ["SEND_SMS_HOOK_SECRET", "SMS_GATEWAY_KEY"] : [])],
    worker: [...APP_SECRET_KEYS, ...contact],
  };
}

// The app refuses these under 32 characters (apps/web/lib/config.ts, and refuseDrainCaller in core/observability).
const STRONG = ["SESSION_SECRET", "OTP_HASH_SECRET", "LOG_DRAIN_TOKEN"];

export type SecretCheck = {
  /** The college's entry to store, absent when there is a problem. */
  entry?: Record<string, unknown>;
  /** Names only, never a value. */
  problems: string[];
  warnings: string[];
};

/** `json` is APP_SECRETS_JSON: a map of college id to that college's secret. `firstDeploy`: the college stack does not exist yet. */
export function checkAppSecret({ json, college, environment, firstDeploy }: { json: string; college: Pick<CollegeConfig, "id" | "sms">; environment: Environment; firstDeploy: boolean }): SecretCheck {
  const none = { problems: [`APP_SECRETS_JSON has no entry for college ${college.id}`], warnings: [] };
  let found: unknown;
  try {
    found = (JSON.parse(json) as Record<string, unknown> | null)?.[college.id];
  } catch {
    // The parser's own message quotes the text, which holds every secret.
    return { problems: ["APP_SECRETS_JSON is not JSON"], warnings: [] };
  }
  if (typeof found !== "object" || found === null || Array.isArray(found)) return none;
  const entry = { ...(found as Record<string, unknown>) };

  const keys = appSecretKeys(college, environment);
  const required = [...new Set([...keys.web, ...keys.worker])];
  const warnings: string[] = [];
  const blank = (k: string) => typeof entry[k] !== "string" || (entry[k] as string).trim() === "";
  // The blind index key is made under the college's KMS key, which the first deploy creates. The app reads empty as missing and
  // refuses contact data by name. Never made up here: a second key would silently break every duplicate lookup.
  if (firstDeploy && required.includes("BLIND_INDEX_KEY_WRAPPED") && (entry.BLIND_INDEX_KEY_WRAPPED === undefined || entry.BLIND_INDEX_KEY_WRAPPED === "")) {
    entry.BLIND_INDEX_KEY_WRAPPED = "";
    required.splice(required.indexOf("BLIND_INDEX_KEY_WRAPPED"), 1);
    warnings.push(`college ${college.id}: BLIND_INDEX_KEY_WRAPPED is not set, so contact data stays refused until it is. Steps: infra/runbooks/production-deploy.md, "First deploy of a college"`);
  }
  if (!college.sms && environment !== "production") warnings.push(`college ${college.id} has no sms settings: sign-in codes by SMS are refused on ${environment}`);

  const missing = required.filter(blank);
  const short = STRONG.filter((k) => required.includes(k) && !blank(k) && (entry[k] as string).trim().length < 32);
  const problems = [
    ...(missing.length > 0 ? [`APP_SECRETS_JSON entry for college ${college.id}: missing or empty: ${missing.join(", ")}`] : []),
    ...(short.length > 0 ? [`APP_SECRETS_JSON entry for college ${college.id}: must be 32 characters or more: ${short.join(", ")}`] : []),
  ];
  return problems.length > 0 ? { problems, warnings } : { entry, problems, warnings };
}
