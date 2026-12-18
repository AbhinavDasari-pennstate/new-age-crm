import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

export type Figure = {
  value: ReactNode;
  label: ReactNode;
  // A small comparison, for example "2 fewer than yesterday".
  compare?: ReactNode;
  // A "needs action now" count. Use sparingly: one per screen at most.
  urgent?: boolean;
  href?: string;
};

// "In brief": a short column of figures beside a list. Each figure is the count of a real list
// and, given an href, links to that list with the same filters.
export function Figures({ items }: { items: Figure[] }) {
  return (
    <dl>
      {items.map((f, i) => {
        const body = (
          <>
            <dd className={cn("order-first font-serif text-figure font-semibold", f.urgent && "text-hot")}>{f.value}</dd>
            <dt>
              {f.label}
              {f.compare ? <span className="block text-note text-mut">{f.compare}</span> : null}
            </dt>
          </>
        );
        const row = "grid grid-cols-[70px_minmax(0,1fr)] items-baseline gap-2.5 border-t border-rule py-4";
        return f.href ? (
          <a key={i} href={f.href} className={cn(row, "hover:bg-tint")}>
            {body}
          </a>
        ) : (
          <div key={i} className={row}>
            {body}
          </div>
        );
      })}
    </dl>
  );
}
