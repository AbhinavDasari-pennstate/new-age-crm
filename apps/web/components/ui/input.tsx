import { useId, type InputHTMLAttributes, type ReactNode } from "react";
import { cn } from "../../lib/cn";

type FieldProps = {
  label: string;
  // One line under the field that says why we ask or what format to use.
  hint?: ReactNode;
  // When set, the field is marked invalid and the message is read with it.
  error?: ReactNode;
  // Marks the box invalid with no message of its own, for a message that belongs to several boxes (the date of birth).
  invalid?: boolean;
};

const labelClass = "mb-1.5 block text-lead font-semibold";
const boxClass =
  "h-[var(--na-control)] w-full rounded-na border bg-paper text-field text-ink " +
  "focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--na-focus)]";

function Notes({ hintId, errorId, hint, error }: { hintId: string; errorId: string; hint?: ReactNode; error?: ReactNode }) {
  return (
    <>
      {error ? (
        <p id={errorId} className="mt-2 text-small font-semibold text-hot">
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={hintId} className="mt-2 text-small text-mut">
          {hint}
        </p>
      ) : null}
    </>
  );
}

function describedBy(hintId: string, errorId: string, hint?: ReactNode, error?: ReactNode) {
  return [error ? errorId : null, hint ? hintId : null].filter(Boolean).join(" ") || undefined;
}

export type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "id"> & FieldProps;

export function Input({ label, hint, error, invalid, className, "aria-describedby": also, ...rest }: InputProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className={className}>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      <input
        id={id}
        aria-invalid={error || invalid ? true : undefined}
        // A message shared by several boxes is read beside the box's own hint, not in place of it.
        aria-describedby={[also, describedBy(hintId, errorId, hint, error)].filter(Boolean).join(" ") || undefined}
        className={cn(boxClass, "px-3", error || invalid ? "border-hot" : "border-edge")}
        {...rest}
      />
      <Notes hintId={hintId} errorId={errorId} hint={hint} error={error} />
    </div>
  );
}

export type TelInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "type" | "inputMode"> & FieldProps;

// Indian mobile number: a fixed +91 and ten digits. type=tel with inputmode=numeric opens the
// number pad on Android and iOS, and autocomplete lets the phone offer its own number.
// No maxLength or pattern: a pasted "+91 98765 43210" must reach the form handler whole,
// which strips it to ten digits and reports errors through the error prop.
export function TelInput({ label, hint, error, className, ...rest }: TelInputProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className={className}>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      <div className={cn(boxClass, "flex items-stretch overflow-hidden", error ? "border-hot" : "border-edge")}>
        <span className="grid place-items-center border-r border-line px-3 font-semibold">+91</span>
        <input
          id={id}
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(hintId, errorId, hint, error)}
          className="min-w-0 flex-1 bg-transparent px-3 outline-none"
          {...rest}
        />
      </div>
      <Notes hintId={hintId} errorId={errorId} hint={hint} error={error} />
    </div>
  );
}
