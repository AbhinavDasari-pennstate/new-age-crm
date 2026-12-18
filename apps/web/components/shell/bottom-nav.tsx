import { cn } from "../../lib/cn";
import { Icon, type IconName } from "../ui/icon";

export type BottomNavItem = { label: string; href: string; icon: IconName; current?: boolean };

// Phone navigation: at most five places, each a 64px tall target with an icon and a word.
export function BottomNav({ items, label, className }: { items: BottomNavItem[]; label: string; className?: string }) {
  return (
    <nav aria-label={label} className={cn("border-t border-line bg-paper", className)}>
      <ul className="grid h-16 auto-cols-fr grid-flow-col">
        {items.slice(0, 5).map((item) => (
          <li key={item.href} className="min-w-0">
            <a
              href={item.href}
              aria-current={item.current ? "page" : undefined}
              className={cn(
                "flex h-full flex-col items-center justify-center gap-[3px] text-tiny focus-visible:-outline-offset-2",
                item.current ? "font-semibold text-pri" : "text-mut hover:text-ink",
              )}
            >
              <Icon name={item.icon} />
              <span className="max-w-full truncate px-0.5">{item.label}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
