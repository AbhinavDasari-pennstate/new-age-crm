import type { ReactNode } from "react";
import { PortalShell } from "../components/shell/portal-shell";
import { Button } from "../components/ui/button";
import type { Lang } from "./messages";

// The college the person is signing in to. One deployment serves one college, so these are settings, not data.
export function college(env: Record<string, string | undefined> = process.env): { name: string; seal: string } {
  return { name: env.COLLEGE_NAME?.trim() || "New Age", seal: env.COLLEGE_SEAL?.trim() || "NA" };
}

const LABELS: Record<Lang, { skip: string; language: string }> = {
  en: { skip: "Skip to content", language: "Language" },
  hi: { skip: "सामग्री पर जाएँ", language: "भाषा" },
};

// The applicant shell for sign-in pages. The language links keep the rest of the address (which form, which
// error) and change only the language; a staff page passes only English.
export function SignInFrame({ lang, path, query = {}, only, children }: { lang: Lang; path: string; query?: Record<string, string | undefined>; only?: Lang[]; children: ReactNode }) {
  const c = college();
  const href = (l: Lang): string => {
    const q = new URLSearchParams(Object.entries(query).filter((e): e is [string, string] => Boolean(e[1])));
    if (l !== "en") q.set("lang", l);
    const s = q.toString();
    return s ? `${path}?${s}` : path;
  };
  const all = [{ code: "en" as const, label: "English" }, { code: "hi" as const, label: "हिन्दी" }].filter((o) => !only || only.includes(o.code));
  return (
    <PortalShell lang={lang} college={c.name} seal={c.seal} skipLabel={LABELS[lang].skip} languageLabel={LABELS[lang].language} languages={all.map((o) => ({ ...o, href: href(o.code) }))}>
      {children}
    </PortalShell>
  );
}

// "Log out on this device": one POST, no client script.
export function LogOut({ label = "Log out on this device", variant = "secondary" }: { label?: string; variant?: "secondary" | "quiet" }) {
  return (
    <form method="post" action="/sign-out">
      <Button type="submit" variant={variant}>{label}</Button>
    </form>
  );
}
