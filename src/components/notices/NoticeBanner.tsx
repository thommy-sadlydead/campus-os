import { formatInTimeZone } from "date-fns-tz";
import { NoticeCard } from "@/components/notices/NoticeCard";
import { getCurrentUser } from "@/lib/auth";
import { getAccess } from "@/lib/billing-server";
import { appliesLabel, nextNotice, NOTICES } from "@/lib/notices";
import { prisma } from "@/lib/prisma";

/** A change the student has to be told about (src/lib/notices.ts), on every page until they press "Got it". */
export async function NoticeBanner() {
  // Nothing announced: no database query.
  if (NOTICES.length === 0) return null;
  const user = await getCurrentUser();
  if (!user) return null;
  const [seen, access] = await Promise.all([
    prisma.noticeSeen.findMany({ where: { userId: user.id }, select: { noticeId: true } }),
    getAccess(user.id),
  ]);
  const now = new Date();
  const notice = nextNotice(
    NOTICES,
    { createdAt: user.createdAt, subscribed: access.kind === "subscribed", seen: seen.map((s) => s.noticeId) },
    now
  );
  if (!notice) return null;
  return (
    <NoticeCard
      key={notice.id}
      id={notice.id}
      title={notice.title}
      body={notice.body}
      applies={appliesLabel(notice, formatInTimeZone(now, user.timezone, "yyyy-MM-dd"))}
      link={notice.link}
    />
  );
}
