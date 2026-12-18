import type { ReactNode } from "react";
import { PortalShell } from "../../../components/shell/portal-shell";
import type { Content, Theme } from "../content";

export function PortalFrame({ theme, c, page, signedIn, action, children }: { theme: Theme; c: Content; page: "portal" | "start"; signedIn?: boolean; action?: ReactNode; children: ReactNode }) {
  return (
    <PortalShell
      lang={c.lang}
      theme={theme}
      college={c.college}
      seal={c.seal}
      skipLabel={c.portal.skip}
      languageLabel={c.portal.languageLabel}
      navLabel={c.portal.navLabel}
      languages={[
        { code: "en", label: "English", href: `/design/${theme}-en/${page}` },
        { code: "hi", label: "हिन्दी", href: `/design/${theme}-hi/${page}` },
      ]}
      nav={signedIn ? c.portal.nav.map((n, i) => ({ ...n, href: i === 0 ? `/design/${theme}-${c.lang}/portal` : `#${n.icon}`, current: i === 0 })) : undefined}
      action={action}
    >
      {children}
    </PortalShell>
  );
}
