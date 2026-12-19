// The environment and college that ride on every line a process writes, from its environment variables. No Sentry import
// here, so a page can use it without loading the error tracking SDK.
type Env = Record<string, string | undefined>;

const ENVIRONMENTS = ["dev", "test", "preview", "staging", "production"];

export function environmentOf(env: Env): string | undefined {
  const e = env.NEWAGE_ENV ?? env.APP_ENV;
  return e && ENVIRONMENTS.includes(e) ? e : undefined;
}

export function whereFrom(env: Env): { environment?: string; collegeId?: string } {
  const environment = environmentOf(env);
  const college = env.COLLEGE_ID ?? env.COLLEGE_SLUG;
  return { ...(environment ? { environment } : {}), ...(college && /^[a-z][a-z0-9-]{1,18}[a-z0-9]$/.test(college) ? { collegeId: college } : {}) };
}
