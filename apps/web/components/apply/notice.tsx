import { at } from "../../lib/apply-copy";
import type { applicationNotice } from "../../lib/apply-page";
import type { Lang } from "../../lib/messages";
import { Icon } from "../ui/icon";

// The application part of the privacy notice with its one required box, not ticked.
export function ApplicationNotice({ lang, notice }: { lang: Lang; notice: NonNullable<Awaited<ReturnType<typeof applicationNotice>>> }) {
  return (
    <>
      <input type="hidden" name="notice_id" value={notice.id} />
      <p className="mb-2 text-lead text-mut">{notice.intro}</p>
      <details className="group mb-3">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-lead font-semibold text-pri">
          {at(lang, "collects")}
          <Icon name="chevron" className="transition-transform group-open:rotate-90 motion-reduce:transition-none" />
        </summary>
        <ul className="list-disc pl-5 text-lead">
          {notice.fields.map((f) => (
            <li key={f.key}>{f.label}</li>
          ))}
        </ul>
      </details>
      {notice.purposes.map((p) => (
        <label key={p.purpose} className="mb-2 flex min-h-11 items-start gap-3 py-2">
          <input type="checkbox" name="agree" value="1" required className="mt-0.5 size-6 flex-none accent-[var(--na-pri)]" />
          <span className="text-lead">
            <b className="font-semibold">{p.label}</b>
            <br />
            <span className="text-body text-mut">{p.detail}</span>
          </span>
        </label>
      ))}
      <p className="mb-4 text-body text-mut">{notice.withdrawal}</p>
    </>
  );
}
