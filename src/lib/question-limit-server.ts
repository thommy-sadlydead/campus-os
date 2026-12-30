import "server-only";
import { prisma } from "@/lib/prisma";
import { getAccess } from "@/lib/billing-server";
import { AI_LIMIT_MESSAGE, QUESTION_KEY_PREFIX, allowAiRequest, recordRateLimitEvent } from "@/lib/rate-limit";
import { QUESTION_WINDOW_MS, questionAllowance, questionLimitMessage, questionLimitsFor } from "@/lib/question-limit";

export type TakenQuestion =
  | { ok: true; /** Left after this one. */ left: number; /** Gives it back, for a question that got no answer. */ giveBack: () => Promise<void> }
  | { ok: false; message: string };

/**
 * Counts one question to the AI helper, if the student has one left. Counted
 * before the answer is written, so several asked at once can't all slip by.
 * It also counts toward the overall AI limit, which a given-back question
 * still uses: a failed answer can cost money too.
 */
export async function takeQuestion(user: { id: string; timezone: string }): Promise<TakenQuestion> {
  const key = `${QUESTION_KEY_PREFIX}${user.id}`;
  const now = new Date();
  const [access, asked] = await Promise.all([
    getAccess(user.id),
    prisma.rateLimitEvent.findMany({
      where: { key, createdAt: { gt: new Date(now.getTime() - QUESTION_WINDOW_MS) } },
      select: { createdAt: true },
    }),
  ]);
  const limits = questionLimitsFor(access);
  const allowance = questionAllowance(asked.map((e) => e.createdAt), limits, now);
  if (allowance.left === 0) {
    const canUpgrade = access.kind === "trial" || access.kind === "none";
    return { ok: false, message: questionLimitMessage(allowance, limits, { tz: user.timezone, canUpgrade }) };
  }
  if (!(await allowAiRequest(user.id))) return { ok: false, message: AI_LIMIT_MESSAGE };

  const id = await recordRateLimitEvent(key);
  return {
    ok: true,
    left: allowance.left - 1,
    giveBack: async () => {
      await prisma.rateLimitEvent
        .deleteMany({ where: { id } })
        .catch((err) => console.error("Giving a question back failed:", err));
    },
  };
}
