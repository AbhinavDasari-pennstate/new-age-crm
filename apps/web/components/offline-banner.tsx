"use client";

import { useEffect, useState, type ReactNode } from "react";
import { MarginPage, MarginRow } from "./ui/margin";

export function OfflineBanner({ lang, message, children }: { lang: string; message: string; children: ReactNode }) {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return (
    <>
      {offline ? (
        <MarginPage as="main" className="min-h-dvh">
          <MarginRow columnClassName="bg-tint py-3 text-body text-tint-ink">
            <p role="status" lang={lang}>{message}</p>
          </MarginRow>
        </MarginPage>
      ) : null}
      <div hidden={offline}>{children}</div>
    </>
  );
}
