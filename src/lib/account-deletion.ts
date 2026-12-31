import "server-only";
import { del } from "@vercel/blob";
import { prisma } from "@/lib/prisma";
import { deleteAssemblyAITranscripts } from "@/lib/assemblyai";
import { decryptSecret } from "@/lib/crypto";
import { revokeGoogleToken } from "@/lib/google-oauth";
import { cancelStripeSubscription } from "@/lib/stripe";

/** A website subscription may still be on, so nothing was deleted. */
export class SubscriptionNotCanceledError extends Error {}

/**
 * Deletes a user and everything tied to them. Database rows go through the
 * schema's onDelete: Cascade relations (every model hangs off User directly
 * or through Class).
 *
 * Website subscriptions are canceled at Stripe before anything else. If one
 * can't be, this throws SubscriptionNotCanceledError with nothing deleted, so
 * the student can try again.
 *
 * Copies held by other outside services are cleaned up next: lecture audio in
 * Vercel Blob, transcripts at AssemblyAI, and the Gmail grant at Google. Each
 * of those is best effort, logged on failure, and never blocks the account
 * itself from being deleted. An App Store subscription can only be canceled by its owner in iPhone Settings; the
 * Account page says so before deleting.
 *
 * The Canvas access token, Schoology API key and Brightspace/Blackboard
 * calendar links are the user's own credentials, made in those systems.
 * None of them can be revoked from here, so deleting our encrypted copies
 * (via the cascade) is all we can do; the privacy page tells users where to
 * revoke them.
 */
export async function deleteUserAndData(userId: string): Promise<void> {
  const [user, lectures, emailAccount, stripeSubscriptions] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } }),
    prisma.lecture.findMany({
      where: { class: { userId } },
      select: { audioUrl: true, assemblyaiId: true },
    }),
    prisma.emailAccount.findUnique({ where: { userId } }),
    prisma.subscription.findMany({
      where: { userId, source: "stripe", status: { in: ["active", "past_due"] } },
      select: { externalId: true },
    }),
  ]);

  for (const sub of stripeSubscriptions) {
    try {
      await cancelStripeSubscription(sub.externalId);
    } catch (err) {
      console.error("Account deletion: Stripe cancel failed:", err);
      throw new SubscriptionNotCanceledError();
    }
  }

  const audioUrls = lectures.map((l) => l.audioUrl).filter((url): url is string => Boolean(url));
  if (audioUrls.length > 0) {
    try {
      await del(audioUrls);
    } catch (err) {
      console.error("Account deletion: lecture audio cleanup failed:", err);
    }
  }

  await deleteAssemblyAITranscripts(lectures.map((l) => l.assemblyaiId));

  if (emailAccount) {
    try {
      await revokeGoogleToken(decryptSecret(emailAccount.refreshTokenEnc));
    } catch (err) {
      console.error("Account deletion: Gmail revoke failed:", err);
    }
  }

  // RateLimitEvent rows are keyed by string, not by a relation, so the
  // cascade doesn't reach them (see src/lib/rate-limit.ts for the keys).
  // Neither does a half-uploaded course file from the Chrome extension.
  await prisma.$transaction([
    prisma.extensionUploadPart.deleteMany({ where: { userId } }),
    prisma.rateLimitEvent.deleteMany({
      where: {
        key: {
          in: [
            `ai:${userId}`,
            `question:${userId}`,
            `lecture:${userId}`,
            `upload:${userId}`,
            `free-code:${userId}`,
            `mcp:${userId}`,
            `extension-upload:${userId}`,
            `extension-pair-user:${userId}`,
            `extension-lists:${userId}`,
            `lms-sync:${userId}`,
            `scan:${userId}`,
            `grades-refresh:${userId}`,
            `login-email:${user.email.toLowerCase()}`,
          ],
        },
      },
    }),
    prisma.user.delete({ where: { id: userId } }),
  ]);
}
