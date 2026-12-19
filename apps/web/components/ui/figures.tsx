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
      {items.map((f, i) => (
        // dt comes first in the DOM for valid dl markup; order-first puts the value on top visually.
        <div key={i} className="grid grid-cols-[70px_minmax(0,1fr)] items-baseline gap-2.5 border-t border-rule py-4">
          <dt>
            {f.label}
            {f.compare ? <span className="block text-note text-mut">{f.compare}</span> : null}
          </dt>
          <dd className={cn("order-first min-h-11 font-serif text-figure font-semibold", f.urgent && "text-hot")}>
            {f.href ? (
              <a href={f.href} className="block min-h-11 hover:underline">
                {f.value}
              </a>
            ) : (
              f.value
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
