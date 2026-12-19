import { MarginRow } from "../ui/margin";
import { StatusText } from "../ui/status-text";

// The one line a form leaves behind: done in green words, a refusal in red words. The text comes from our own copy, chosen by a code.
export function Notice({ done, error }: { done?: string | null; error?: string | null }) {
  if (!done && !error) return null;
  return (
    <MarginRow columnClassName="pt-2">
      <p role="status" className="text-lead">
        <StatusText tone={error ? "hot" : "ok"}>{error ?? done}</StatusText>
      </p>
    </MarginRow>
  );
}
