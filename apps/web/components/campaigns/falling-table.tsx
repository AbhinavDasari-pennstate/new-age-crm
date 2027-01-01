import type { TableLine } from "../../lib/campaigns";
import { cmtext } from "../../lib/campaigns-copy";
import { fmtCount } from "../../lib/count";
import type { Lang } from "../../lib/messages";

// Who is left out and why, falling line by line to the audience: the last line is the answer.
export function FallingTable({ lang, lines }: { lang: Lang; lines: TableLine[] }) {
  return (
    <table className="w-full max-w-2xl text-lead tabular-nums">
      <caption className="sr-only">{cmtext(lang, "tableCaption")}</caption>
      <thead>
        <tr className="text-small font-semibold">
          <th scope="col" className="py-1 pr-2 text-left">
            <span className="sr-only">{cmtext(lang, "why")}</span>
          </th>
          <th scope="col" className="py-1 pl-2 text-right">{cmtext(lang, "leftOut")}</th>
          <th scope="col" className="py-1 pl-2 text-right">{cmtext(lang, "stay")}</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l, i) => {
          const last = i === lines.length - 1;
          const strong = last ? "text-name font-semibold" : "font-normal";
          return (
            <tr key={l.label} data-line={last ? "audience" : undefined} className={last ? "border-t-2 border-ink" : "border-t border-line"}>
              <th scope="row" className={`py-2 pr-2 text-left align-top ${strong}`}>{l.label}</th>
              <td className="py-2 pl-2 text-right align-top">{l.left === null ? null : fmtCount(l.left)}</td>
              <td className={`py-2 pl-2 text-right align-top ${strong}`}>{fmtCount(l.stay)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
