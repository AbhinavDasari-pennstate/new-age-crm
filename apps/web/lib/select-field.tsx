import { useId, type ReactNode, type SelectHTMLAttributes } from "react";
import { cn } from "./cn";

// A native select with the look of Input: the shared components have no select yet.
// When error is set the box is marked invalid and the message is read with it, as for Input.
// invalid marks the box with no message of its own, for a message that belongs to several boxes.
export function SelectField({ label, error, hint, invalid, children, className, ...rest }: { label: string; error?: ReactNode; hint?: ReactNode; invalid?: boolean } & Omit<SelectHTMLAttributes<HTMLSelectElement>, "id">) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-lead font-semibold">
        {label}
      </label>
      <select
        id={id}
        aria-invalid={error || invalid ? true : undefined}
        aria-describedby={[error ? `${id}-error` : null, hint ? `${id}-hint` : null].filter(Boolean).join(" ") || undefined}
        className={cn("h-[var(--na-control)] w-full rounded-na border bg-paper px-3 text-field text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--na-focus)]", error || invalid ? "border-hot" : "border-edge")}
        {...rest}
      >
        {children}
      </select>
      {error ? (
        <p id={`${id}-error`} className="mt-2 text-small font-semibold text-hot">
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={`${id}-hint`} className="mt-2 text-small text-mut">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
