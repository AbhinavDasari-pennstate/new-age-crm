import { redirect } from "next/navigation";
import { MarginRow, PageHeader } from "../../components/ui/margin";
import { Button } from "../../components/ui/button";
import { StatusText } from "../../components/ui/status-text";
import type { Lang } from "../../lib/messages";
import { aalOf, api, requireSession } from "../../lib/session-server";
import { mtext } from "../../lib/myday-copy";
import { otext } from "../../lib/overview-copy";
import { apps } from "../../lib/applications-copy";
import { st } from "../../lib/scrutiny-copy";
import { merit, mfill } from "../../lib/merit-copy";
import { fmtCount } from "../../lib/count";
import { pay } from "../../lib/payments-copy";
import { importsOn } from "../../lib/import-store";
import { canCheckIdentity, canImport, canManageUsers, canOpenApplications, canOpenMyDay, canOpenOverview, canScrutinise, canSetup, countsPayments, homeFor, notOnPhone, overviewIsHome, frameText, roleName, StaffFrame, staffLang } from "../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; aal: string; roles?: string[] };

const COPY: Record<Lang, { title: string; roles: (r: string) => string; none: string; noAccess: string; unfinished: string; finish: string; users: string; setup: string }> = {
  en: {
    title: "Staff",
    roles: (r) => `Your roles: ${r}.`,
    none: "none yet",
    noAccess: "This account has no staff access yet. Ask your administrator.",
    unfinished: "Your authenticator step is not finished, so some details are hidden.",
    finish: "Finish the authenticator step",
    users: "Users and Roles",
    setup: "Programmes and Intakes",
  },
  hi: {
    title: "स्टाफ़",
    roles: (r) => `आपकी भूमिकाएँ: ${r}।`,
    none: "अभी कोई नहीं",
    noAccess: "इस खाते को अभी स्टाफ़ की पहुँच नहीं मिली है। अपने एडमिन से पूछें।",
    unfinished: "आपका ऑथेंटिकेटर सेट नहीं हुआ है, इसलिए कुछ जानकारी छिपी है।",
    finish: "ऑथेंटिकेटर सेट करें",
    users: "उपयोगकर्ता और भूमिकाएँ",
    setup: "कार्यक्रम और सत्र",
  },
};

export default async function StaffHome() {
  const session = await requireSession("staff");
  const lang = staffLang(session);
  const c = COPY[lang];
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const unfinished = who.kind === "staff" && aalOf(session) !== "aal2";
  // Sign-in lands here; a scrutiny officer's home is their queue, merit and offers go to the list of applications.
  const home = homeFor(roles);
  if (!unfinished && home) redirect(home);
  // The director's phone bar is full: Merit Lists is reached from here, with the drafts that wait.
  const showMerit = notOnPhone(roles, "merit_lists");
  const waiting = showMerit ? await api<number>(session, "merit_waiting").catch(() => 0) : 0;
  // Payments is not on a director's phone either: it is reached from here, with what waits for them.
  const showPayments = notOnPhone(roles, "payments");
  const needsYou = showPayments && countsPayments(roles) ? await api<number>(session, "payment_attention").catch(() => 0) : 0;
  // For the roles whose home is the Overview it is the first button; for an administrator or team lead it is one more, after the page they work from.
  const overviewButton = (
    <p className="mt-3">
      <Button variant={overviewIsHome(roles) ? "primary" : "secondary"} asChild>
        <a href="/staff/overview">{otext(lang, "navOverview")}</a>
      </Button>
    </p>
  );
  return (
    <StaffFrame session={session} roles={roles} current="/staff" title={c.title}>
      <PageHeader title={c.title} sub={who.kind === "staff" ? c.roles(roles.length ? roles.map((r) => roleName(r, lang)).join(", ") : c.none) : undefined} hideTitleOnPhone />
      <MarginRow columnClassName="pt-2">
        {who.kind !== "staff" ? (
          <p role="status" className="text-lead">
            <StatusText tone="warn">{c.noAccess}</StatusText>
          </p>
        ) : null}
        {unfinished ? (
          <p role="status" className="text-lead">
            <StatusText tone="warn">{c.unfinished}</StatusText>
          </p>
        ) : null}
        {unfinished ? (
          <p>
            <Button variant="quiet" asChild>
              <a href="/staff/mfa">{c.finish}</a>
            </Button>
          </p>
        ) : null}
        {overviewIsHome(roles) && canOpenOverview(roles) ? overviewButton : null}
        {canOpenMyDay(roles) ? (
          <p className="mt-3">
            <Button variant={overviewIsHome(roles) ? "secondary" : "primary"} asChild>
              <a href="/staff/my-day">{mtext(lang, "navMyDay")}</a>
            </Button>
          </p>
        ) : null}
        {/* Not on the phone bar of a director, team lead or counsellor, so it has a button here. */}
        {canOpenApplications(roles) ? (
          <p className="mt-3">
            <Button variant="secondary" asChild>
              <a href="/staff/applications">{apps(lang)("title")}</a>
            </Button>
          </p>
        ) : null}
        {canScrutinise(roles) ? (
          <p className="mt-3">
            <Button variant="secondary" asChild>
              <a href="/staff/scrutiny">{st(lang)("title")}</a>
            </Button>
          </p>
        ) : null}
        {canCheckIdentity(roles) ? (
          <p className="mt-3">
            <Button variant="secondary" asChild>
              <a href="/staff/claims">{frameText(lang).claims}</a>
            </Button>
          </p>
        ) : null}
        {canManageUsers(roles) ? (
          <p className="mt-3">
            <Button variant={canOpenMyDay(roles) || overviewIsHome(roles) ? "secondary" : "primary"} asChild>
              <a href="/staff/users">{c.users}</a>
            </Button>
          </p>
        ) : null}
        {canSetup(roles) ? (
          <p className="mt-3">
            <Button variant="secondary" asChild>
              <a href="/staff/setup">{c.setup}</a>
            </Button>
          </p>
        ) : null}
        {canImport(roles) && importsOn() ? (
          <p className="mt-3">
            <Button variant="secondary" asChild>
              <a href="/staff/imports">{mtext(lang, "navImports")}</a>
            </Button>
          </p>
        ) : null}
        {showMerit ? (
          <p className="mt-3">
            <Button variant="secondary" asChild>
              <a href="/staff/merit">{waiting ? mfill(merit(lang)("meritWaiting"), { n: fmtCount(waiting) }) : merit(lang)("meritTitle")}</a>
            </Button>
          </p>
        ) : null}
        {showPayments ? (
          <p className="mt-3">
            <Button variant="secondary" wrap asChild>
              <a href="/staff/payments">{needsYou ? pay(lang, "s_home", { n: fmtCount(needsYou) }) : pay(lang, "title")}</a>
            </Button>
          </p>
        ) : null}
        {notOnPhone(roles, "seat_matrix") ? (
          <p className="mt-3">
            <Button variant="secondary" asChild>
              <a href="/staff/seat-matrix">{merit(lang)("title")}</a>
            </Button>
          </p>
        ) : null}
        {!overviewIsHome(roles) && canOpenOverview(roles) ? overviewButton : null}
      </MarginRow>
    </StaffFrame>
  );
}
