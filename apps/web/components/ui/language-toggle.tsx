import { cn } from "../../lib/cn";

export type LanguageOption = {
  // BCP 47 code, for example "en" or "hi".
  code: string;
  // The language's own name, in its own script.
  label: string;
  href: string;
};

// Plain links, so switching language needs no client JavaScript. Each name is written in its own
// script and tagged with its language so screen readers pronounce it correctly.
export function LanguageToggle({ options, current, label = "Language", className }: { options: LanguageOption[]; current: string; label?: string; className?: string }) {
  return (
    <nav aria-label={label} className={cn("flex gap-1 text-body", className)}>
      {options.map((o) => {
        const on = o.code === current;
        return (
          <a
            key={o.code}
            href={o.href}
            lang={o.code}
            hrefLang={o.code}
            aria-current={on ? "true" : undefined}
            className={cn(
              "grid min-h-11 min-w-11 place-items-center rounded-na px-1.5",
              on ? "font-semibold text-ink underline decoration-2 underline-offset-[5px]" : "text-mut hover:text-ink",
            )}
          >
            {o.label}
          </a>
        );
      })}
    </nav>
  );
}
