import "server-only";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/billing-server";
import { AI_LIMIT_MESSAGE, QUESTION_KEY_PREFIX, allowAiRequest, recordRateLimitEvent, releaseRateLimit } from "@/lib/rate-limit";
import { QUESTION_WINDOW_MS, questionAllowance, questionLimitMessage, questionLimitsFor, type QuestionAllowance } from "@/lib/question-limit";

export type TakenQuestion =
  | { ok: true; /** Left after this one. */ left: number; /** Gives it back, for a question that got no answer. */ giveBack: () => Promise<void> }
  | { ok: false; message: string };

/**
 * Counts one question to the AI helper, if the student has one left. Counted
 * before the answer is written, and recorded before the final count (like
 * claimRateLimit), so several asked at once can't all slip by. It also
 * counts toward the overall AI limit, which a given-back question still
 * uses: a failed answer can cost money too.
 */
export async function takeQuestion(user: { id: string; timezone: string }): Promise<TakenQuestion> {
  const key = `${QUESTION_KEY_PREFIX}${user.id}`;
  const access = await getAccess(user.id);
  const limits = questionLimitsFor(access);
  const allowanceBesides = async (ownId?: string) => {
    const now = new Date();
    const asked = await prisma.rateLimitEvent.findMany({
      where: { key, createdAt: { gt: new Date(now.getTime() - QUESTION_WINDOW_MS) }, ...(ownId ? { id: { not: ownId } } : {}) },
      select: { createdAt: true },
    });
    return questionAllowance(asked.map((e) => e.createdAt), limits, now);
  };
  const refuse = (allowance: QuestionAllowance): TakenQuestion => {
    const canUpgrade = access.kind === "trial" || access.kind === "none";
    return { ok: false, message: questionLimitMessage(allowance, limits, { tz: user.timezone, canUpgrade }) };
  };

  // Refusing here saves a write, and keeps refused questions from piling up.
  const before = await allowanceBesides();
  if (before.left === 0) return refuse(before);

  const id = await recordRateLimitEvent(key);
  const besides = await allowanceBesides(id);
  if (besides.left === 0) {
    await releaseRateLimit(id);
    return refuse(besides);
  }
  if (!(await allowAiRequest(user.id))) {
    await releaseRateLimit(id);
    return { ok: false, message: AI_LIMIT_MESSAGE };
  }
  return {
    ok: true,
    left: besides.left - 1,
    giveBack: () => releaseRateLimit(id).catch((err) => console.error("Giving a question back failed:", err)),
  };
}
