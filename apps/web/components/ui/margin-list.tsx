"use client";

import * as Accordion from "@radix-ui/react-accordion";
import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Icon } from "./icon";
import { columnCell, marginCell, marginGrid } from "./margin";

/*
  The Margin list: the signature row of the staff app.

  Each row puts the time or date in the margin and a name plus one line of context in the reading
  column. Opening a row expands it in place: the margin lifts, the column turns blush, and the
  detail and actions appear under the name. One row is open at a time.

  Radix Accordion supplies the button semantics, aria-expanded and arrow-key movement.
*/

export function MarginList({ defaultOpen, className, children }: { defaultOpen?: string; className?: string; children: ReactNode }) {
  return (
    <Accordion.Root type="single" collapsible defaultValue={defaultOpen} className={className}>
      {children}
    </Accordion.Root>
  );
}

export function MarginItem({
  value,
  margin,
  name,
  line,
  context,
  detail,
  actions,
}: {
  value: string;
  // Time, date or deadline for this row. Use MarginNote.
  margin?: ReactNode;
  name: ReactNode;
  // One line that says what to do next.
  line: ReactNode;
  // Shown when open: who this is (programme and city), then what changed.
  context?: ReactNode;
  detail?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <Accordion.Item value={value} className={cn(marginGrid, "group items-center data-[state=open]:items-start data-[state=open]:margin-open")}>
      <div className={cn(marginCell, "group-data-[state=open]:pt-[9px]")}>{margin}</div>
      <div className={columnCell}>
        <Accordion.Header>
          <Accordion.Trigger
            className={cn(
              "grid w-full grid-cols-[minmax(0,1fr)_20px] items-center gap-x-1.5 gap-y-[3px] border-t border-line py-3 text-left",
              "md:min-h-[46px] md:grid-cols-[200px_minmax(0,1fr)_20px] md:gap-3 md:py-0",
              "hover:text-pri focus-visible:-outline-offset-2",
            )}
          >
            <span className="font-serif text-section font-semibold group-data-[state=open]:font-bold group-data-[state=open]:text-pri md:text-name">{name}</span>
            <span className="col-start-1 text-mut md:col-start-2 md:text-ink">{line}</span>
            <Icon
              name="chevron"
              className="col-start-2 row-span-2 row-start-1 text-mut transition-transform duration-[var(--na-fast)] ease-na group-data-[state=open]:rotate-90 group-data-[state=open]:text-ink md:col-start-3 md:row-span-1"
            />
          </Accordion.Trigger>
        </Accordion.Header>
        <Accordion.Content className="pb-3.5 leading-normal md:pl-[212px]">
          {context ? <span className="mb-1 block font-semibold text-pri md:mr-2 md:mb-0 md:inline">{context}</span> : null}
          {detail ? <span className="block md:inline">{detail}</span> : null}
          {actions ? <div className="mt-3 grid grid-cols-2 gap-2 md:flex md:flex-wrap [&>*]:px-1.5 [&>*]:text-body md:[&>*]:px-3.5 md:[&>*]:text-small">{actions}</div> : null}
        </Accordion.Content>
      </div>
    </Accordion.Item>
  );
}
