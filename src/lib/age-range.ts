// The age range Apple shares with the iPhone and iPad app (never a birthdate):
// what counts as an answer, what it means for the account, and when to ask
// again. Pure, so both the browser and the server use it. The database side
// is src/lib/age-range-server.ts; the asking is src/components/AgeRangeCheck.tsx.

/** The terms' minimum age. */
export const MINIMUM_AGE = 13;

/** Ask Apple again this long after an answer. */
const ASK_AGAIN_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * As the app sends it: "at least low, younger than high". No low means
 * younger than the lowest age asked about; no high means the highest or older.
 */
export interface AgeRange {
  low: number | null;
  high: number | null;
}

/** What User keeps: when Apple answered and what it meant, never the range. */
export interface AgeCheck {
  ageCheckedAt: Date | null;
  agePaused: boolean;
}

function age(value: unknown): number | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 120 ? value : undefined;
}

/**
 * An answer from the app, or null when it doesn't say anything usable:
 * declined, empty or malformed. Null means "unknown", which changes nothing.
 */
export function parseAgeRange(answer: unknown): AgeRange | null {
  if (typeof answer !== "object" || answer === null) return null;
  const { shared, lower, upper } = answer as { shared?: unknown; lower?: unknown; upper?: unknown };
  if (shared !== true) return null;
  const low = age(lower);
  const high = age(upper);
  if (low === undefined || high === undefined) return null;
  if (low === null && high === null) return null;
  if (low !== null && high !== null && low >= high) return null;
  return { low, high };
}

/** True only when the whole range is below 13. "Under 16" isn't enough to know. */
export function isTooYoung(range: AgeRange): boolean {
  return range.high !== null && range.high <= MINIMUM_AGE;
}

export function isPaused(user: Pick<AgeCheck, "agePaused">): boolean {
  return user.agePaused;
}

/** Whether the app should ask Apple (which decides whether anything is shown). */
export function shouldAskAgeRange(user: AgeCheck, now: Date): boolean {
  if (isPaused(user)) return false;
  return !user.ageCheckedAt || now.getTime() - user.ageCheckedAt.getTime() > ASK_AGAIN_MS;
}

/** For the places that answer with text instead of a page: uploads, the extension, connected apps. */
export const ACCOUNT_PAUSED = "This Campus OS account is paused. Open Campus OS to see why.";
