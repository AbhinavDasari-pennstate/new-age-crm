import type { ReactNode } from "react";
import { MarginRow, PageHeader } from "../components/ui/margin";
import { StatusText } from "../components/ui/status-text";
import type { Lang } from "./messages";
import { merit } from "./merit-copy";
import type { SessionData } from "@newage/core/auth";
import { StaffFrame } from "./staff-frame";

// What the three merit list pages share: the frame, and the one line a person who may not open a page is told.
export const LINK = "inline-flex min-h-11 min-w-11 items-center font-semibold text-pri underline underline-offset-4";

export function meritFrame(session: SessionData, roles: string[], title: string, children: ReactNode) {
  return (
    <StaffFrame session={session} roles={roles} current="/staff/merit" title={title}>
      {children}
    </StaffFrame>
  );
}

export function meritRefused(session: SessionData, roles: string[], lang: Lang, title: string, text: string, code?: string) {
  const t = merit(lang);
  const mfa = code === "mfa_required";
  return meritFrame(
    session,
    roles,
    title,
    <>
      <PageHeader title={title} hideTitleOnPhone />
      <MarginRow columnClassName="pt-2">
        <p role="status" className="text-lead">
          <StatusText tone="warn">{mfa ? t("mlUnfinished") : text}</StatusText>
        </p>
        {mfa ? <a href="/staff/mfa" className={LINK}>{t("finish")}</a> : null}
      </MarginRow>
    </>,
  );
}
