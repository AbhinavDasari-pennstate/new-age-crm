import type { ReactNode } from "react";
import { PortalShell } from "../components/shell/portal-shell";
import type { BottomNavItem } from "../components/shell/bottom-nav";
import { MarginRow } from "../components/ui/margin";
import { dpoContact } from "./config";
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
const FOOT: Record<Lang, { dpo: string; dpoOf: (name: string) => string; privacy: string; accessibility: string; none: string }> = {
  en: { dpo: "Data Protection Officer", dpoOf: (n) => `${n}, Data Protection Officer`, privacy: "Privacy notice", accessibility: "Accessibility statement", none: "The college has not yet published the name of its Data Protection Officer." },
  hi: { dpo: "डेटा संरक्षण अधिकारी", dpoOf: (n) => `${n}, डेटा संरक्षण अधिकारी`, privacy: "गोपनीयता सूचना", accessibility: "सुगम्यता वक्तव्य", none: "कॉलेज ने अभी अपने डेटा संरक्षण अधिकारी का नाम प्रकाशित नहीं किया है।" },
};

export type NavKey = "home" | "programmes" | "enquire" | "privacy";

export function PublicFrame({ lang, path, query = {}, current, children }: { lang: Lang; path: string; query?: Record<string, string | undefined>; current?: NavKey; children: ReactNode }) {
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

// The Data Protection Officer's details and the two statements, at the foot of every public page (roadmap R1-M6).
export function PublicFooter({ lang }: { lang: Lang }) {
  const t = FOOT[lang];
  const dpo = dpoContact();
  return (
    <div className="mt-6">
      <MarginRow margin={<b className="block pt-[9px] font-semibold text-mar-ink">DPO</b>} columnClassName="border-t border-line pt-3">
        {dpo ? (
          <p className="text-body">
            <b className="font-semibold">{t.dpoOf(dpo.name)}</b>
            {dpo.email ? (
              <>
                <br />
                <a className="inline-grid min-h-11 content-center text-pri underline underline-offset-4" href={`mailto:${dpo.email}`}>
                  {dpo.email}
                </a>
              </>
            ) : null}
            {dpo.phone ? (
              <>
                <br />
                <a className="inline-grid min-h-11 content-center text-pri underline underline-offset-4" href={`tel:${dpo.phone.replace(/[^\d+]/g, "")}`}>
                  {dpo.phone}
                </a>
              </>
            ) : null}
          </p>
        ) : (
          <p className="text-body text-mut">{t.none}</p>
        )}
        <p className="mt-1 flex flex-wrap gap-x-4">
          <a className="inline-grid min-h-11 content-center text-pri underline underline-offset-4" href={link(lang, "/privacy")}>
            {t.privacy}
          </a>
          <a className="inline-grid min-h-11 content-center text-pri underline underline-offset-4" href={link(lang, "/accessibility")}>
            {t.accessibility}
          </a>
        </p>
      </MarginRow>
    </div>
  );
}
