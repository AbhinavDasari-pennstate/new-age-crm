import type { ElementType, ReactNode } from "react";
import { cn } from "../../lib/cn";
import { fmtCount } from "../../lib/count";

/*
  The Margin layout primitive.

  MarginPage paints one continuous mulberry band down the left. Every MarginRow inside it is a
  two-cell grid: the margin cell (times, dates, deadlines, change notes) and the reading column
  (who and why). Rows stack with no gap, so the band never breaks.

  The margin is 74px on phones and 132px from 768px up. Pass wide for tables and reports, which
  get a 180px margin on desks so a change note fits beside its row.
*/

export function MarginPage({ wide, className, children, as: Tag = "div" }: { wide?: boolean; className?: string; children: ReactNode; as?: ElementType }) {
  return <Tag className={cn("margin-band", wide && "margin-wide", className)}>{children}</Tag>;
}

export const marginGrid = "grid grid-cols-[var(--mw)_minmax(0,1fr)]";
export const marginCell = "min-w-0 pr-[9px] pl-1 text-right text-note text-mar-mut md:pr-3.5 md:pl-2.5";
export const columnCell = "min-w-0 pr-[var(--col-pr)] pl-[var(--col-pl)]";

export function MarginRow({
  margin,
  align = "top",
  className,
  marginClassName,
  columnClassName,
  children,
}: {
  // What sits in the margin for this row. Leave empty for a row with nothing to date.
  margin?: ReactNode;
  align?: "top" | "center";
  className?: string;
  marginClassName?: string;
  columnClassName?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn(marginGrid, align === "center" ? "items-center" : "items-start", className)}>
      <div className={cn(marginCell, marginClassName)}>{margin}</div>
      <div className={cn(columnCell, columnClassName)}>{children}</div>
    </div>
  );
}

// A margin note: one strong line (the time, date or deadline) and one quieter line under it.
// short replaces the strong line on phones, where the margin is narrow.
export function MarginNote({ strong, short, children }: { strong?: ReactNode; short?: ReactNode; children?: ReactNode }) {
  return (
    <>
      {strong ? (
        <b className="block font-semibold text-mar-ink md:text-body">
          {short ? (
            <>
              <span className="md:hidden">{short}</span>
              <span className="hidden md:inline">{strong}</span>
            </>
          ) : (
            strong
          )}
        </b>
      ) : null}
      {children}
    </>
  );
}

// A section heading in the reading column with a hairline across the margin, so the eye can
// follow where one group of times ends and the next begins.
export function MarginHeading({ count, aside, children }: { count?: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <div className={cn(marginGrid, "items-center")}>
      <div aria-hidden="true" className="mx-2 mt-1.5 border-t border-[#ffffff55] md:mx-3.5" />
      <div className={columnCell}>
        <h2 className="flex flex-wrap items-baseline gap-2 pt-3.5 pb-[7px] font-serif text-section font-semibold text-pri">
          <span>{children}</span>
          {count !== undefined ? <span className="font-sans text-small font-medium">{typeof count === "number" ? fmtCount(count) : count}</span> : null}
          {aside ? <span className="ml-auto hidden font-sans text-small font-normal text-mut md:inline">{aside}</span> : null}
        </h2>
      </div>
    </div>
  );
}

// The page headline. On phones the staff shell shows the title in its top bar, so pass
// hideTitleOnPhone there and keep one visible h1 at every width.
export function PageHeader({ title, sub, actions, hideTitleOnPhone, margin }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; hideTitleOnPhone?: boolean; margin?: ReactNode }) {
  return (
    <MarginRow margin={margin} marginClassName={margin ? "md:pt-5" : undefined} columnClassName={hideTitleOnPhone ? "md:pt-4" : undefined}>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div>
          <h1 className={cn("font-serif text-title-sm font-semibold tracking-[-0.025em] md:text-title", hideTitleOnPhone && "hidden md:block")}>{title}</h1>
          {sub ? <p className="mt-0.5 mb-1 text-lead text-mut md:text-field">{sub}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2 pb-2.5">{actions}</div> : null}
      </div>
    </MarginRow>
  );
}

// Letter pieces for the applicant portal: a heading rule, then dated lines.
export function LetterHeading({ tone = "todo", children }: { tone?: "todo" | "done"; children: ReactNode }) {
  return (
    <MarginRow align="center">
      <h2 className={cn("mt-1.5 border-t border-line pt-3 pb-1 font-serif text-name font-semibold", tone === "done" ? "text-ok" : "text-pri")}>{children}</h2>
    </MarginRow>
  );
}

export function LetterLine({ date, children }: { date?: ReactNode; children: ReactNode }) {
  return (
    <MarginRow margin={date ? <b className="block font-semibold text-mar-ink">{date}</b> : null} marginClassName="pt-[9px]">
      <p className="py-[7px] text-lead [&_b]:font-semibold [&_b]:text-pri">{children}</p>
    </MarginRow>
  );
}
