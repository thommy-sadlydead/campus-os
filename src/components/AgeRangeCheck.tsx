"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { AgeRangeNative, hasNativePlugin } from "@/lib/native-app";
import { saveAgeRangeAction } from "@/app/paused/actions";

/** After the student says no, leave them alone this long. */
const DECLINED_MS = 30 * 24 * 60 * 60 * 1000;
/** Accounts already checked since the app opened: every page mounts this again. */
const checked = new Set<string>();

function declinedRecently(key: string): boolean {
  try {
    return Date.now() - Number(localStorage.getItem(key) ?? 0) < DECLINED_MS;
  } catch {
    return false; // storage unavailable; Apple remembers the answer too
  }
}

/**
 * In the iPhone and iPad app, where Apple says the law asks for it: gets the
 * student's age range from Apple and sends it to be checked. Apple decides whether to show
 * its sheet. No answer, a "no", an error, an older phone, an older app and the
 * website all change nothing. Renders nothing.
 */
export function AgeRangeCheck({ userId }: { userId: string }) {
  const pathname = usePathname();

  useEffect(() => {
    // Not over a recording that may be running.
    if (pathname === "/record" || checked.has(userId) || !hasNativePlugin("AgeRange")) return;
    checked.add(userId);
    const key = `campusos-age-range-declined:${userId}`;
    void (async () => {
      try {
        const { ageRange } = await AgeRangeNative.requirements();
        if (!ageRange || declinedRecently(key)) return;
        const answer = await AgeRangeNative.requestRange();
        if (!answer.shared) {
          localStorage.setItem(key, String(Date.now()));
          return;
        }
        const { paused } = await saveAgeRangeAction(answer);
        // A full load, so no page already in memory stays open.
        if (paused) window.location.assign("/paused");
      } catch (err) {
        console.error("Age range check failed:", err);
      }
    })();
  }, [pathname, userId]);

  return null;
}
