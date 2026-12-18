import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

export type StatusTone = "plain" | "ok" | "warn" | "hot" | "muted";

const tones: Record<StatusTone, string> = {
  plain: "text-ink",
  ok: "text-ok",
  warn: "text-warn",
  hot: "text-hot",
  muted: "text-mut",
};

// Status is coloured text, never a pill. The words carry the meaning; colour only supports them.
export function StatusText({ tone = "plain", className, children }: { tone?: StatusTone; className?: string; children: ReactNode }) {
  return <span className={cn(tones[tone], className)}>{children}</span>;
}
