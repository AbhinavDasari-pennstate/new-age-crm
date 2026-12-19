"use client";

import { evaluateEligibility, type EligibilityRule, type Lang } from "@newage/core/enquiry-client";
import { useState } from "react";
import { Input } from "../ui/input";
import { StatusText } from "../ui/status-text";

export type EligibilityCopy = {
  overall: string;
  hint: string;
  subject: string; // "{name} marks (%)"
  incomplete: string;
  meets: string;
  below: string;
  shortfall: string; // "{name}: the programme asks for {need}%, you entered {have}%."
  overallName: string;
};

// The eligibility checker (blueprint 7.0 step 0). It is not a form: nothing here is sent anywhere, Enter does nothing, and
// the answer appears as the marks are typed. The marks live in this component's state and go when the page does.
export function EligibilityChecker({ rule, lang, copy }: { rule: EligibilityRule; lang: Lang; copy: EligibilityCopy }) {
  const [overall, setOverall] = useState("");
  const [subjects, setSubjects] = useState<string[]>(() => rule.subjects.map(() => ""));
  const r = evaluateEligibility(rule, { overall, subjects });
  const typedSomething = overall !== "" || subjects.some((s) => s !== "");
  return (
    <div>
      <Input label={copy.overall} hint={copy.hint} inputMode="decimal" autoComplete="off" value={overall} onChange={(e) => setOverall(e.target.value)} />
      {rule.subjects.map((s, i) => (
        <Input
          key={s.name.en}
          className="mt-3"
          label={copy.subject.replace("{name}", s.name[lang])}
          inputMode="decimal"
          autoComplete="off"
          value={subjects[i] ?? ""}
          onChange={(e) => setSubjects(subjects.map((v, j) => (j === i ? e.target.value : v)))}
        />
      ))}
      <div role="status" aria-live="polite" className="mt-3 text-lead">
        {!typedSomething ? null : r.status === "incomplete" ? (
          <StatusText tone="muted">{copy.incomplete}</StatusText>
        ) : r.status === "meets" ? (
          <StatusText tone="ok">{copy.meets}</StatusText>
        ) : r.status === "below" ? (
          <>
            <StatusText tone="warn">{copy.below}</StatusText>
            <ul className="mt-1.5 list-disc pl-5">
              {r.shortfalls.map((s) => (
                <li key={s.kind === "overall" ? "overall" : s.name.en}>
                  {copy.shortfall.replace("{name}", s.kind === "overall" ? copy.overallName : s.name[lang]).replace("{need}", String(s.need)).replace("{have}", String(s.have))}
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
    </div>
  );
}
