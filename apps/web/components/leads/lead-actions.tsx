"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import { revealAction } from "../../app/staff/leads/[id]/reveal";

export type ActionLabels = {
  reveal: string;
  whatsapp: string;
  email: string;
  call: string;
  reason: string;
  confirm: string;
  cancel: string;
  hide: string;
  note: string;
  errors: Record<string, string>;
};

// A form that opens under the row of actions. The body is built on the server and passed in.
export type Panel = { id: string; label: string; body: ReactNode };

type Field = "phone" | "email";
type Shown = Partial<Record<Field, string>>;

// The row of actions under a lead's name: reveal the phone to call or message, reveal the email, and the forms (log a call, schedule a
// follow-up, change the stage), each of which opens under the row, one at a time, with no box around it. Revealing asks the server for
// the value, which writes the audit row; a person who must give a reason (the administrator, the DPO) is asked for it only after they
// press a reveal button. The value stays on this page. A person who took back "Contact me about my enquiry" has no reveal or call button at
// all: `withdrawnLine` (the sentence, with its date) stands in their place, and the forms for the record stay.
export function LeadActions({ leadId, canReveal, withdrawnLine, hasEmail, withReason, labels, panels }: { leadId: string; canReveal: boolean; withdrawnLine: string | null; hasEmail: boolean; withReason: boolean; labels: ActionLabels; panels: Panel[] }) {
  const [shown, setShown] = useState<Shown>({});
  const [asking, setAsking] = useState<Field | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const reasonBox = useRef<HTMLInputElement>(null);
  // Until the page has its script a press would do nothing, so the controls are off until then.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  // My Day links here with #outcome to log a call: that opens the log form and brings it into view.
  const hasLog = panels.some((p) => p.id === "log");
  useEffect(() => {
    if (window.location.hash === "#outcome" && hasLog) setOpen("log");
  }, [hasLog]);
  useEffect(() => {
    if (open === "log" && window.location.hash === "#outcome") document.getElementById("outcome")?.scrollIntoView({ block: "center" });
  }, [open]);
  useEffect(() => {
    if (asking) reasonBox.current?.focus();
  }, [asking]);

  async function run(field: Field, reason: string): Promise<void> {
    setPending(true);
    setError(null);
    const form = new FormData();
    form.set("lead", leadId);
    form.set("field", field);
    if (withReason) form.set("reason", reason);
    try {
      const r = await revealAction(null, form);
      if (r?.value !== undefined) {
        setShown((s) => ({ ...s, [field]: r.value }));
        setAsking(null);
      } else {
        setError(labels.errors[r?.code ?? "failed"] ?? labels.errors.failed ?? "");
      }
    } catch {
      setError(labels.errors.failed ?? "");
    } finally {
      setPending(false);
    }
  }
  const press = (field: Field): void => {
    setError(null);
    if (withReason) setAsking(field);
    else void run(field, "");
  };
  const digits = (shown.phone ?? "").replace(/\D/g, "");
  const anyShown = shown.phone !== undefined || shown.email !== undefined;
  const current = panels.find((p) => p.id === open);

  return (
    <div id="contact" className="scroll-mt-20">
      <div className="flex flex-wrap gap-2">
        {withdrawnLine ? (
          <p data-testid="calls-off" className="flex min-h-11 w-full items-center text-body text-ink">{withdrawnLine}</p>
        ) : null}
        {canReveal ? (
          <>
            {shown.phone !== undefined ? (
              <>
                <Button variant="primary" asChild>
                  <a href={`tel:${shown.phone}`} data-testid="revealed">{labels.call} {shown.phone}</a>
                </Button>
                <Button asChild>
                  <a href={`https://wa.me/${digits}`} target="_blank" rel="noopener noreferrer">{labels.whatsapp}</a>
                </Button>
              </>
            ) : (
              <>
                <Button variant="primary" disabled={!ready || pending} onClick={() => press("phone")}>{labels.reveal}</Button>
                <Button disabled={!ready || pending} onClick={() => press("phone")}>{labels.whatsapp}</Button>
              </>
            )}
            {hasEmail ? (
              shown.email !== undefined ? (
                <Button asChild>
                  <a href={`mailto:${shown.email}`} data-testid="revealed-email">{shown.email}</a>
                </Button>
              ) : (
                <Button disabled={!ready || pending} onClick={() => press("email")}>{labels.email}</Button>
              )
            ) : null}
          </>
        ) : null}
        {panels.map((p) => (
          <Button
            key={p.id}
            aria-expanded={open === p.id}
            aria-controls={`panel-${p.id}`}
            disabled={!ready}
            className={cn(open === p.id && "border-pri text-pri")}
            onClick={() => setOpen(open === p.id ? null : p.id)}
          >
            {p.label}
          </Button>
        ))}
        {anyShown ? <Button variant="quiet" onClick={() => setShown({})}>{labels.hide}</Button> : null}
      </div>

      {asking ? (
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(asking, String(new FormData(e.currentTarget).get("reason") ?? ""));
          }}
        >
          <label className="block">
            <span className="mb-1 block text-small font-semibold">{labels.reason}</span>
            <input ref={reasonBox} name="reason" required minLength={8} maxLength={200} className="h-11 w-72 max-w-full rounded-na border border-edge bg-paper px-2.5 text-body" />
          </label>
          <Button type="submit" variant="primary" disabled={pending}>{labels.confirm}</Button>
          <Button variant="quiet" onClick={() => setAsking(null)}>{labels.cancel}</Button>
        </form>
      ) : null}
      {canReveal ? <p className="mt-2 text-note text-mut">{labels.note}</p> : null}
      <div aria-live="polite">{error ? <p className="mt-1 text-lead text-hot">{error}</p> : null}</div>

      {current ? (
        <div id={`panel-${current.id}`} role="region" aria-label={current.label} className="mt-3 max-w-xl border-t border-line pt-3">
          {current.body}
        </div>
      ) : null}
    </div>
  );
}
