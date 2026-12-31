import { formatDate, formatDateShort } from "@newage/core/enquiry-client";
import { istToday } from "../../lib/overview-api";
import type { Lang } from "../../lib/messages";
import { MarginNote } from "../ui/margin";

/** A day in the margin of the portal, in India time: the month in full on a desk and short on a phone, as the consent rows of the account page say it. */
export function DayNote({ at, lang }: { at: string; lang: Lang }) {
  const day = istToday(new Date(at));
  return <MarginNote strong={formatDate(day, lang).replace(/ \d{4}$/, "")} short={formatDateShort(day, lang)} />;
}
