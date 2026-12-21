import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { LanguageToggle, type LanguageOption } from "../ui/language-toggle";
import { columnCell, marginGrid } from "../ui/margin";
import { BottomNav, type BottomNavItem } from "./bottom-nav";

/*
  Applicant portal shell, built for a low-end Android phone first.

  The page reads as a letter from the college: the college seal sits at the head of the margin,
  dates run down it, and the text sits in the reading column. One primary action stays fixed above
  the bottom nav, so the next step is always one tap away.

  Everything here renders on the server. The language switch is two links, so the shell adds no
  client JavaScript to an applicant route.
*/
export function PortalShell({
  lang,
  theme,
  college,
  seal,
  languages,
  languageLabel = "Language",
  skipLabel = "Skip to content",
  nav,
  navLabel = "Sections",
  action,
  children,
}: {
  lang: string;
  // Force a theme on this subtree. Leave unset to follow the page.
  theme?: "light" | "dark";
  // The college's name, in the page language.
  college: string;
  // Two or three letters for the head of the margin, for example "HU".
  seal: string;
  languages: LanguageOption[];
  languageLabel?: string;
  skipLabel?: string;
  // Home, Documents, Pay, Messages, Help. Leave out before sign-in.
  nav?: BottomNavItem[];
  navLabel?: string;
  // The fixed primary action slot. Pass one wide primary Button or link.
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div lang={lang} data-theme={theme} className="min-h-dvh bg-bg text-ink">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-na focus:bg-paper focus:px-4 focus:py-3 focus:font-semibold focus:text-pri"
      >
        {skipLabel}
      </a>
      <div className="margin-band flex min-h-dvh flex-col md:mx-auto md:max-w-[640px] md:border-x md:border-line">
        <div data-install-line="" />
        <header className={cn(marginGrid, "h-16 flex-none items-center")}>
          <div aria-hidden="true" className="text-center font-serif text-[20px] font-semibold tracking-[-1px] text-mar-ink">
            {seal}
          </div>
          <div className={cn(columnCell, "flex items-center gap-1.5")}>
            <span className="font-serif text-body font-semibold md:text-lead">{college}</span>
            <LanguageToggle options={languages} current={lang} label={languageLabel} className="ml-auto" />
          </div>
        </header>

        <main id="content" className="flex-1 pb-6">
          {children}
        </main>

        {action || nav ? (
          <div className="sticky bottom-0 z-20">
            {action ? <div className="border-t border-line bg-paper px-4 py-2.5">{action}</div> : null}
            {nav ? <BottomNav items={nav} label={navLabel} /> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
