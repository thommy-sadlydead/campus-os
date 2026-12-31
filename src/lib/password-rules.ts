import crypto from "node:crypto";
import { COMMON_PASSWORD_HASHES } from "@/lib/common-passwords";

// What a new password may not be, checked wherever one is set (sign-up,
// Account, reset link). No rules about capitals or symbols: length and not
// being an obvious guess matter more (OWASP ASVS 5.0, 6.2.4 to 6.2.11).
// Passwords from before these rules keep working. Used only on the server,
// so the list isn't sent to browsers; the length minimum is in account-forms.ts.

/** bcrypt ignores everything after this many bytes, without saying so. */
export const MAX_PASSWORD_BYTES = 72;

export const COMMON_PASSWORD_MESSAGE = "That password is easy to guess. Try a few unrelated words, or let your browser suggest one.";
export const LONG_PASSWORD_MESSAGE = "That password is too long. Try a shorter one.";

/** What's wrong with a new password, or null. */
export function newPasswordProblem(password: string, email: string): string | null {
  if (Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES) return LONG_PASSWORD_MESSAGE;

  const lower = password.toLowerCase();
  const address = email.trim().toLowerCase();
  // The student's own address, or our name, also with numbers or signs around it.
  const bare = (text: string) => text.replace(/[^\p{L}]/gu, "");
  const guessable =
    new Set(lower).size < 4 ||
    lower === address ||
    lower === address.split("@")[0] ||
    bare(lower) === "campusos" ||
    COMMON_PASSWORD_HASHES.has(crypto.createHash("sha256").update(lower).digest("hex").slice(0, 8));
  return guessable ? COMMON_PASSWORD_MESSAGE : null;
}
