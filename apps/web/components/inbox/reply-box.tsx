"use client";

import { windowLeft } from "@newage/core/messaging-client";
import { useEffect, useRef, useState } from "react";
import { Button } from "../ui/button";
import { TextArea } from "../leads/field";

export type ReplyLabels = {
  field: string;
  send: string;
  /** "Free text for {h}h {m}m more" and the shorter "Free text for {m}m more". */
  open: string;
  openShort: string;
  closed: string;
  /** Said under the box when free text is open: "Free text, to this WhatsApp number, until {time}." already filled in. */
  hint: string;
};

// The free-text box of a WhatsApp thread. The database decides whether a reply may go (strictly inside 24 hours of the person's last
// message); this box only keeps the page honest while it stays open. It counts from the database's own `now` (sent with the page) by a
// monotonic clock, never from the clock of this device, so a wrong clock on a phone cannot keep a closed window open. Where the time runs
// out the box is disabled and says so; a reply sent in the last second is still refused by the database, and the page says why.
// `blocked` is a reason the page already knows (no profile picked, an SMS thread): then there is no box at all, only `blockedText`, because a
// greyed box looks like it works. A box the clock shuts while the page is open stays, disabled and dimmed, with the closed line above it.
export function ReplyBox({ action, conversation, back, serverNow, closesAt, blocked, blockedText, labels }: { action: string; conversation: string; back: string; serverNow: string; closesAt: string | null; blocked: boolean; blockedText: string | null; labels: ReplyLabels }) {
  const born = useRef<number | null>(null);
  const [left, setLeft] = useState<number | null>(closesAt ? Date.parse(closesAt) - Date.parse(serverNow) : null);
  useEffect(() => {
    if (!closesAt) return;
    born.current = performance.now();
    const tick = () => setLeft(Date.parse(closesAt) - (Date.parse(serverNow) + (performance.now() - (born.current ?? 0))));
    tick();
    const id = setInterval(tick, 5_000);
    return () => clearInterval(id);
  }, [closesAt, serverNow]);

  const open = left !== null && left > 0;
  const t = left !== null && left > 0 ? windowLeft(left) : null;
  const line = t ? (t.hours > 0 ? labels.open.replace("{h}", String(t.hours)).replace("{m}", String(t.minutes)) : labels.openShort.replace("{m}", String(t.minutes))) : labels.closed;
  const off = !open;
  if (blocked) return <p className="text-mut" data-window="blocked">{blockedText}</p>;
  return (
    <form method="post" action={action} className="grid gap-3" data-window={open ? "open" : "closed"}>
      <input type="hidden" name="intent" value="reply" />
      <input type="hidden" name="conversation" value={conversation} />
      <input type="hidden" name="back" value={back} />
      {closesAt ? (
        <p aria-live="polite" className={open ? "text-mut" : "font-semibold text-pri"}>
          {line}
        </p>
      ) : null}
      <TextArea label={labels.field} name="text" maxLength={1000} disabled={off} hint={open ? labels.hint : undefined} />
      <div>
        <Button type="submit" variant="primary" disabled={off}>
          {labels.send}
        </Button>
      </div>
    </form>
  );
}
