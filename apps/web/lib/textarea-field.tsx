import { useId, type ReactNode, type TextareaHTMLAttributes } from "react";
import { cn } from "./cn";

// A native textarea with the look of Input (the shared components have no textarea yet).
export function TextareaField({ label, hint, error, className, ...rest }: { label: string; hint?: ReactNode; error?: ReactNode } & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "id">) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-lead font-semibold">
        {label}
      </label>
      <textarea
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={[error ? `${id}-error` : null, hint ? `${id}-hint` : null].filter(Boolean).join(" ") || undefined}
        className={cn("min-h-24 w-full rounded-na border bg-paper px-3 py-2 text-field text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--na-focus)]", error ? "border-hot" : "border-edge")}
        {...rest}
      />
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
