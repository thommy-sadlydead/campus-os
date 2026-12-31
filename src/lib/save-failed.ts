import { unstable_rethrow } from "next/navigation";

export const SAVE_FAILED = "That didn't save. Check your connection and try again.";

/**
 * For the `catch` around a Server Action called from a button. An error left
 * uncaught there (no connection, say) replaces the whole page with "This page
 * didn't load"; this gives the text to show beside the button instead.
 * Next.js's own signals, like the redirect to sign in, are passed on.
 */
export function saveFailed(err: unknown): string {
  unstable_rethrow(err);
  return SAVE_FAILED;
}
