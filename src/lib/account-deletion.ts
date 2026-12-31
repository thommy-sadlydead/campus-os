import "server-only";
import { del, list } from "@vercel/blob";
import { prisma } from "@/lib/prisma";
import { deleteAssemblyAITranscripts } from "@/lib/assemblyai";
import { decryptSecret } from "@/lib/crypto";
import { revokeGoogleToken } from "@/lib/google-oauth";
import { cancelStripeSubscription } from "@/lib/stripe";

/** A website subscription may still be on, so nothing was deleted. */
export class SubscriptionNotCanceledError extends Error {}

/** How long each of the two file storage steps (finding files, deleting them) may take. */
const STORAGE_STEP_MS = 5_000;

/**
 * Runs one storage step, giving up after STORAGE_STEP_MS. The Blob client
 * retries a failure up to 10 times with growing waits, long enough for the
 * whole request to time out with the account still there. Its abort signal
 * isn't noticed during those waits, so the race is what ends the step on
 * time; the signal stops the leftover work.
 */
async function withinStorageLimit(step: (abortSignal: AbortSignal) => Promise<unknown>): Promise<void> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("File storage took too long"));
      controller.abort();
    }, STORAGE_STEP_MS);
  });
  try {
    await Promise.race([step(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Adds to `urls` every file still in Blob storage under a class's folders.
 * Uploads go to lectures/<classId>/ and materials/<classId>/, so this also
 * finds one whose upload finished but never became a lecture, or that an
 * earlier delete missed; no database row points at those. Folders are read
 * side by side, and what was found before a failure stays in `urls`.
 */
async function addLeftoverUploads(classIds: string[], urls: Set<string>, abortSignal: AbortSignal): Promise<void> {
  const prefixes = classIds.flatMap((id) => [`lectures/${id}/`, `materials/${id}/`]);
  await Promise.all(
    prefixes.map(async (prefix) => {
      let cursor: string | undefined;
      do {
        const page = await list({ prefix, cursor, abortSignal });
        for (const blob of page.blobs) urls.add(blob.url);
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
    })
  );
}

/**
 * Deletes a user and everything tied to them. Database rows go through the
 * schema's onDelete: Cascade relations (every model hangs off User directly
 * or through Class).
 *
 * Website subscriptions are canceled at Stripe before anything else. If one
 * can't be, this throws SubscriptionNotCanceledError with nothing deleted, so
 * the student can try again.
 *
 * Copies held by other outside services are cleaned up next: lecture audio
 * and other uploads in Vercel Blob, transcripts at AssemblyAI, and the Gmail
 * grant at Google. Each of those is best effort, logged on failure (file
 * storage also has a time limit), and never blocks the account itself from
 * being deleted. An App Store subscription can only be canceled by its owner
 * in iPhone Settings; the Account page says so before deleting.
 *
 * The Canvas access token, Schoology API key and Brightspace/Blackboard
 * calendar links are the user's own credentials, made in those systems.
 * None of them can be revoked from here, so deleting our encrypted copies
 * (via the cascade) is all we can do; the privacy page tells users where to
 * revoke them.
 */
export async function deleteUserAndData(userId: string): Promise<void> {
  const [user, classes, lectures, emailAccount, stripeSubscriptions] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } }),
    prisma.class.findMany({ where: { userId }, select: { id: true } }),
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

  const fileUrls = new Set(lectures.map((l) => l.audioUrl).filter((url): url is string => Boolean(url)));
  try {
    await withinStorageLimit((signal) => addLeftoverUploads(classes.map((c) => c.id), fileUrls, signal));
  } catch (err) {
    console.error("Account deletion: listing uploaded files failed:", err);
  }
  if (fileUrls.size > 0) {
    try {
      await withinStorageLimit((abortSignal) => del([...fileUrls], { abortSignal }));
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
            `added:${userId}`,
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
            `lms-connect:${userId}`,
            `login-email:${user.email.toLowerCase()}`,
            `password-reset-email:${user.email.toLowerCase()}`,
          ],
        },
      },
    }),
    prisma.user.delete({ where: { id: userId } }),
  ]);
}
