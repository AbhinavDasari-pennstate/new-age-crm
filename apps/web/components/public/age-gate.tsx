"use client";

import { isAdultOn, isoToday, parseDob, type Lang } from "@newage/core/enquiry-client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { StatusText } from "../ui/status-text";

export type AgeGateCopy = {
  title: string;
  lede: string;
  day: string;
  month: string;
  year: string;
  next: string;
  invalid: string;
  minorTitle: string;
  minorBody: string;
  shareLabel: string;
  shareText: string; // "{link}" is replaced
  whatsapp: string;
  sms: string;
  copy: string;
  copied: string;
  linkLabel: string;
  change: string;
  noscript: string;
};

const heading = "mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]";

const randomId = (): string => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");

// Blueprint 7.0 step 1. The date of birth is read here and nowhere else: this is not a form, nothing is posted, no request
// is made. An adult sees the enquiry form (passed in as children) and the date travels with it as a hidden field of that
// form; a person under 18, or one who leaves the date blank, gets a link to forward to a parent, built in this page.
export function AgeGate({ lang, copy, programme, initialDob, scriptSrc, headingLevel = 1, children }: { lang: Lang; copy: AgeGateCopy; programme: string | null; initialDob: string | null; scriptSrc: string | null; headingLevel?: 1 | 2; children: ReactNode }) {
  const Heading = headingLevel === 1 ? "h1" : "h2";
  const [day, setDay] = useState(initialDob ? String(Number(initialDob.slice(8, 10))) : "");
  const [month, setMonth] = useState(initialDob ? String(Number(initialDob.slice(5, 7))) : "");
  const [year, setYear] = useState(initialDob ? initialDob.slice(0, 4) : "");
  const [stage, setStage] = useState<"ask" | "minor" | "adult">(initialDob && isAdultOn(initialDob, isoToday()) ? "adult" : "ask");
  const [dob, setDob] = useState(initialDob ?? "");
  const [invalid, setInvalid] = useState(false);
  const boxes = useRef<HTMLFieldSetElement>(null);
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  // On a slow phone the page shows before its script has run. Until it has, the date boxes and the button are off, so a typed digit or a tap is never silently lost.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  // The bot check script is only fetched once the visitor is known to be an adult who is going to type details.
  useEffect(() => {
    if (stage !== "adult" || !scriptSrc || document.querySelector(`script[src="${scriptSrc}"]`)) return;
    const s = document.createElement("script");
    s.src = scriptSrc;
    s.async = true;
    document.head.appendChild(s);
  }, [stage, scriptSrc]);

  function next(): void {
    setInvalid(false);
    if ([day, month, year].every((v) => v.trim() === "")) return minor();
    const iso = parseDob(day, month, year);
    if (iso === null) {
      setInvalid(true);
      boxes.current?.querySelector("input")?.focus();
      return;
    }
    if (!isAdultOn(iso, isoToday())) return minor();
    setDob(iso);
    setStage("adult");
  }
  function minor(): void {
    const q = new URLSearchParams({ r: randomId() });
    if (programme) q.set("p", programme);
    if (lang === "hi") q.set("lang", "hi");
    setLink(`${location.origin}/parent/start?${q.toString()}`);
    setCopied(false);
    setStage("minor");
  }
  async function copyLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  const onEnter = (e: React.KeyboardEvent): void => {
    if (e.key === "Enter") {
      e.preventDefault();
      next();
    }
  };

  if (stage === "adult") {
    return (
      <>
        <input type="hidden" name="dob" value={dob} form="enquiry-form" />
        {children}
        <p className="mt-3.5">
          <Button variant="quiet" onClick={() => setStage("ask")}>
            {copy.change}
          </Button>
        </p>
      </>
    );
  }
  if (stage === "minor") {
    const text = copy.shareText.replace("{link}", link);
    return (
      <div>
        <Heading className={heading}>{copy.minorTitle}</Heading>
        <p className="mt-2 mb-3 text-lead text-mut">{copy.minorBody}</p>
        <Input label={copy.linkLabel} readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
        <p className="mt-3 mb-1.5 text-lead font-semibold">{copy.shareLabel}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" asChild>
            <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">
              {copy.whatsapp}
            </a>
          </Button>
          <Button variant="secondary" asChild>
            <a href={`sms:?body=${encodeURIComponent(text)}`}>{copy.sms}</a>
          </Button>
          <Button variant="secondary" onClick={copyLink}>
            {copy.copy}
          </Button>
        </div>
        <p role="status" className="mt-2 text-lead">
          {copied ? <StatusText tone="ok">{copy.copied}</StatusText> : null}
        </p>
        <p className="mt-2">
          <Button variant="quiet" onClick={() => setStage("ask")}>
            {copy.change}
          </Button>
        </p>
      </div>
    );
  }
  return (
    <div>
      <Heading className={heading}>{copy.title}</Heading>
      <p className="mt-2 mb-3 text-lead text-mut">{copy.lede}</p>
      <fieldset ref={boxes} disabled={!ready}>
        <legend className="sr-only">{copy.title}</legend>
        <div className="grid grid-cols-[1fr_1fr_1.6fr] gap-2">
          <Input label={copy.day} inputMode="numeric" autoComplete="bday-day" maxLength={2} value={day} onChange={(e) => setDay(e.target.value)} onKeyDown={onEnter} invalid={invalid} aria-describedby={invalid ? "dob-error" : undefined} />
          <Input label={copy.month} inputMode="numeric" autoComplete="bday-month" maxLength={2} value={month} onChange={(e) => setMonth(e.target.value)} onKeyDown={onEnter} invalid={invalid} aria-describedby={invalid ? "dob-error" : undefined} />
          <Input label={copy.year} inputMode="numeric" autoComplete="bday-year" maxLength={4} value={year} onChange={(e) => setYear(e.target.value)} onKeyDown={onEnter} invalid={invalid} aria-describedby={invalid ? "dob-error" : undefined} />
        </div>
      </fieldset>
      <p id="dob-error" role="alert" className="mt-2 text-small font-semibold text-hot">
        {invalid ? copy.invalid : null}
      </p>
      <Button variant="primary" wide className="mt-3.5" onClick={next} disabled={!ready}>
        {copy.next}
      </Button>
      <noscript>
        <p className="mt-2 text-small font-semibold text-hot">{copy.noscript}</p>
      </noscript>
    </div>
  );
}
