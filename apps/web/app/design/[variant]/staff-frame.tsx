import type { ReactNode } from "react";
import type { NavGroup } from "../../../components/shell/staff-nav";
import { StaffShell } from "../../../components/shell/staff-shell";
import { Button, IconButton } from "../../../components/ui/button";
import { MarginNote } from "../../../components/ui/margin";
import type { Content, Theme } from "../content";

// The counsellor's view of the staff shell, as drawn in the approved frames.
export function StaffFrame({ base, theme, c, current, title, wide, children }: { base: string; theme: Theme; c: Content; current: "myDay" | "seatMatrix"; title: string; wide?: boolean; children: ReactNode }) {
  const href = { myDay: `${base}/staff`, seatMatrix: `${base}/seats` };
  const groups: NavGroup[] = [
    { label: c.nav.home, items: [{ label: c.nav.myDay, href: href.myDay, icon: "home" }] },
    {
      label: c.nav.leads,
      items: [
        { label: c.nav.leads, href: "#leads", icon: "user", count: 3 },
        { label: c.nav.followUps, href: "#follow-ups", icon: "flag", count: 4, urgent: true },
      ],
    },
    {
      label: c.nav.applications,
      items: [
        { label: c.nav.applications, href: "#applications", icon: "doc" },
        { label: c.nav.seatMatrix, href: href.seatMatrix, icon: "matrix" },
      ],
    },
    {
      label: c.nav.engage,
      items: [
        { label: c.nav.inbox, href: "#inbox", icon: "inbox", count: 6 },
        { label: c.nav.events, href: "#events", icon: "calendar" },
      ],
    },
  ];
  return (
    <StaffShell
      lang={c.lang}
      theme={theme}
      labels={c.shell}
      groups={groups}
      currentHref={href[current]}
      user={c.user}
      stamp={<MarginNote strong={c.stamp.strong}>{c.stamp.rest}</MarginNote>}
      title={title}
      wide={wide}
      actions={
        <>
          <Button variant="primary" icon="plus">
            {c.actions.addLead}
          </Button>
          <IconButton icon="bell" label={c.actions.notifications} />
        </>
      }
      phoneActions={<IconButton icon="plus" label={c.actions.addLead} />}
      bottomNav={[
        { label: c.nav.myDay, href: href.myDay, icon: "home", current: current === "myDay" },
        { label: c.nav.leads, href: "#leads", icon: "user" },
        { label: c.nav.inbox, href: "#inbox", icon: "inbox" },
        { label: c.nav.followUps, href: "#follow-ups", icon: "flag" },
        { label: c.nav.ask, href: "#ask", icon: "ask" },
      ]}
    >
      {children}
    </StaffShell>
  );
}
