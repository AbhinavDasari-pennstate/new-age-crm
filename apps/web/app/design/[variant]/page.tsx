import { notFound } from "next/navigation";
import { Button, IconButton } from "../../../components/ui/button";
import { DataTable } from "../../../components/ui/data-table";
import { Figures } from "../../../components/ui/figures";
import { Input, TelInput } from "../../../components/ui/input";
import { LanguageToggle } from "../../../components/ui/language-toggle";
import { LetterHeading, LetterLine, MarginHeading, MarginNote, MarginPage, MarginRow } from "../../../components/ui/margin";
import { MarginItem, MarginList } from "../../../components/ui/margin-list";
import { StatusText } from "../../../components/ui/status-text";
import { cn } from "../../../lib/cn";
import { content, parseVariant, seatMatrix, type Theme } from "../content";

const palette: { name: string; role: string; swatch: string; hex: Record<Theme, string> }[] = [
  { name: "Mulberry", role: "The margin, primary actions, headings", swatch: "bg-mar", hex: { light: "#702846", dark: "#5F2039" } },
  { name: "Blush", role: "Open rows, shaded cells, active nav", swatch: "bg-tint", hex: { light: "#F5E5E9", dark: "#4A2236" } },
  { name: "Porcelain", role: "The page", swatch: "bg-bg", hex: { light: "#FCFBF8", dark: "#17161A" } },
  { name: "Ink", role: "Text", swatch: "bg-ink", hex: { light: "#242329", dark: "#F1EDEA" } },
  { name: "Eucalyptus", role: "Done, verified, received", swatch: "bg-ok", hex: { light: "#246B58", dark: "#7CCBB3" } },
  { name: "Amber", role: "Waiting on someone", swatch: "bg-warn", hex: { light: "#84490A", dark: "#E9B872" } },
  { name: "Brick", role: "Needs action now, used rarely", swatch: "bg-hot", hex: { light: "#9E2B25", dark: "#F2A08F" } },
];

const navLink = "flex min-h-11 min-w-11 items-center rounded-na px-2 font-semibold text-pri hover:underline";

