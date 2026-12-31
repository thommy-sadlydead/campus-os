import type { PrismaClient } from "@prisma/client";
import { parseReport } from "@/lib/lms/report";

// Classes Canvas says are finished (SyncReport.finished, set by
// src/lib/canvas-sync.ts) that Today asks about once. "Hide them" archives
// them; "Keep them" is remembered in a cookie, so it isn't asked again here.

export const KEEP_FINISHED_COOKIE = "campusos_keep_finished";

/** More than a student finishes in years; keeps the cookie small. */
const MAX_KEPT = 60;

export function keptClassIds(cookie: string | undefined): string[] {
  return (cookie ?? "").split(".").filter((id) => /^[a-z0-9]+$/i.test(id));
}

/** The cookie's new value after "Keep them". */
export function keepClasses(cookie: string | undefined, ids: string[]): string {
  return [...new Set([...keptClassIds(cookie), ...ids])].slice(-MAX_KEPT).join(".");
}

export async function finishedClassesToAskAbout(
  prisma: PrismaClient,
  userId: string,
  keptCookie: string | undefined
): Promise<{ id: string; name: string }[]> {
  const account = await prisma.canvasAccount.findUnique({ where: { userId }, select: { lastSyncReport: true } });
  const finished = parseReport(account?.lastSyncReport)?.finished ?? [];
  if (finished.length === 0) return [];
  return prisma.class.findMany({
    where: { userId, lmsProvider: "canvas", archived: false, lmsCourseId: { in: finished }, id: { notIn: keptClassIds(keptCookie) } },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}
