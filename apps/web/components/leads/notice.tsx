import { MarginRow } from "../ui/margin";
import { StatusText } from "../ui/status-text";

// The one line a form leaves behind: done in green words, a refusal in red words. The text comes from our own copy, chosen by a code.
// info is a line of its own about the page, in plain words: neither done nor refused.
export function Notice({ done, error, info, className }: { done?: string | null; error?: string | null; info?: string | null; className?: string }) {
  if (!done && !error && !info) return null;
  return (
    <MarginRow columnClassName={className ? `pt-2 ${className}` : "pt-2"}>
      {done || error ? (
        <p role="status" className="text-lead">
          <StatusText tone={error ? "hot" : "ok"}>{error ?? done}</StatusText>
        </p>
      ) : null}
      {info ? (
        <p role="status" className="text-lead">
          <StatusText>{info}</StatusText>
        </p>
      ) : null}
    </MarginRow>
  );
}
