"use server";

import { requireUser } from "@/lib/auth";
import { parseAgeRange } from "@/lib/age-range";
import { isAccountPaused, saveAgeRange } from "@/lib/age-range-server";

/** iPhone and iPad app: uses the age range Apple shared, without keeping it. An answer that says nothing changes nothing. */
export async function saveAgeRangeAction(answer: unknown): Promise<{ paused: boolean }> {
  const user = await requireUser({ allowWithoutAccess: true, allowPaused: true });
  const range = parseAgeRange(answer);
  if (range) await saveAgeRange(user.id, range);
  return { paused: await isAccountPaused(user.id) };
}
