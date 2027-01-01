import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

/*
  Data table in The Margin look: seat matrix, reports, registers.

  - The first column is the margin. It carries the change note for a row ("Gen is full. 3 holds
    lapse today, 6:00 pm.") and a short mark such as "33 open".
  - Row labels are frozen: on a narrow screen the figures scroll sideways under them.
  - Figures are right-aligned tabular numbers in Indian grouping (12,34,567).
  - A shaded group means that group has nothing left (for seats: no seat left to offer).

  On phones the note moves under the row label, because a 74px margin cannot hold a sentence;
  the margin keeps the short mark.
*/

export type ColumnGroup = {
  label: ReactNode;
  // Sub-column labels under this group, for example Sanc, Held, Alloc.
  columns: ReactNode[];
  // The totals group: set apart by a rule and heavier figures.
  total?: boolean;
};

export type TableRow = {
  id: string;
  label: ReactNode;
  // Change note for the margin.
  note?: ReactNode;
  // Short margin mark that also fits a phone margin.
  mark?: ReactNode;
  // One entry per column group, each with one value per sub-column.
  groups: { values: (number | string)[]; shaded?: boolean }[];
  // The summary row at the foot of the table.
  total?: boolean;
};

const numberFormat = new Intl.NumberFormat("en-IN");

function show(value: number | string) {
  return typeof value === "number" ? numberFormat.format(value) : value;
}

export function DataTable({
  caption,
  labelHeading,
  marginHeading,
  groups,
  rows,
  className,
}: {
  // Read to screen reader users and used as the name of the scrolling region.
  caption: string;
  labelHeading: ReactNode;
  marginHeading: ReactNode;
  groups: ColumnGroup[];
  rows: TableRow[];
  className?: string;
}) {
  const columnCount = groups.reduce((n, g) => n + g.columns.length, 0);
  const sticky = "sticky z-10";
  const marginTd = cn(sticky, "left-0 w-[var(--mw)] min-w-[var(--mw)] bg-mar pl-1 text-right text-note text-mar-ink md:pl-2.5");
  const labelTd = cn(
    sticky,
    "left-[var(--mw)] w-[132px] min-w-[132px] bg-bg pr-2 pl-[var(--col-pl)] text-left md:w-[206px] md:min-w-[206px]",
    // The row rule starts at the reading column, not at the margin edge.
    "before:absolute before:top-0 before:right-0 before:left-[var(--col-pl)]",
  );

  return (
    <div
      role="region"
      aria-label={caption}
      tabIndex={0}
      className={cn("overflow-x-auto bg-bg pr-[var(--col-pr)] [scrollbar-width:thin]", className)}
    >
      <table
        className="w-full border-separate border-spacing-0 text-lead"
        style={{ minWidth: `calc(var(--mw) + 132px + ${columnCount} * 44px)` }}
      >
        <caption className="sr-only">{caption}</caption>
        <thead className="text-note text-mut">
          <tr>
            <th scope="col" className={cn(marginTd, "align-bottom")} rowSpan={2}>
              <span className="block pr-[9px] pb-1.5 font-semibold md:pr-3.5">{marginHeading}</span>
            </th>
            <th scope="col" rowSpan={2} className={cn(labelTd, "pb-1.5 align-bottom font-normal")}>
              {labelHeading}
            </th>
            {groups.map((g, i) => (
              <th key={i} scope="colgroup" colSpan={g.columns.length} className={cn("px-1.5 pt-1 pb-2 text-small font-semibold text-ink", g.columns.length === 1 ? "text-right" : "text-center")}>
                {g.label}
              </th>
            ))}
          </tr>
          <tr>
            {groups.map((g, gi) =>
              g.columns.map((c, ci) => (
                <th key={`${gi}-${ci}`} scope="col" className={cn("px-1.5 pb-1.5 text-right font-normal", ci === 0 && "pl-3", g.total && ci === 0 && "border-l border-line2")}>
                  {c}
                </th>
              )),
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className={cn("group", row.total && "font-semibold")}>
              <td className={cn(marginTd, "py-2 align-middle", row.total && "text-lead font-bold")}>
                <span className={cn("block pr-[9px] md:pr-3.5", Boolean(row.note || row.total) && "lg:border-r-[3px] lg:border-mar-mut lg:pr-[11px]")}>
                  {row.note ? <span className="hidden lg:block">{row.note}</span> : null}
                  {row.mark ? <span className={cn(!row.total && "lg:hidden")}>{row.mark}</span> : null}
                </span>
              </td>
              <th
                scope="row"
                className={cn(
                  labelTd,
                  "h-14 py-2 align-middle font-serif font-semibold group-hover:bg-tint",
                  row.total ? "before:border-t-2 before:border-ink" : "before:border-t before:border-rule",
                )}
              >
                <span className="block leading-[1.35]">{row.label}</span>
                {row.note ? <span className="mt-1 block font-sans text-note font-normal text-mut lg:hidden">{row.note}</span> : null}
              </th>
              {row.groups.map((g, gi) =>
                g.values.map((v, vi) => {
                  const first = vi === 0;
                  const last = vi === g.values.length - 1;
                  const totalGroup = groups[gi]?.total;
                  return (
                    <td
                      key={`${gi}-${vi}`}
                      className={cn(
                        "border-t px-1.5 py-2 text-right align-middle group-hover:bg-tint",
                        row.total ? "border-t-2 border-ink" : "border-rule",
                        first && "pl-3",
                        (last || totalGroup) && "font-semibold",
                        totalGroup && first && "border-l border-l-line2",
                      )}
                    >
                      <span
                        className={cn(
                          "-mx-1.5 block px-1.5 py-[3px]",
                          g.shaded && "bg-tint text-tint-ink shadow-[inset_0_-2px_currentColor]",
                          g.shaded && first && "rounded-l-na",
                          g.shaded && last && "rounded-r-na",
                        )}
                      >
                        {show(v)}
                      </span>
                    </td>
                  );
                }),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
