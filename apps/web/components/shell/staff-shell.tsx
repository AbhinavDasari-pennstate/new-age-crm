import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Button, IconButton, IconLink } from "../ui/button";
import { Icon } from "../ui/icon";
import { columnCell, marginCell, marginGrid, MarginPage } from "../ui/margin";
import { BottomNav, type BottomNavItem } from "./bottom-nav";
import type { NavGroup } from "./staff-nav";

export type StaffShellLabels = {
  brand: string;
  skip: string;
  mainNav: string;
  bottomNav: string;
  search: string;
  searchPlaceholder: string;
  ask: string;
};

export const staffShellLabels: StaffShellLabels = {
  brand: "New Age",
  skip: "Skip to content",
  mainNav: "Main",
  bottomNav: "Sections",
  search: "Search",
  searchPlaceholder: "Search leads, phones, applications",
  ask: "Ask New Age",
};

export type StaffUser = { name: string; initials: string; role: string };

/*
  Staff app shell.

  Desk (1024px and up): a quiet sidebar with the nav groups, then the page. The page is a Margin
  page: the top bar and every row share one mulberry margin. The top bar holds search, the Ask New
  Age button and the page's own actions; its margin cell holds the date and time the page is as of.

  Phone: no sidebar. The top bar shows the page title and icon actions, and a bottom nav holds up
  to five places (Ask is one of them).
*/
export function StaffShell({
  lang = "en",
  theme,
  labels = staffShellLabels,
  groups,
  currentHref,
  user,
  stamp,
  title,
  actions,
  phoneActions,
  bottomNav,
  wide,
  searchAction = "/search",
  phoneSearchHref,
  showAsk = true,
  userFoot,
  children,
}: {
  lang?: string;
  // Force a theme on this subtree. Leave unset to follow the page.
  theme?: "light" | "dark";
  labels?: StaffShellLabels;
  groups: NavGroup[];
  currentHref: string;
  user: StaffUser;
  // Margin cell of the top bar: the date and time this page is as of.
  stamp?: ReactNode;
  // Page title, shown in the top bar on phones.
  title: ReactNode;
  // Page actions in the top bar from 768px up (Add lead, Notifications).
  actions?: ReactNode;
  // Icon actions in the top bar on phones.
  phoneActions?: ReactNode;
  bottomNav: BottomNavItem[];
  // Use the wide margin (tables and reports).
  wide?: boolean;
  searchAction?: string;
  // Where the phone's search button goes. Without it the button is a placeholder, as in the design gallery.
  phoneSearchHref?: string;
  // The Ask New Age button. A real screen hides it until Ask has something to answer with.
  showAsk?: boolean;
  // Under the person's name in the sidebar (sign out).
  userFoot?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div lang={lang} data-theme={theme} className="min-h-dvh bg-bg text-ink lg:grid lg:grid-cols-[var(--na-sidebar)_minmax(0,1fr)]">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-na focus:bg-paper focus:px-4 focus:py-3 focus:font-semibold focus:text-pri"
      >
        {labels.skip}
      </a>

      <aside aria-label={labels.brand} className="sticky top-0 hidden h-dvh flex-col gap-0.5 overflow-y-auto border-r border-nav-line bg-nav-bg px-3 py-[18px] text-nav-ink lg:flex">
        <div className="flex items-center gap-[9px] px-2.5 pt-1.5 pb-8 font-serif text-brand font-semibold tracking-[-0.04em] text-nav-hi">
          <Icon name="margin" className="!size-6" />
          {labels.brand}
        </div>
        <nav aria-label={labels.mainNav} className="flex flex-col gap-0.5">
          {groups.map((group) => (
            <ul key={group.label} aria-label={group.label} className="flex flex-col gap-0.5">
              {group.items.map((item) => {
                const on = item.href === currentHref;
                return (
                  <li key={item.href}>
                    <a
                      href={item.href}
                      aria-current={on ? "page" : undefined}
                      className={cn(
                        "flex min-h-11 items-center gap-2.5 rounded-na px-2.5 text-lead hover:bg-tint hover:text-tint-ink focus-visible:outline-nav-hi",
                        on ? "bg-tint font-semibold text-tint-ink" : "font-medium",
                      )}
                    >
                      <Icon name={item.icon} />
                      {item.label}
                      {item.count !== undefined ? (
                        <span className={cn("ml-auto text-note font-semibold", item.urgent && "text-hot")}>{item.count}</span>
                      ) : null}
                    </a>
                  </li>
                );
              })}
            </ul>
          ))}
        </nav>
        <div className="mt-auto border-t border-line px-2.5 pt-[18px] pb-2.5 text-small leading-[1.3]">
          <div className="flex items-center gap-2.5">
            <span aria-hidden="true" className="grid size-[34px] flex-none place-items-center rounded-full bg-tint font-semibold text-tint-ink">
              {user.initials}
            </span>
            <span>
              <b className="block font-semibold">{user.name}</b>
              <span className="block text-note text-nav-mut">{user.role}</span>
            </span>
          </div>
          {userFoot ? <div className="mt-2">{userFoot}</div> : null}
        </div>
      </aside>

      <MarginPage wide={wide} className="flex min-h-dvh min-w-0 flex-col">
        <div data-install-line="" />
        <header className={cn(marginGrid, "min-h-16 flex-none items-center py-2 md:min-h-[60px]")}>
          <div className={marginCell}>{stamp}</div>
          <div className={cn(columnCell, "flex items-center gap-2.5")}>
            {/* One very long word (Communications) does not fit beside the search and add buttons of a phone at the title size. */}
            <h1 className={cn("font-serif font-semibold tracking-[-0.025em] md:hidden", typeof title === "string" && /\S{13}/.test(title) ? "text-name" : "text-title-sm")}>
              {title}
            </h1>
            {/* Posted, never GET: what is typed here can be a name or a phone number and must not land in the address. */}
            <form role="search" method="post" action={searchAction} className="hidden md:block">
              <input type="hidden" name="intent" value="search" />
              <label className="flex h-11 w-[340px] max-w-full items-center gap-2 rounded-na border border-edge bg-paper px-3 text-mut focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--na-focus)]">
                <Icon name="search" />
                <span className="sr-only">{labels.search}</span>
                <input type="search" name="q" autoComplete="off" placeholder={labels.searchPlaceholder} className="min-w-0 flex-1 bg-transparent text-body text-ink outline-none" />
              </label>
            </form>
            <div className="flex-1" />
            <div className="hidden items-center gap-2.5 md:flex">
              {showAsk ? <Button icon="ask">{labels.ask}</Button> : null}
              {actions}
            </div>
            <div className="flex items-center gap-2 md:hidden">
              {phoneSearchHref ? <IconLink icon="search" label={labels.search} href={phoneSearchHref} /> : <IconButton icon="search" label={labels.search} />}
              {phoneActions}
            </div>
          </div>
        </header>

        <main id="content" className="flex-1 pb-8">
          {children}
        </main>

        <BottomNav items={bottomNav} label={labels.bottomNav} className="sticky bottom-0 z-20 lg:hidden" />
      </MarginPage>
    </div>
  );
}
