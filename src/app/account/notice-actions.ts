"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { NOTICES } from "@/lib/notices";
import { prisma } from "@/lib/prisma";

/** "Got it" on a notice (src/lib/notices.ts). The first time counts: pressing it again keeps that date. */
export async function acknowledgeNoticeAction(id: string): Promise<{ error?: string }> {
  const user = await requireUser({ allowWithoutAccess: true });
  if (!NOTICES.some((n) => n.id === id)) return {};
  try {
    await prisma.noticeSeen.createMany({ data: [{ userId: user.id, noticeId: id }], skipDuplicates: true });
  } catch (err) {
    console.error("Saving a seen notice failed:", err);
    return { error: "That didn't save. Try again." };
  }
  revalidatePath("/", "layout");
  return {};
}
