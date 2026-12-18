import { useId, type TextareaHTMLAttributes } from "react";

// A native textarea with the look of Input (the shared components have no textarea yet).
export function TextareaField({ label, hint, className, ...rest }: { label: string; hint?: string } & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "id">) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-lead font-semibold">
        {label}
      </label>
      <textarea
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="min-h-24 w-full rounded-na border border-edge bg-paper px-3 py-2 text-field text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--na-focus)]"
        {...rest}
      />
      {hint ? (
        <p id={`${id}-hint`} className="mt-2 text-small text-mut">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
