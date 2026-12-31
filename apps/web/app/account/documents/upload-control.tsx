"use client";

import { useRouter } from "next/navigation";
import { startTransition, useEffect, useId, useRef, useState, useSyncExternalStore, type ChangeEvent, type ReactNode } from "react";
import { Button } from "../../../components/ui/button";
import { StatusText, type StatusTone } from "../../../components/ui/status-text";
import { copy, type DocumentsCopy } from "../../../lib/documents-copy";
import type { Lang } from "../../../lib/messages";
import { sendDocument, type Progress } from "../../../lib/upload";
import { browserDeps, prepare, type Ready } from "./browser";

type Local = null | { kind: "preparing" } | { kind: "sending"; progress: Progress } | { kind: "problem"; problem: keyof DocumentsCopy["problem"] };

// How many files are on their way. While any is, the page is not refreshed: a refresh that failed on a weak connection
// would reload the page and lose them.
let uploading = 0;

/** While something is being checked, the page's data is read again every 5 seconds, with no reload and no move of focus. */
export function RefreshWhileChecking({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine && uploading === 0) router.refresh();
    }, 5000);
    return () => clearInterval(timer);
  }, [active, router]);
  return null;
}

const never = () => () => undefined;

/** One row's status and actions. The status from the server shows until a file is chosen here; then what is happening now. */
export function UploadControl({ lang, applicationId, docType, label, canSend, again, todo, tone, text, earlier, hasEarlier, children }: {
  lang: Lang; applicationId: string; docType: string; label: string; canSend: boolean; again: boolean;
  /** The person still has something to do here, so the control is the loud one. */
  todo: boolean; tone: StatusTone; text: string;
  /** The sentence that says the college still has the clean file, when there is one. */
  earlier: string | null;
  hasEarlier: boolean;
  /** The form that opens the clean file. */
  children?: ReactNode;
}) {
  const c = copy(lang);
  const id = useId();
  const router = useRouter();
  const [local, setLocal] = useState<Local>(null);
  const [kept, setKept] = useState<Ready | null>(null);
  const words = useRef<HTMLParagraphElement>(null);
  // No control until the script runs: without it nothing could be sent.
  const ready = useSyncExternalStore(never, () => true, () => false);
  const busy = local?.kind === "preparing" || local?.kind === "sending";

  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent): void => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  async function send(file: Ready): Promise<void> {
    // The button that was pressed goes away, so the keyboard is left on the words that say what is happening.
    words.current?.focus();
    setKept(file);
    setLocal({ kind: "sending", progress: { state: "sending", percent: 0 } });
    uploading += 1;
    try {
      const outcome = await sendDocument(browserDeps, { applicationId, docType, ...file }, (progress) => setLocal({ kind: "sending", progress }));
      if (outcome === "done") {
        startTransition(() => {
          router.refresh();
          setLocal(null);
        });
      } else setLocal({ kind: "problem", problem: outcome });
    } catch {
      setLocal({ kind: "problem", problem: "failed" });
    } finally {
      uploading -= 1;
    }
  }

  async function chosen(e: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = e.target.files?.[0];
    // The same file can be chosen again after a failure.
    e.target.value = "";
    if (!file) return;
    words.current?.focus();
    setLocal({ kind: "preparing" });
    const made = await prepare(file);
    if (typeof made === "string") setLocal({ kind: "problem", problem: made });
    else await send(made);
  }

  const p = local?.kind === "sending" ? local.progress : null;
  const said: { tone: StatusTone; text: string } =
    local === null ? { tone, text }
    : local.kind === "preparing" ? { tone: "plain", text: c.send.preparing }
    : local.kind === "problem" ? { tone: "hot", text: c.problem[local.problem] }
    : local.progress.state === "sending" ? { tone: "plain", text: c.send.sending }
    : { tone: "warn", text: local.progress.state === "paused" ? c.send.paused(local.progress.percent) : c.send.retrying(local.progress.percent) };

  return (
    <>
      {/* Only the words are read out; the percent beside them changes too often to be. */}
      <p ref={words} tabIndex={-1} role="status" className={said.text ? "mb-1.5 text-lead" : undefined} data-testid="status">
        {said.text ? <StatusText tone={said.tone}>{said.text}</StatusText> : null}
      </p>
      {p?.state === "sending" ? <p className="text-lead font-semibold tabular-nums" data-testid="percent">{c.send.sent(p.percent)}</p> : null}
      {(local ? again : hasEarlier) && earlier ? <p className="text-body text-mut">{earlier}</p> : null}
      {local?.kind === "problem" && local.problem === "signed_out" ? (
        <p>
          <a className="inline-flex min-h-11 min-w-11 items-center text-pri underline underline-offset-4" href={lang === "hi" ? "/sign-in?lang=hi" : "/sign-in"}>{c.send.signIn}</a>
        </p>
      ) : null}
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        {local?.kind === "problem" && local.problem === "failed" && kept ? (
          <Button variant="primary" onClick={() => void send(kept)}>{c.send.retry}</Button>
        ) : null}
        {ready && canSend && !busy ? (
          <span className="contents">
            <input id={id} type="file" accept="application/pdf,image/*" className="peer sr-only" onChange={(e) => void chosen(e)} />
            <Button variant={(local?.kind === "problem" ? local.problem !== "failed" : todo) ? "primary" : "secondary"} asChild className="cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-pri">
              <label htmlFor={id}>
                {again ? c.send.again : c.send.choose}
                <span className="sr-only">: {label}</span>
              </label>
            </Button>
          </span>
        ) : null}
        {children}
      </div>
    </>
  );
}
