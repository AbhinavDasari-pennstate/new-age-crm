import { useId, type SelectHTMLAttributes } from "react";

// A native select with the look of Input: the shared components have no select yet.
export function SelectField({ label, children, className, ...rest }: { label: string } & Omit<SelectHTMLAttributes<HTMLSelectElement>, "id">) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-lead font-semibold">
        {label}
      </label>
      <select
        id={id}
        className="h-[var(--na-control)] w-full rounded-na border border-edge bg-paper px-3 text-field text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--na-focus)]"
        {...rest}
      >
        {children}
      </select>
    </div>
  );
}
