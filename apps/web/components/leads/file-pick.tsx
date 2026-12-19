"use client";

import { useState } from "react";

// The sheet to upload. A browser writes "Choose file" and "No file chosen" in its own language, so on a Hindi page the control is ours:
// a button with the Hindi words and, beside it, the name of the file picked. The real file input lies over the button (see through), so a
// click, the keyboard and the browser's own "fill this in" message all still work on it.
export function FilePick({ label, name, accept, choose, none }: { label: string; name: string; accept: string; choose: string; none: string }) {
  const [file, setFile] = useState("");
  return (
    <div>
      <span id={`${name}-label`} className="mb-1 block text-small font-semibold">{label}</span>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <label className="relative inline-flex h-12 items-center justify-center rounded-na border border-line2 bg-paper px-[18px] font-semibold text-ink has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--na-focus)] md:h-11 md:px-3.5">
          {choose}
          <input
            type="file"
            name={name}
            required
            accept={accept}
            aria-describedby={`${name}-label`}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
            onChange={(e) => setFile(e.target.files?.[0]?.name ?? "")}
          />
        </label>
        <span className="min-w-0 break-all text-note text-mut">{file || none}</span>
      </div>
    </div>
  );
}
