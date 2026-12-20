import { formatElapsed, nextClock, overdueClocks, owedWithoutDelay, type Clock } from "@newage/core/breach";
import { ccopy, cfill, clockName } from "../lib/compliance-copy";
import { fmtDM, fmtTime } from "../lib/dates";
import type { Lang } from "../lib/messages";
import { StatusText } from "./ui/status-text";

// What an incident needs next, in one line a person can read at a glance: the nearest deadline (or all those already past), then the duties the Rules give no
// number for. The state word ("Next", "Late") is semibold; a late clock is amber words, never a red page.
export function BreachNext({ clocks, now, lang, className }: { clocks: Clock[]; now: Date; lang: Lang; className?: string }) {
  const t = ccopy(lang);
  const next = nextClock(clocks, now);
  const owed = owedWithoutDelay(clocks);
  if (!next && owed.length === 0) return null;
  const sentence = next
    ? next.overdue
      ? cfill(t("lateLine"), {
          list: overdueClocks(clocks, now).map(({ clock, minutes }) => cfill(t("lateItem"), { clock: clockName(clock.to, lang), span: formatElapsed(minutes, lang) })).join("; "),
        })
      : cfill(t("nextLine"), { clock: clockName(next.clock.to, lang), when: `${fmtDM(next.clock.due_at as string, lang)}, ${fmtTime(next.clock.due_at as string, lang)}`, span: formatElapsed(next.minutes, lang) })
    : "";
  const at = sentence.indexOf(":");
  const word = at > 0 ? sentence.slice(0, at + 1) : "";
  const rest = at > 0 ? sentence.slice(at + 1) : sentence;
  return (
    <p className={className} data-testid="breach-next">
      {next ? (
        <>
          <StatusText tone={next.overdue ? "warn" : "plain"} className="font-semibold">{word}</StatusText>
          {rest}
        </>
      ) : null}
      {owed.length > 0 ? `${next ? " " : ""}${cfill(t("owedLine"), { list: owed.map((c) => clockName(c.to, lang)).join(", ") })}` : null}
    </p>
  );
}
