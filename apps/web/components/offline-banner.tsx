"use client";

import { useEffect, useState, type ReactNode } from "react";
import { appCopy } from "../lib/app-copy";
import { Button } from "./ui/button";
import { MarginPage, MarginRow } from "./ui/margin";

export function OfflineBanner({ lang, seal, children }: { lang: string; seal: string; children: ReactNode }) {
  const [offline, setOffline] = useState(false);
  const i = lang === "hi" ? 1 : 0;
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
          <MarginRow
            margin={<span aria-hidden="true" className="block text-center font-serif text-[20px] font-semibold tracking-[-1px] text-mar-ink">{seal}</span>}
            marginClassName="pt-3"
            columnClassName="bg-tint py-3 text-body text-tint-ink"
          >
            <div lang={lang}>
              <p role="status" className="mb-3">{appCopy.offline[i]}</p>
              <Button asChild variant="secondary" className="h-11!">
                <a href="">{appCopy.retry[i]}</a>
              </Button>
            </div>
          </MarginRow>
        </MarginPage>
      ) : null}
      <div hidden={offline}>{children}</div>
    </>
  );
}
