"use client";

import { useEffect } from "react";
import { ownSubscription } from "../lib/push-device";

// On every staff page, with nothing on screen: a person with no My Day also ends an earlier person's reminder on this device.
export function ReminderOwnerCheck() {
  useEffect(() => {
    void ownSubscription();
  }, []);
  return null;
}
