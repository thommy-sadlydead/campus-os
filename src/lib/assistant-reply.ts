/**
 * What Server Actions that wait for the AI return (the assistant, making
 * flashcards): the answer as a promise, not awaited. The browser runs one Server Action at a time, so an action that
 * waited for the answer (up to 150 seconds) kept a check-off made meanwhile
 * from being sent, and closing the page lost it.
 *
 * What produces the answer runs after the action has ended, so it can't call
 * revalidatePath or set cookies (Next.js throws): the browser refreshes the
 * page instead (router.refresh).
 */
export interface LaterReply<T> {
  reply: Promise<T>;
}

export const REPLY_FAILED = { answer: "Something went wrong. Try again in a moment.", usedAi: false, remember: false };

/** Never rejects: a failure is logged here, and `failed` tells the student to try again. */
export function replyLater<T>(answer: Promise<T>, failed: T): LaterReply<T> {
  return {
    reply: answer.catch((err) => {
      console.error("An AI answer failed:", err);
      return failed;
    }),
  };
}
