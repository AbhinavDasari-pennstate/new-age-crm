import type { ReactNode, SelectHTMLAttributes } from "react";
import { cn } from "../../lib/cn";

// A <select> with the look of the shared fields, for forms that sit inside a row (smaller label, no extra margin).
export function Pick({ label, hint, children, className, ...rest }: { label: string; hint?: string; children: ReactNode; className?: string } & Omit<SelectHTMLAttributes<HTMLSelectElement>, "className">) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1 block text-small font-semibold">{label}</span>
      <select
        className="h-11 w-full rounded-na border border-edge bg-paper px-2.5 text-body text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--na-focus)]"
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
        className="h-11 w-full rounded-na border border-edge bg-paper px-2.5 text-body text-ink read-only:border-line read-only:bg-tint read-only:text-mut focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--na-focus)]"
        {...rest}
      />
      {hint ? <span className="mt-1 block text-note text-mut">{hint}</span> : null}
    </label>
  );
}

export function TextArea({ label, hint, className, ...rest }: { label: string; hint?: string; className?: string } & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "className">) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1 block text-small font-semibold">{label}</span>
      <textarea
        className="min-h-[88px] w-full rounded-na border border-edge bg-paper px-2.5 py-2 text-body text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--na-focus)]"
        {...rest}
      />
      {hint ? <span className="mt-1 block text-note text-mut">{hint}</span> : null}
    </label>
  );
}
