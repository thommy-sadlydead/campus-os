"use client";

import { useEffect } from "react";
import { LocalNotifications } from "@capacitor/local-notifications";
import { isNativeApp } from "@/lib/native-app";
import { isReminderId } from "@/lib/reminders";

/**
 * In the app: cancels the due-date reminders already scheduled on this
 * device, for the page a paused account sees. Today schedules them again if
 * the account comes back. Renders nothing.
 */
export function StopReminders() {
  useEffect(() => {
    if (!isNativeApp()) return;
    void (async () => {
      const { notifications } = await LocalNotifications.getPending();
      const ours = notifications.filter((n) => isReminderId(n.id)).map((n) => ({ id: n.id }));
      if (ours.length > 0) await LocalNotifications.cancel({ notifications: ours });
    })().catch((err) => console.error("Couldn't cancel reminders:", err));
  }, []);
  return null;
}
