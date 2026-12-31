"use client";

import { useEffect, useRef } from "react";

// A role that needs programmes is not posted with none ticked, so the email and name already typed are not lost. The browser says
// why on the first box. The server refuses the same, which is what a browser without JavaScript gets.
export function ProgrammeRequired({ roles, message }: { roles: string[]; message: string }) {
  const at = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = at.current?.closest("form");
    if (!form) return;
    const check = () => {
      const boxes = [...form.querySelectorAll<HTMLInputElement>('input[name="programme"]')];
      const role = form.querySelector<HTMLSelectElement>('select[name="role"]')?.value ?? "";
      boxes[0]?.setCustomValidity(roles.includes(role) && !boxes.some((b) => b.checked) ? message : "");
    };
    check();
    form.addEventListener("change", check);
    return () => form.removeEventListener("change", check);
  });
  return <span ref={at} hidden />;
}
