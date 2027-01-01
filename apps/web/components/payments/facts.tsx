import type { ReactNode } from "react";

/** Labelled facts, one to a line, as on the receipt. */
export function Facts({ lines }: { lines: [string, ReactNode][] }) {
  return (
    <dl>
      {lines.map(([label, value]) => (
        <div key={label} className="border-b border-line py-2">
          <dt className="text-small text-mut">{label}</dt>
          <dd className="text-lead break-words tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
