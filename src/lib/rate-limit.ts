import "server-only";
import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";

// Sliding-window limits stored in Postgres (the RateLimitEvent model), not
// in memory: serverless instances don't share memory, so an in-process
// counter would reset on every cold start and never see other instances'
// traffic. An attempt is recorded first and counted second, so requests
// arriving at the same moment see each other and can't go past a limit
// together. (A burst right at the limit may refuse one it could have allowed.)

export interface RateLimitRule {
  limit: number;
  windowMs: number;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export const RATE_LIMITS = {
  // Failed logins (and failed current-password checks on the Account page),
  // per attempted email and per client IP. A successful login clears its
  // email's count. The per-IP limits below are backstops sized for a campus
  // network, where hundreds of students can share one public address; the
  // per-email and per-account limits do the real work.
  loginEmail: { limit: 10, windowMs: 15 * MINUTE },
  loginIp: { limit: 200, windowMs: 15 * MINUTE },
  // Sign-up attempts per client IP, wrong invite codes included.
  register: { limit: 60, windowMs: 60 * MINUTE },
  // "Forgot password?" requests, per address (so nobody's inbox gets
  // flooded) and per client IP. Each one can send an email.
  passwordResetEmail: { limit: 3, windowMs: 60 * MINUTE },
  passwordResetIp: { limit: 60, windowMs: 60 * MINUTE },
  // Interactive AI features together: dashboard, class assistant, assignment
  // breakdowns. Questions to the AI helper also have their own, lower limit
  // (src/lib/question-limit.ts).
  ai: { limit: 200, windowMs: DAY },
  // Scanned PDFs read by AI during a materials sync, whichever LMS they came
  // from. One over the limit is stored as not read yet; a later sync tries it.
  scan: { limit: 40, windowMs: DAY },
  // Refreshing Canvas grades after Today loads (src/lib/grades-server.ts):
  // once every six hours at most, per account.
  gradesRefresh: { limit: 1, windowMs: 6 * 60 * MINUTE },
  // The Chrome extension (src/app/api/lms-extension): pairing attempts per
  // account and, as a campus-sized backstop, per client IP, and file parts
  // uploaded per account (a big first import of every course's files fits
  // comfortably).
  extensionPair: { limit: 20, windowMs: 15 * MINUTE },
  extensionPairIp: { limit: 100, windowMs: 15 * MINUTE },
  extensionUpload: { limit: 4000, windowMs: DAY },
  // Course lists and file lists the extension sends, per account: one, and
  // one per course, each sync.
  extensionLists: { limit: 1000, windowMs: DAY },
  // New lectures (each one means an AssemblyAI transcription and a long
  // note-generation call), plus audio upload tokens as a backstop for
  // uploads that never become a lecture.
  lecture: { limit: 6, windowMs: DAY },
  upload: { limit: 20, windowMs: DAY },
  // Things added by hand together: notes, sections, links, readings, meeting
  // and free times. Far more than anyone types in a day; it stops a script
  // from filling the database everyone shares.
  added: { limit: 300, windowMs: DAY },
  // Free-access code guesses per account (src/app/account/actions.ts).
  freeAccessCode: { limit: 10, windowMs: 60 * MINUTE },
  // Connecting an LMS or previewing calendar links, per account: each one
  // makes requests to an outside address the student typed in.
  lmsConnect: { limit: 30, windowMs: 60 * MINUTE },
  // Syncing or rereading what's already connected, per account: the same requests.
  lmsSync: { limit: 60, windowMs: 60 * MINUTE },
  // ChatGPT or Claude reading an account through the MCP endpoint (src/app/mcp), per
  // account. Each call is a few database reads; this only stops runaways.
  mcp: { limit: 1000, windowMs: DAY },
} satisfies Record<string, RateLimitRule>;

export const AI_LIMIT_MESSAGE = `You've used the AI features ${RATE_LIMITS.ai.limit} times in the last 24 hours, which is the daily limit. They'll work again tomorrow.`;
export const SYNC_LIMIT_MESSAGE = "That's a lot of syncs in a short time. Wait a bit and try again.";
export const LECTURE_LIMIT_MESSAGE = `You've added ${RATE_LIMITS.lecture.limit} lectures in the last 24 hours, which is the daily limit. Try again tomorrow.`;
export const ADDED_LIMIT_MESSAGE = `You've added ${RATE_LIMITS.added.limit} things in the last 24 hours, which is the daily limit. Try again tomorrow.`;

// Longest window above; rows older than this can never count again. Questions
// to the AI helper are the exception: they count for 30 days.
const PRUNE_AFTER_MS = DAY;
const PRUNE_QUESTIONS_AFTER_MS = 30 * DAY;
export const QUESTION_KEY_PREFIX = "question:";

/** True when one more event for `key` would go over the rule. Records nothing. */
export async function isRateLimited(key: string, rule: RateLimitRule): Promise<boolean> {
  const recent = await prisma.rateLimitEvent.count({
    where: { key, createdAt: { gte: new Date(Date.now() - rule.windowMs) } },
  });
  return recent >= rule.limit;
}

/** Returns the new row's id. */
export async function recordRateLimitEvent(key: string): Promise<string> {
  const { id } = await prisma.rateLimitEvent.create({ data: { key }, select: { id: true } });
  // Opportunistic cleanup instead of a cron job (this app has none): about
  // one call in fifty prunes every row that's too old to matter.
  if (Math.random() < 0.02) {
    await prisma.rateLimitEvent
      .deleteMany({
        where: {
          OR: [
            { createdAt: { lt: new Date(Date.now() - PRUNE_AFTER_MS) }, NOT: { key: { startsWith: QUESTION_KEY_PREFIX } } },
            { createdAt: { lt: new Date(Date.now() - PRUNE_QUESTIONS_AFTER_MS) } },
          ],
        },
      })
      .catch((err) => console.error("Rate limit pruning failed:", err));
  }
  return id;
}

/**
 * Takes one place under the limit and returns its id, or null (keeping
 * nothing) when the limit is reached. releaseRateLimit gives the place back,
 * for attempts that turn out not to count, like a correct password.
 */
export async function claimRateLimit(key: string, rule: RateLimitRule): Promise<string | null> {
  // Refusing here saves a write, and keeps refused tries from piling up.
  if (await isRateLimited(key, rule)) return null;
  const id = await recordRateLimitEvent(key);
  const recent = await prisma.rateLimitEvent.count({
    where: { key, createdAt: { gte: new Date(Date.now() - rule.windowMs) } },
  });
  if (recent <= rule.limit) return id;
  await releaseRateLimit(id);
  return null;
}

export async function releaseRateLimit(id: string): Promise<void> {
  await prisma.rateLimitEvent.deleteMany({ where: { id } });
}

/** Checks and records in one step. Returns false, keeping nothing, when over the limit. */
export async function consumeRateLimit(key: string, rule: RateLimitRule): Promise<boolean> {
  return (await claimRateLimit(key, rule)) !== null;
}

export async function clearRateLimit(key: string): Promise<void> {
  await prisma.rateLimitEvent.deleteMany({ where: { key } });
}

/** One interactive AI request for this user, if they're under the daily limit. */
export async function allowAiRequest(userId: string): Promise<boolean> {
  return consumeRateLimit(`ai:${userId}`, RATE_LIMITS.ai);
}

/** One thing added by hand for this user, if they're under the daily limit. */
export async function allowAdding(userId: string): Promise<boolean> {
  return consumeRateLimit(`added:${userId}`, RATE_LIMITS.added);
}

/**
 * The client's IP as reported by Vercel's proxy, which sets
 * x-forwarded-for itself rather than trusting a client-sent value. Local
 * runs have no proxy, so every request there shares "unknown".
 */
export async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip")?.trim() || "unknown";
}
