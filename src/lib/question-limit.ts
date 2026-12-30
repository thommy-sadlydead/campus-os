import { formatInTimeZone } from "date-fns-tz";
import type { Access } from "@/lib/billing";

// How many questions a student can ask the AI helper (Today's "Ask about
// everything" and each class's assistant). The helper is free to use, and
// each answer costs real money, so there's a limit; a subscription only
// raises it. Pure (tests/question-limit.test.ts); the counting is in
// question-limit-server.ts.

const DAY_MS = 24 * 60 * 60 * 1000;
export const QUESTION_WINDOW_MS = 30 * DAY_MS;

export interface QuestionLimits {
  /** Questions in any 24 hours. */
  day: number;
  /** Questions in any 30 days. */
  month: number;
}

export const QUESTION_LIMITS = {
  standard: { day: 10, month: 50 },
  // Subscribers, and accounts with free access for good.
  subscriber: { day: 40, month: 300 },
} satisfies Record<string, QuestionLimits>;

/** "Questions left" shows under an answer once there are this few. */
export const SHOW_LEFT_AT = 3;

export function questionLimitsFor(access: Access): QuestionLimits {
  return access.kind === "subscribed" || access.kind === "free" ? QUESTION_LIMITS.subscriber : QUESTION_LIMITS.standard;
}

export interface QuestionAllowance {
  left: number;
  /** Which limit is used up, when none are left. */
  reached: "day" | "month" | null;
  /** When the next question frees up, when none are left. */
  nextAt: Date | null;
}

/** What's left, from when the last 30 days' questions were asked (in any order). */
export function questionAllowance(askedAt: Date[], limits: QuestionLimits, now: Date): QuestionAllowance {
  const nowMs = now.getTime();
  const month = askedAt
    .map((d) => d.getTime())
    .filter((t) => t > nowMs - QUESTION_WINDOW_MS)
    .sort((a, b) => a - b);
  const day = month.filter((t) => t > nowMs - DAY_MS);
  const left = Math.max(0, Math.min(limits.day - day.length, limits.month - month.length));
  if (left > 0) return { left, reached: null, nextAt: null };

  // A window has room again once enough of its oldest questions age out.
  const dayFreeAt = day.length >= limits.day ? day[day.length - limits.day] + DAY_MS : 0;
  const monthFreeAt = month.length >= limits.month ? month[month.length - limits.month] + QUESTION_WINDOW_MS : 0;
  return { left: 0, reached: monthFreeAt > dayFreeAt ? "month" : "day", nextAt: new Date(Math.max(dayFreeAt, monthFreeAt)) };
}

export function questionLimitMessage(
  { reached, nextAt }: QuestionAllowance,
  limits: QuestionLimits,
  { tz, canUpgrade }: { tz: string; canUpgrade: boolean }
): string {
  const used =
    reached === "month"
      ? `You've used your ${limits.month} questions for the last 30 days.`
      : `You've used your ${limits.day} questions for the last 24 hours.`;
  const next = nextAt ? ` You can ask again ${formatInTimeZone(nextAt, tz, "EEEE, MMMM d 'at' h:mm a")}.` : "";
  return `${used}${next}${canUpgrade ? " Everything else still works. Subscribers get more questions." : ""}`;
}

/** The note under an answer when few are left, or null. */
export function questionsLeftNote(left: number | undefined): string | null {
  if (left === undefined || left > SHOW_LEFT_AT) return null;
  if (left === 0) return "That was your last question for now.";
  return `${left} question${left === 1 ? "" : "s"} left for now.`;
}
