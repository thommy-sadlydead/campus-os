// Whether a student has allowed AI features (User.aiConsentAt). Every
// feature that sends their data to Anthropic or AssemblyAI checks this
// first, on the server: class and dashboard answers, assignment breakdowns,
// email sorting, lecture transcripts and notes, and reading
// scanned PDFs. Without it those features either fall back to the non-AI
// version (email sorting, breakdowns) or say how to turn AI on.

/** Set by "Not now" on the dashboard's ask, so it stays away for a month. */
export const AI_NOT_NOW_COOKIE = "campusos_ai_not_now";

export const AI_CONSENT_MESSAGE = "This uses AI, which is turned off. Turn on AI features in Account to use it.";

export function hasAiConsent(user: { aiConsentAt: Date | null }): boolean {
  return user.aiConsentAt != null;
}

/**
 * When the AI permission and the Connect Gmail page began saying that every
 * new inbox message is sent, personal ones included.
 */
export const EMAIL_AI_WORDING_SINCE = new Date("2026-12-30T18:00:00Z");

/**
 * Whether AI may sort a connected inbox. "ask": the student allowed AI and
 * connected Gmail before EMAIL_AI_WORDING_SINCE, so they're asked once, and
 * nothing from their inbox is sent until they say yes. "off": AI features
 * are off altogether. Only "allowed" sends anything.
 */
export type EmailAiChoice = "off" | "ask" | "allowed" | "declined";

export function emailAiChoice(
  user: { aiConsentAt: Date | null },
  account: { connectedAt: Date; aiSorting: boolean | null }
): EmailAiChoice {
  if (!user.aiConsentAt) return "off";
  if (account.aiSorting !== null) return account.aiSorting ? "allowed" : "declined";
  const sawWording = user.aiConsentAt >= EMAIL_AI_WORDING_SINCE || account.connectedAt >= EMAIL_AI_WORDING_SINCE;
  return sawWording ? "allowed" : "ask";
}
