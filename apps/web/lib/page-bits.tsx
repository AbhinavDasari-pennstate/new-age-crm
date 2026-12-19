import type { ReactNode } from "react";
import { Input } from "../components/ui/input";
import { StatusText, type StatusTone } from "../components/ui/status-text";
import type { Admissions } from "./config";
import type { Lang } from "./messages";

// The small pieces the parent and claim pages share: the page heading, a line that says what happened, and the date of birth
// as three plain boxes (no script, so the form works wherever the page does).
export function H1({ children }: { children: ReactNode }) {
  return <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em] text-balance">{children}</h1>;
}

export function Say({ tone = "plain", alert, children }: { tone?: StatusTone; alert?: boolean; children: ReactNode }) {
  return (
    <p role={alert ? "alert" : "status"} className="my-2 text-lead">
      <StatusText tone={tone}>{children}</StatusText>
    </p>
  );
}

const DOB: Record<Lang, { day: string; month: string; year: string }> = {
  en: { day: "Day", month: "Month", year: "Year" },
  hi: { day: "दिन", month: "महीना", year: "वर्ष" },
};

export function DobFields({ lang, legend, hint, error, defaults }: { lang: Lang; legend: string; hint?: string; error?: ReactNode; defaults?: { day?: string; month?: string; year?: string } }) {
  const c = DOB[lang];
  return (
    <fieldset>
      <legend className="mb-1.5 block text-lead font-semibold">{legend}</legend>
      <div className="grid grid-cols-3 gap-3">
        <Input name="dob_day" label={c.day} inputMode="numeric" autoComplete="off" maxLength={2} required defaultValue={defaults?.day} invalid={!!error} />
        <Input name="dob_month" label={c.month} inputMode="numeric" autoComplete="off" maxLength={2} required defaultValue={defaults?.month} invalid={!!error} />
        <Input name="dob_year" label={c.year} inputMode="numeric" autoComplete="off" maxLength={4} required defaultValue={defaults?.year} invalid={!!error} />
      </div>
      {error ? <p className="mt-2 text-small font-semibold text-hot">{error}</p> : hint ? <p className="mt-2 text-small text-mut">{hint}</p> : null}
    </fieldset>
  );
}

/** The admissions office's phone and email as links, for a message that says to ask the office: a person on a phone can tap to call. */
export function AdmissionsLinks({ contact }: { contact: Admissions | null }) {
  if (!contact) return null;
  const linkClass = "inline-grid min-h-11 content-center text-pri underline underline-offset-4";
  return (
    <p className="mb-3 flex flex-col">
      {contact.phone ? (
        <a className={linkClass} href={`tel:${contact.phone.replace(/[^\d+]/g, "")}`}>
          {contact.phone}
        </a>
      ) : null}
      {contact.email ? (
        <a className={linkClass} href={`mailto:${contact.email}`}>
          {contact.email}
        </a>
      ) : null}
    </p>
  );
}
