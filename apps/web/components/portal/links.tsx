import { withQuery } from "../../lib/http";
import type { Lang } from "../../lib/messages";
import { pt, type PortalKey } from "../../lib/portal-copy";
import { MarginRow } from "../ui/margin";

// The signed-in pages of the portal, under the header. The one being read is said by weight and aria-current, not a shape;
// on a page under one of them none is marked, so that every link still looks like a way back.
const PAGES = [
  ["/account", "linkApplication"],
  ["/account/payments", "linkPayments"],
  ["/account/messages", "linkMessages"],
  ["/account/privacy", "linkPrivacy"],
] as const satisfies readonly (readonly [string, PortalKey])[];

export type PortalPage = (typeof PAGES)[number][0];

export function PortalLinks({ lang, current, child }: { lang: Lang; current?: PortalPage; child?: string | undefined }) {
  return (
    <MarginRow>
      <nav aria-label={pt(lang, "linksLabel")}>
        <ul className="flex flex-wrap gap-x-5">
          {PAGES.map(([path, label]) => (
            <li key={path}>
              <a
                href={withQuery(path, { child: path === "/account/privacy" ? undefined : child, lang })}
                aria-current={path === current ? "page" : undefined}
                className={`inline-flex min-h-11 min-w-11 items-center text-lead underline-offset-4 ${path === current ? "font-semibold text-ink" : "text-pri underline"}`}
              >
                {pt(lang, label)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </MarginRow>
  );
}
