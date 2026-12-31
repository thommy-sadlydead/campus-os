import "server-only";
import { prisma } from "@/lib/prisma";
import { isPaused, isTooYoung, type AgeRange } from "@/lib/age-range";

/** For code that has only the account's id; pages go through requireUser. */
export async function isAccountPaused(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { agePaused: true } });
  return user !== null && isPaused(user);
}

/**
 * Saves what the range means for the account, not the range. A paused account stays paused whatever comes in
 * later: anyone can send a request that claims to be the app, so only
 * clearing both fields by hand (after hearing from the student or a
 * parent) lifts it. The condition is in the query, so two answers at once
 * can't undo each other.
 */
export async function saveAgeRange(userId: string, range: AgeRange): Promise<void> {
  await prisma.user.updateMany({
    where: { id: userId, agePaused: false },
    data: { agePaused: isTooYoung(range), ageCheckedAt: new Date() },
  });
}
