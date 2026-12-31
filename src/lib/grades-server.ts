import "server-only";
import { prisma } from "@/lib/prisma";
import { savedCanvasToken } from "@/lib/crypto";
import { canvasRejectedToken, fetchActiveCourses, type CanvasCourse } from "@/lib/canvas";
import { CANVAS_TOKEN_REFUSED, failedReport, needsNewToken, parseReport } from "@/lib/lms/report";
import { canvasCourseGrade } from "@/lib/grades";
import { recordGrade } from "@/lib/grade-records";
import { RATE_LIMITS, consumeRateLimit } from "@/lib/rate-limit";

/**
 * Syncs only run when the student taps Sync now, so Today asks Canvas one
 * thing after it loads (with after(), so the page doesn't wait), at most
 * every six hours: every course with its total. That keeps grades current
 * for students with Grades on, and for everyone it notices an expired or
 * deleted token, which Today then says (CanvasStoppedCard). Never throws.
 */
export async function checkCanvasOnOpen(userId: string, { recordGrades }: { recordGrades: boolean }): Promise<void> {
  try {
    const account = await prisma.canvasAccount.findUnique({ where: { userId } });
    if (!account) return;
    if (!(await consumeRateLimit(`grades-refresh:${userId}`, RATE_LIMITS.gradesRefresh))) return;
    const now = new Date();
    const previous = parseReport(account.lastSyncReport);
    // Only while the token is still the one that was checked: a student who
    // pasted a new one while Canvas was answering keeps the new one's result.
    const saveReport = (lastSyncReport: string | null) =>
      prisma.canvasAccount.updateMany({ where: { userId, accessTokenEnc: account.accessTokenEnc }, data: { lastSyncReport } });

    let courses: CanvasCourse[];
    try {
      courses = await fetchActiveCourses({ baseUrl: account.baseUrl, token: savedCanvasToken(account.accessTokenEnc) });
    } catch (err) {
      // Only a refused token: an outage or a slow Canvas fixes itself.
      if (canvasRejectedToken(err) && !needsNewToken(previous)) {
        await saveReport(JSON.stringify(failedReport("canvas", now, CANVAS_TOKEN_REFUSED, true)));
      }
      throw err;
    }
    // Canvas accepts the token after all, so stop asking for a new one.
    if (needsNewToken(previous)) await saveReport(null);

    if (!recordGrades) return;
    for (const course of courses) {
      const grade = canvasCourseGrade(course);
      if (!grade) continue;
      const cls = await prisma.class.findUnique({
        where: { userId_lmsProvider_lmsCourseId: { userId, lmsProvider: "canvas", lmsCourseId: String(course.id) } },
        select: { id: true },
      });
      if (cls) await recordGrade(prisma, cls.id, grade, "canvas", now);
    }
  } catch (err) {
    console.error(`Canvas check failed for user ${userId}:`, err instanceof Error ? err.message : err);
  }
}
