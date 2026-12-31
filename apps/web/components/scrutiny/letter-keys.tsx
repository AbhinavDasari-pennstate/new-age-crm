"use client";

import { useEffect, useRef, useState } from "react";

// The letter keys of the scrutiny page: each presses the control that says data-key="<letter>", so a key can do nothing a
// Tab and Enter could not. Nothing fires while a field has the focus, with Ctrl, Alt or Meta, while the reject form is open,
// on a held key, or after a form has already been sent. A person can turn them off (WCAG 2.1.4) and the choice is remembered.

const STORE = "na_letter_keys";

export function LetterKeys({ on: onText, off: offText, hint }: { on: string; off: string; hint: string }) {
  const [on, setOn] = useState<boolean | null>(null);
  const sent = useRef(false);

  useEffect(() => {
    let off = false;
    try {
      off = localStorage.getItem(STORE) === "off";
    } catch {
      // A browser that keeps nothing: the keys are on.
    }
    setOn(!off);
  }, []);

  useEffect(() => {
    if (on === null) return;
    document.documentElement.dataset.letterKeys = on ? "on" : "off";
  }, [on]);

  useEffect(() => {
    const submitted = () => {
      sent.current = true;
    };
    const shown = () => {
      sent.current = false;
    };
    const press = (e: KeyboardEvent) => {
      if (!on || sent.current || e.repeat || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
      const at = e.target instanceof HTMLElement ? e.target : null;
      if (at?.closest("input, select, textarea, [contenteditable]") || document.querySelector("details[data-reject][open]")) return;
      const letter = e.key.toLowerCase();
      if (!["v", "r", "a", "c", "n"].includes(letter)) return;
      const control = document.querySelector<HTMLElement>(`[data-key="${letter}"]`);
      if (!control) return;
      e.preventDefault();
      control.click();
      // R opens the form and moves to the reason, so the next keys go into it.
      if (letter === "r") control.parentElement?.querySelector("select")?.focus();
    };
    document.addEventListener("submit", submitted);
    window.addEventListener("pageshow", shown);
    window.addEventListener("keydown", press);
    return () => {
      document.removeEventListener("submit", submitted);
      window.removeEventListener("pageshow", shown);
      window.removeEventListener("keydown", press);
    };
  }, [on]);

  // Without JavaScript there are no letter keys, so there is no switch either.
  if (on === null) return null;
  const flip = () => {
    try {
      localStorage.setItem(STORE, on ? "off" : "on");
    } catch {
      // Not remembered, but still off for this page.
    }
    setOn(!on);
  };
  return (
    <div className="max-md:hidden">
      <button type="button" onClick={flip} aria-pressed={on} className="inline-flex min-h-11 min-w-11 items-center font-semibold text-pri underline underline-offset-4">
        {on ? onText : offText}
      </button>
      {on ? <p className="text-note text-mut">{hint}</p> : null}
    </div>
  );
}
