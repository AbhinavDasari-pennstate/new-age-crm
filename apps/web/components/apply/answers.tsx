import { at } from "../../lib/apply-copy";
import { shownKeys } from "../../lib/apply-fields";
import type { SaveValue } from "../../lib/apply-saver";
import type { AppSection, AppView } from "../../lib/apply-view";
import type { Lang } from "../../lib/messages";
import { MarginHeading, MarginRow } from "../ui/margin";
import { inWords, labelOf } from "./field";

/** The sections that ask something, each with only the fields that are asked, given what is stored. */
export function asked(view: AppView, values: Record<string, SaveValue>): AppSection[] {
  const shown = shownKeys(
    view.sections.flatMap((s) => s.fields),
    (k) => String(values[k] ?? ""),
  );
  return view.sections.map((s) => ({ ...s, fields: s.fields.filter((f) => shown.has(f.key)) })).filter((s) => s.fields.length > 0);
}

/** Every answer in words, read back. */
export function Answers({ view, values, unreadable, lang }: { view: AppView; values: Record<string, SaveValue>; unreadable: Set<string>; lang: Lang }) {
  return (
    <>
      {asked(view, values).map((s) => (
        <div key={s.id}>
          <MarginHeading>{s.title[lang]}</MarginHeading>
          <MarginRow>
            <dl>
              {s.fields.map((f) => {
                const words = inWords(f, values[f.key], lang);
                return (
                  <div key={f.key} className="py-1.5">
                    <dt className="text-body text-mut">{labelOf(f, lang)}</dt>
                    <dd className="text-lead whitespace-pre-line break-words" data-answer={f.key}>
                      {words.length > 0 ? words.join("\n") : <span className="text-mut">{unreadable.has(f.key) ? at(lang, "unreadable") : at(lang, "notAnswered")}</span>}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </MarginRow>
        </div>
      ))}
    </>
  );
}
