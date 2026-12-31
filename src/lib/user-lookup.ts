import { prisma } from "@/lib/prisma";

/**
 * The account for an email address, however it's capitalized. Accounts keep
 * the address as typed at sign-up, and a phone keyboard may capitalize it one
 * time and not the next. Older accounts may differ only in capitals: then the
 * one typed exactly wins, or else the oldest.
 */
export async function findUserByEmail(email: string) {
  // Prisma's case-insensitive match treats "_" and "%" as wildcards, so its
  // results are compared again here.
  const matches = await prisma.user.findMany({
    where: { email: { equals: email, mode: "insensitive" } },
    orderBy: { createdAt: "asc" },
  });
  const same = matches.filter((u) => u.email.toLowerCase() === email.toLowerCase());
  return same.find((u) => u.email === email) ?? same[0] ?? null;
}
