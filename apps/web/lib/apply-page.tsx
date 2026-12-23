import type { SessionData } from "@newage/core/auth";
import type { ReactNode } from "react";
import { Button } from "../components/ui/button";
import { PortalLinks } from "../components/portal/links";
import { MarginRow } from "../components/ui/margin";
import { at } from "./apply-copy";
import type { AppView, MyApplication, OptionsAnswer, ViewAnswer } from "./apply-view";
import { parseLang, type Lang } from "./messages";
import { H1 } from "./page-bits";
import { SignInFrame } from "./portal";
import { loadNotice } from "./public-data";
import { api, requireSession } from "./session-server";

// What the pages of an application share: who is asking, what the database answers them, and the page that says nothing was
// found. A read that fails is thrown to the error page: these pages never show a form they could not read.

export async function applicant(asked: string | undefined): Promise<{ session: SessionData; lang: Lang }> {
  const session = await requireSession("applicant");
  return { session, lang: asked ? parseLang(asked) : (session.lang ?? "en") };
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The application with its form and answers, or null when this person has no such application. */
export async function readView(session: SessionData, id: string): Promise<AppView | null> {
  if (!UUID.test(id)) return null;
  const answer = await api<ViewAnswer>(session, "get_my_application", { p_application_id: id });
  return answer.granted ? answer : null;
}

export const readOptions = (session: SessionData, leadId: string): Promise<OptionsAnswer> => api<OptionsAnswer>(session, "application_options", { p_lead_id: leadId });
export const readMine = (session: SessionData): Promise<MyApplication[]> => api<MyApplication[]>(session, "my_applications");

/** Whether this account is a parent's: the wording of the notice is theirs then. */
export async function isParent(session: SessionData): Promise<boolean> {
  return (await api<{ kind?: string } | null>(session, "my_profiles"))?.kind === "parent";
}

/** The application part of the current notice, or null when there is none to agree to. */
export async function applicationNotice(lang: Lang, parent: boolean) {
  const notice = await loadNotice(lang);
  const section = parent ? notice?.body.application_parent : notice?.body.application;
  return notice && section ? { id: notice.id, ...section } : null;
}

export function ApplyFrame({ lang, path, query = {}, children }: { lang: Lang; path: string; query?: Record<string, string | undefined>; children: ReactNode }) {
  return (
    <SignInFrame lang={lang} path={path} query={query} explicitLang>
      <PortalLinks lang={lang} />
      {children}
    </SignInFrame>
  );
}

export const accountHref = (lang: Lang): string => (lang === "hi" ? "/account?lang=hi" : "/account");

export function NothingFound({ lang }: { lang: Lang }) {
  return (
    <ApplyFrame lang={lang} path="/account">
      <MarginRow>
        <H1>{at(lang, "nothingTitle")}</H1>
        <p className="mt-2 mb-3 text-lead">{at(lang, "nothing")}</p>
        <Button variant="primary" asChild>
          <a href={accountHref(lang)}>{at(lang, "account")}</a>
        </Button>
      </MarginRow>
    </ApplyFrame>
  );
}
