import "server-only";
import { prisma } from "@/lib/prisma";
import { isPaused, MINIMUM_AGE, type AgeRange } from "@/lib/age-range";

/** For code that has only the account's id; pages go through requireUser. */
export async function isAccountPaused(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { ageRangeHigh: true } });
  return user !== null && isPaused(user);
}

/**
 * Saves what Apple shared. A paused account stays paused whatever comes in
 * later: anyone can send a request that claims to be the app, so only
 * clearing the three fields by hand (after hearing from the student or a
 * parent) lifts it. The condition is in the query, so two answers at once
 * can't undo each other.
 */
export async function saveAgeRange(userId: string, range: AgeRange): Promise<void> {
  await prisma.user.updateMany({
    where: { id: userId, OR: [{ ageRangeHigh: null }, { ageRangeHigh: { gt: MINIMUM_AGE } }] },
    data: { ageRangeLow: range.low, ageRangeHigh: range.high, ageRangeAt: new Date() },
  });
}
