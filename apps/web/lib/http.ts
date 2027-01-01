import { NextResponse } from "next/server";

// A browser form post must come from this site. SameSite=Lax already keeps the cookie off cross-site posts;
// this is the second lock.
export function sameOrigin(headers: Headers, appUrl: string): boolean {
  const origin = headers.get("origin");
  if (origin) return origin === new URL(appUrl).origin;
  const site = headers.get("sec-fetch-site");
  return site === "same-origin" || site === "none";
}

// Redirects are built from the configured address, never from the Host header, which a proxy may have rewritten.
export const to = (appUrl: string, path: string): NextResponse => NextResponse.redirect(new URL(path, appUrl), 303);

export function replaceCookie(header: string | null, name: string, value: string | null): string {
  const rest = (header ?? "").split(";").map((p) => p.trim()).filter((p) => p && !p.startsWith(`${name}=`));
  return (value === null ? rest : [...rest, `${name}=${value}`]).join("; ");
}

// Only a path on this site may come back from a query string.
export const safePath = (p: string | null | undefined, fallback: string): string => (p && /^\/[A-Za-z0-9/_-]*$/.test(p) ? p : fallback);

// A path with a query string, leaving out what is empty. The language is only written when it is not English.
export function withQuery(path: string, q: Record<string, string | number | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "" && !(k === "lang" && v === "en")) p.set(k, String(v));
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}

// A staff page to come back to after a form: a path under /staff, with a query string made of plain characters. Anything
// else becomes the fallback, so a crafted form field cannot send a person anywhere.
export const safeBack = (p: string | null | undefined, fallback: string): string =>
  p && /^\/staff(\/[A-Za-z0-9_-]+)*(\?[A-Za-z0-9=&%+._:~-]*)?$/.test(p) ? p : fallback;

// The same path with more query values set (a done or error code), keeping the ones it already has.
export function addQuery(path: string, q: Record<string, string | undefined>): string {
  const u = new URL(path, "http://x.invalid");
  for (const [k, v] of Object.entries(q)) {
    u.searchParams.delete(k);
    if (v !== undefined && v !== "") u.searchParams.set(k, v);
  }
  return u.pathname + u.search + u.hash;
}
