"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { appCopy } from "../lib/app-copy";
import { Button } from "./ui/button";
import { MarginPage, MarginRow } from "./ui/margin";

type InstallEvent = Event & { prompt(): Promise<void> };
let visit: string | undefined;

export function InstallApp() {
  const [offer, setOffer] = useState<InstallEvent | null>(null);
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js").then(async () => {
        const old = await navigator.serviceWorker.getRegistration("/staff/");
        if (old?.scope === location.origin + "/staff/") await old.unregister();
      }).catch(() => {});
    }
    try {
      // Count the document once even if React runs the effect twice.
      if (!visit) {
        const previous = localStorage.getItem("app-visits");
        visit = previous === "dismissed" ? previous : previous ? "2" : "1";
        if (visit !== previous) localStorage.setItem("app-visits", visit);
      }
    } catch {
      return;
    }
    const show = (event: Event) => {
      event.preventDefault();
      if (visit === "2" && localStorage.getItem("app-visits") === "2") setOffer(event as InstallEvent);
    };
    window.addEventListener("beforeinstallprompt", show);
    return () => window.removeEventListener("beforeinstallprompt", show);
  }, []);
  if (!offer) return null;
  const hi = document.querySelector("body [lang]")?.getAttribute("lang") === "hi";
  const i = hi ? 1 : 0;
  const line = (
    <MarginPage as="aside">
      <MarginRow>
        <div lang={hi ? "hi" : "en"} className="flex flex-wrap gap-x-5">
          <Button variant="quiet" onClick={() => { setOffer(null); void offer.prompt(); }}>{appCopy.install[i]}</Button>
          <Button variant="quiet" onClick={() => { setOffer(null); localStorage.setItem("app-visits", "dismissed"); }}>{appCopy.later[i]}</Button>
        </div>
      </MarginRow>
    </MarginPage>
  );
  // Every move to another page is a full load (the app has no client router), so the slot found here is never stale.
  const slot = document.querySelector("[data-install-line]");
  return slot ? createPortal(line, slot) : line;
}
