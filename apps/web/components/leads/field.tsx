import type { ReactNode, SelectHTMLAttributes } from "react";
import { cn } from "../../lib/cn";

// A <select> with the look of the shared fields, for forms that sit inside a row (smaller label, no extra margin).
export function Pick({ label, hint, children, className, invalid, ...rest }: { label: string; hint?: string; children: ReactNode; className?: string; invalid?: boolean } & Omit<SelectHTMLAttributes<HTMLSelectElement>, "className">) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1 block text-small font-semibold">{label}</span>
      <select
        className={cn("h-11 w-full rounded-na border bg-paper px-2.5 text-body text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--na-focus)]", invalid ? "border-hot" : "border-edge")}
        aria-invalid={invalid || undefined}
        {...rest}
      >
        {children}
      </select>
      {hint ? <span className="mt-1 block text-note text-mut">{hint}</span> : null}
    </label>
  );
}

export function TextBox({ label, hint, className, ...rest }: { label: string; hint?: string; className?: string } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "className">) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1 block text-small font-semibold">{label}</span>
      <input
        className={cn(
          "w-full rounded-na border border-edge bg-paper px-2.5 text-body text-ink read-only:border-line read-only:bg-tint read-only:text-mut focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--na-focus)]",
          // The browser's own file button, boxed like ours: it sets the height, so the box grows round it.
          rest.type === "file" ? "h-auto py-2 file:mr-3 file:h-9 file:rounded-na file:border file:border-line2 file:bg-paper file:px-3 file:font-semibold file:text-ink" : "h-11",
        )}
        {...rest}
      />
      {hint ? <span className="mt-1 block text-note text-mut">{hint}</span> : null}
    </label>
  );
}

// grow: the box takes the height of what is written in it (where the browser can), so a long text is read in full and not behind a scroll.
export function TextArea({ label, hint, className, grow, ...rest }: { label: string; hint?: string; className?: string; grow?: boolean } & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "className">) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1 block text-small font-semibold">{label}</span>
      <textarea
        className={cn("min-h-[88px] w-full rounded-na border border-edge bg-paper px-2.5 py-2 text-body text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--na-focus)] disabled:cursor-not-allowed disabled:opacity-55", grow && "[field-sizing:content]")}
        {...rest}
      />
      {hint ? <span className="mt-1 block text-note text-mut">{hint}</span> : null}
    </label>
  );
}
