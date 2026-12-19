// The 24 hour customer service window (blueprint 7.22): free text to a WhatsApp number goes only while less than 24 hours have passed
// since the number's last message to us. The database decides (app.reply_block_reason reads now() < last_inbound_at + 24 hours); this is
// the same rule for the clock on a page, so the page never offers free text the database would refuse. Exactly 24 hours is closed.

export const WINDOW_MS = 24 * 3600_000;

export type WindowState = { open: boolean; closesAt: Date; msLeft: number };

/** The window of a thread whose last inbound message was at `lastInboundAt`, as of `now`. No inbound message, no window. */
export function windowState(lastInboundAt: string | Date | null, now: Date | number): WindowState {
  const at = lastInboundAt === null ? Number.NaN : new Date(lastInboundAt).getTime();
  if (Number.isNaN(at)) return { open: false, closesAt: new Date(0), msLeft: 0 };
  const closes = at + WINDOW_MS;
  const msLeft = Math.max(0, closes - (typeof now === "number" ? now : now.getTime()));
  return { open: msLeft > 0, closesAt: new Date(closes), msLeft };
}

/** Whole hours and minutes left, the minutes rounded up so "closes in 0 minutes" is never shown while the window is open. */
export function windowLeft(msLeft: number): { hours: number; minutes: number } {
  const total = Math.max(0, Math.ceil(msLeft / 60_000));
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}
