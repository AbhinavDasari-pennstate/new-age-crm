"use client";

import { useSyncExternalStore } from "react";
import { Button } from "../ui/button";

const never = () => () => {};

// Printing needs a script, so the button is there only where scripts run.
export function PrintButton({ label }: { label: string }) {
  const running = useSyncExternalStore(never, () => true, () => false);
  return running ? (
    <Button type="button" onClick={() => window.print()}>
      {label}
    </Button>
  ) : null;
}