export default async function Components({ params }: { params: Promise<{ variant: string }> }) {
  const { variant } = await params;
  const v = parseVariant(variant);
  if (!v) notFound();
  const c = content(v.lang);
  const matrix = seatMatrix(v.lang);
  const base = `/design/${variant}`;
  const other = { theme: v.theme === "light" ? "dark" : "light", lang: v.lang === "en" ? "hi" : "en" } as const;
  const first = c.myDay.queue.slice(0, 3);

  return (
    <div data-theme={v.theme} className="min-h-dvh bg-bg text-ink">
      <MarginPage as="main" className="min-h-dvh pb-16">
        <MarginRow margin={<MarginNote strong="d4">{v.theme}</MarginNote>} marginClassName="pt-5" columnClassName="pt-3">
          <h1 className="font-serif text-title-sm font-semibold tracking-[-0.025em] md:text-title">The Margin</h1>
          <p className="mt-0.5 font-serif text-lead text-mut md:text-field">
            Tokens, components and shells for the New Age staff app and applicant portal.
          </p>
          <nav aria-label="Gallery" className="mt-2 -ml-2 flex flex-wrap gap-x-2">
            <a className={navLink} href={`/design/${other.theme}-${v.lang}`}>
              {other.theme === "dark" ? "Dark theme" : "Light theme"}
            </a>
            <a className={navLink} href={`/design/${v.theme}-${other.lang}`} lang={other.lang} hrefLang={other.lang}>
              {other.lang === "hi" ? "हिन्दी" : "English"}
            </a>
            <a className={navLink} href={`${base}/staff`}>
              Staff: My Day
            </a>
            <a className={navLink} href={`${base}/seats`}>
              Staff: Seat matrix
            </a>
            <a className={navLink} href={`${base}/portal`}>
              Portal: letter
            </a>
            <a className={navLink} href={`${base}/start`}>
              Portal: parent start
            </a>
          </nav>
        </MarginRow>

        <MarginHeading count={palette.length}>Colour</MarginHeading>
        {palette.map((p) => (
          <MarginRow key={p.name} align="center" margin={p.hex[v.theme]}>
            <div className="flex min-h-12 items-center gap-3 border-t border-rule">
              <span aria-hidden="true" className={cn("size-8 flex-none rounded-na border border-line2", p.swatch)} />
              <span>
                <b className="font-semibold">{p.name}</b>
                <span className="block text-note text-mut">{p.role}</span>
              </span>
            </div>
          </MarginRow>
        ))}

        <MarginHeading>Type</MarginHeading>
        <div lang={c.lang}>
          <MarginRow align="center" margin={<MarginNote strong="36 / 27 px">serif 600</MarginNote>}>
            <p className="border-t border-rule py-2 font-serif text-title-sm font-semibold tracking-[-0.025em] md:text-title">{c.portal.title}</p>
          </MarginRow>
          <MarginRow align="center" margin={<MarginNote strong="18 px">serif 600</MarginNote>}>
            <p className="border-t border-rule py-2 font-serif text-section font-semibold text-pri">{c.myDay.groups[0]?.label}</p>
          </MarginRow>
          <MarginRow align="center" margin={<MarginNote strong="17 px">serif 600</MarginNote>}>
            <p className="border-t border-rule py-2 font-serif text-name font-semibold">{c.myDay.queue[1]?.name}</p>
          </MarginRow>
          <MarginRow align="center" margin={<MarginNote strong="15 px">sans 400</MarginNote>}>
            <p className="border-t border-rule py-2 text-lead">{c.portal.after.lines[0]?.text}</p>
          </MarginRow>
          <MarginRow align="center" margin={<MarginNote strong="14 px">sans 400</MarginNote>}>
            <p className="border-t border-rule py-2 text-body">{c.myDay.queue[0]?.detail}</p>
          </MarginRow>
          <MarginRow align="center" margin={<MarginNote strong="12.5 px">sans 400</MarginNote>}>
            <p className="border-t border-rule py-2 text-note text-mut">{c.myDay.brief[2]?.compare}</p>
          </MarginRow>
        </div>

        <MarginHeading>The margin</MarginHeading>
        <MarginRow align="center" margin={<MarginNote strong="74 px">phone</MarginNote>}>
          <p className="border-t border-rule py-2">Below 768 px. Holds a time and one short line.</p>
        </MarginRow>
        <MarginRow align="center" margin={<MarginNote strong="132 px">desk</MarginNote>}>
          <p className="border-t border-rule py-2">From 768 px. Holds a day, a time and how late it is.</p>
        </MarginRow>
        <MarginRow align="center" margin={<MarginNote strong="180 px">tables</MarginNote>}>
          <p className="border-t border-rule py-2">From 1024 px on tables and reports, so a change note fits beside its row.</p>
        </MarginRow>

        <MarginHeading>Buttons</MarginHeading>
        <div lang={c.lang}>
          <MarginRow align="center" margin={<MarginNote strong="48 / 44 px">phone / desk</MarginNote>}>
            <div className="flex flex-wrap items-center gap-2 border-t border-rule py-3">
              <Button variant="primary" icon="phone">
                {c.actions.callNow}
              </Button>
              <Button icon="chat">{c.actions.whatsapp}</Button>
              <Button>{c.actions.logOutcome}</Button>
              <Button variant="quiet">{c.actions.reschedule}</Button>
              <IconButton icon="bell" label={c.actions.notifications} />
            </div>
          </MarginRow>
          <MarginRow align="center" margin="disabled">
            <div className="flex flex-wrap items-center gap-2 border-t border-rule py-3">
              <Button variant="primary" disabled>
                {c.start.send}
              </Button>
              <Button disabled>{c.actions.snooze}</Button>
            </div>
          </MarginRow>
          <MarginRow align="center" margin="wide">
            <div className="max-w-[358px] border-t border-rule py-3">
              <Button variant="primary" wide>
                {c.portal.action}
              </Button>
            </div>
          </MarginRow>
        </div>

        <MarginHeading>Inputs</MarginHeading>
        <div lang={c.lang}>
          <MarginRow margin={<MarginNote strong="48 px">text</MarginNote>} marginClassName="pt-11">
            <div className="max-w-[358px] border-t border-rule py-3">
              <Input label={c.parts.nameLabel} defaultValue={c.parts.nameValue} name="name" autoComplete="name" />
            </div>
          </MarginRow>
          <MarginRow margin={<MarginNote strong="+91">tel, numeric</MarginNote>} marginClassName="pt-11">
            <div className="max-w-[358px] border-t border-rule py-3">
              <TelInput label={c.start.mobileLabel} placeholder={c.start.mobilePlaceholder} hint={c.start.mobileHint} name="mobile" />
            </div>
          </MarginRow>
          <MarginRow margin={<MarginNote strong="+91">with an error</MarginNote>} marginClassName="pt-11">
            <div className="max-w-[358px] border-t border-rule py-3">
              <TelInput label={c.start.mobileLabel} defaultValue="98765" error={c.start.mobileError} name="mobile-check" />
            </div>
          </MarginRow>
        </div>

        <MarginHeading>Status text</MarginHeading>
        <div lang={c.lang}>
          {c.parts.statuses.map((s) => (
            <MarginRow key={s.label} align="center" margin={s.tone}>
              <p className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 border-t border-rule py-2 md:max-w-[520px]">
                <span>{s.label}</span>
                <StatusText tone={s.tone}>{s.status}</StatusText>
              </p>
            </MarginRow>
          ))}
        </div>

        <MarginHeading>Language toggle</MarginHeading>
        <MarginRow align="center" margin="links, no script">
          <div className="border-t border-rule py-1">
            <LanguageToggle
              current={c.lang}
              label={c.portal.languageLabel}
              className="-ml-1.5"
              options={[
                { code: "en", label: "English", href: `/design/${v.theme}-en` },
                { code: "hi", label: "हिन्दी", href: `/design/${v.theme}-hi` },
              ]}
            />
          </div>
        </MarginRow>

        <MarginHeading count={first.length}>Margin list</MarginHeading>
        <div lang={c.lang}>
          <MarginList defaultOpen={first[0]?.id}>
            {first.map((q) => (
              <MarginItem
                key={q.id}
                value={q.id}
                margin={
                  <MarginNote strong={q.time} short={q.timeShort}>
                    {q.late}
                  </MarginNote>
                }
                name={q.name}
                line={q.line}
                context={q.context}
                detail={q.detail}
                actions={
                  <>
                    <Button variant="primary" icon="phone">
                      {c.actions.callNow}
                    </Button>
                    <Button icon="chat">{c.actions.whatsapp}</Button>
                    <Button>{c.actions.logOutcome}</Button>
                    <Button>{c.actions.snooze}</Button>
                  </>
                }
              />
            ))}
          </MarginList>
        </div>

        <MarginHeading>Figures</MarginHeading>
        <div lang={c.lang}>
          <MarginRow>
            <div className="max-w-[316px]">
              {/* Linked, so the e2e axe gate also covers the href branch. */}
              <Figures items={c.myDay.brief.map((f) => ({ ...f, href: "#figures" }))} />
            </div>
          </MarginRow>
        </div>

        <MarginHeading>Letter</MarginHeading>
        <div lang={c.lang}>
          <LetterHeading tone="done">{c.portal.received.heading}</LetterHeading>
          {c.portal.received.lines.map((line) => (
            <LetterLine key={line.date} date={line.date}>
              {line.text}
            </LetterLine>
          ))}
          <LetterHeading>{c.portal.remains.heading}</LetterHeading>
          <div className="margin-wash">
            {c.portal.remains.lines.map((line) => (
              <LetterLine key={line.date} date={line.date}>
                <b>{line.strong}</b>
                {line.text}
              </LetterLine>
            ))}
          </div>
        </div>

        <MarginHeading count={matrix.rows.length}>Table</MarginHeading>
        <div lang={c.lang} className="pt-2">
          <DataTable caption={c.seats.caption} labelHeading={c.seats.programme} marginHeading={c.seats.changed} groups={matrix.groups} rows={matrix.rows} />
        </div>
      </MarginPage>
    </div>
  );
}
