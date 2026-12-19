import { countPublicPage } from "@newage/core/public-counts";
import type { ReactNode } from "react";
import { PortalShell } from "../components/shell/portal-shell";
import type { BottomNavItem } from "../components/shell/bottom-nav";
import { PublicFooter } from "./footer";
import { withQuery } from "./http";
import type { Lang } from "./messages";
import { college } from "./portal";

// The shell every public page uses (no sign-in, no cookie, no script of ours except where a page says so). Language is
// carried by the address (?lang=hi), because there is no cookie to remember it in.

export const link = (lang: Lang, path: string, q: Record<string, string | number | undefined> = {}): string => withQuery(path, { ...q, lang });

const NAV: Record<Lang, { label: string; home: string; programmes: string; enquire: string; privacy: string; skip: string; language: string }> = {
  en: { label: "Sections", home: "Home", programmes: "Programmes", enquire: "Enquire", privacy: "Privacy", skip: "Skip to content", language: "Language" },
  hi: { label: "अनुभाग", home: "होम", programmes: "कार्यक्रम", enquire: "पूछताछ", privacy: "गोपनीयता", skip: "सामग्री पर जाएँ", language: "भाषा" },
};
export type NavKey = "home" | "programmes" | "enquire" | "privacy";

export function PublicFrame({ lang, path, query = {}, current, children }: { lang: Lang; path: string; query?: Record<string, string | undefined>; current?: NavKey; children: ReactNode }) {
  // A page view is one added to a count for its route: no id, no cookie, no script (packages/core/src/observability/public-counts.ts).
  countPublicPage(path);
  const c = college(process.env, lang);
  const t = NAV[lang];
  const items: BottomNavItem[] = [
    { label: t.home, href: link(lang, "/"), icon: "home", current: current === "home" },
    { label: t.programmes, href: link(lang, "/programmes"), icon: "doc", current: current === "programmes" },
    { label: t.enquire, href: link(lang, "/enquire"), icon: "ask", current: current === "enquire" },
    { label: t.privacy, href: link(lang, "/privacy"), icon: "lock", current: current === "privacy" },
  ];
  const hrefFor = (l: Lang): string => withQuery(path, { ...query, lang: l });
  return (
    <PortalShell
      lang={lang}
      college={c.name}
      seal={c.seal}
      skipLabel={t.skip}
      languageLabel={t.language}
      languages={[{ code: "en", label: "English", href: hrefFor("en") }, { code: "hi", label: "हिन्दी", href: hrefFor("hi") }]}
      nav={items}
      navLabel={t.label}
    >
      {children}
      <PublicFooter lang={lang} />
    </PortalShell>
  );
}
