"use client";

import { useActionState, useState } from "react";
import { Button } from "../ui/button";
import { revealAction, type RevealState } from "../../app/staff/leads/[id]/reveal";

export type RevealLabels = { phone: string; email: string; reason: string; hide: string; note: string; errors: Record<string, string> };

// The Reveal control on a lead: one button for the phone and one for the email, which ask the server for the value and show it
// here. A person who must give a reason (the administrator, the DPO) gets the field. The value stays on this page only.
export function RevealContact({ leadId, withReason, labels }: { leadId: string; withReason: boolean; labels: RevealLabels }) {
  const [state, action, pending] = useActionState<RevealState, FormData>(revealAction, null);
  const [hidden, setHidden] = useState(false);
  const shown = state?.value !== undefined && !hidden;
  return (
    <div>
      <form
        action={(f) => {
          setHidden(false);
          return action(f);
        }}
        className="flex flex-wrap items-end gap-2"
      >
        <input type="hidden" name="lead" value={leadId} />
        {withReason ? (
          <label className="block">
            <span className="mb-1 block text-small font-semibold">{labels.reason}</span>
            <input name="reason" required minLength={8} maxLength={200} className="h-11 w-64 rounded-na border border-edge bg-paper px-2.5 text-body" />
          </label>
        ) : null}
        <Button type="submit" name="field" value="phone" disabled={pending}>{labels.phone}</Button>
        <Button type="submit" name="field" value="email" disabled={pending}>{labels.email}</Button>
      </form>
      <p className="mt-1 text-note text-mut">{labels.note}</p>
      <div aria-live="polite" className="mt-2">
        {shown && state?.value !== undefined ? (
          <p className="flex flex-wrap items-center gap-3 text-lead">
            {state.field === "phone" ? (
              <a href={`tel:${state.value}`} data-testid="revealed" className="font-semibold text-pri underline underline-offset-4">{state.value}</a>
            ) : (
              <a href={`mailto:${state.value}`} data-testid="revealed" className="font-semibold text-pri underline underline-offset-4">{state.value}</a>
            )}
            <Button variant="quiet" onClick={() => setHidden(true)}>{labels.hide}</Button>
          </p>
        ) : null}
        {state?.code ? <p role="status" className="text-lead text-hot">{labels.errors[state.code] ?? labels.errors.failed}</p> : null}
      </div>
    </div>
  );
}
