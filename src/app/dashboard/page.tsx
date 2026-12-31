import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { AppShell } from "@/components/AppShell";
import { TodayBoard, type TodayRow, type TodaySection } from "@/components/dashboard/TodayBoard";
import { WhatNowPanel } from "@/components/dashboard/WhatNowPanel";
import { AskPanel } from "@/components/dashboard/AskPanel";
import { RiskStatusCard } from "@/components/dashboard/RiskStatusCard";
import { NativeReminders } from "@/components/dashboard/NativeReminders";
import { EmailAiAsk } from "@/components/email/EmailAi";
import { AiConsentCard } from "@/components/account/AiConsent";
import { AI_NOT_NOW_COOKIE, emailAiChoice, hasAiConsent } from "@/lib/ai-consent";
import Link from "next/link";
import { loadWorkItemsForUser, getAvailableMinutesToday } from "@/lib/workload";
import { rankWorkItems, computeWorkloadSummary, type UrgencyBucket } from "@/lib/priority-engine";
import { assessRisk } from "@/lib/risk-engine";
import { dueShort, heroDate } from "@/lib/today";
import { stripHtml } from "@/lib/text";
import { FinishedClassesCard } from "@/components/dashboard/FinishedClassesCard";
import { KEEP_FINISHED_COOKIE, finishedClassesToAskAbout } from "@/lib/finished-classes";
import { CheckOffNote } from "@/components/connect/CheckOffNote";
import { getConnections } from "@/lib/lms/connections";
import { namesWithoutSubmissionStatus } from "@/lib/lms/providers";
import { isDemoAccount } from "@/lib/sample-classes";
import { gmailOpenTo } from "@/lib/gmail-access";
import { FirstClassesCard } from "@/components/dashboard/FirstClassesCard";
import { ChevronRightIcon, MailIcon } from "@/components/icons";
import { featuresFor } from "@/lib/features-server";
import { needsFeaturePick } from "@/lib/features";
import { FeatureChooserCard } from "@/components/dashboard/FeatureChooserCard";
import { CalendarLinkNote } from "@/components/schedule/CalendarLinkNote";
import { ClassTimesCard } from "@/components/dashboard/ClassTimesCard";
import { CLASS_TIMES_NOT_NOW_COOKIE, asksForClassTimes } from "@/lib/class-times";
import { after } from "next/server";
import { CanvasStoppedCard } from "@/components/dashboard/CanvasStoppedCard";
import { formatPastMoment } from "@/lib/time";
import { checkCanvasOnOpen } from "@/lib/grades-server";
import { gradeSlip, SLIP_WINDOW_DAYS } from "@/lib/grades";
import { weekBounds } from "@/lib/exam-prep";
import { StudyPlanCard } from "@/components/dashboard/StudyPlanCard";
import { ReviewDueCard } from "@/components/dashboard/ReviewDueCard";
import { GradeAlertsCard, type GradeAlert } from "@/components/dashboard/GradeAlertsCard";

// "Ask about everything" (askCrossAppAction) runs here: the study assistant
// can take a few rounds of lookups before writing a study guide, and stops
// gathering after 150 s (src/lib/study-agent/agent.ts), so it needs more
// than Vercel's default function duration.
export const maxDuration = 300;

const SECTION_TITLES: Record<UrgencyBucket, string> = {
  OVERDUE: "Overdue",
  TODAY: "Today",
  TOMORROW: "Tomorrow",
  THIS_WEEK: "This week",
  LATER: "Later",
  NO_DATE: "No due date",
  REVIEW: "To review",
};

const SECTION_ORDER: UrgencyBucket[] = ["OVERDUE", "TODAY", "TOMORROW", "THIS_WEEK", "LATER", "NO_DATE", "REVIEW"];

export default async function DashboardPage({
  searchParams,
}: {
  /** "calendar-link=kept" after a password reset (src/app/forgot-password/actions.ts). */
  searchParams: Promise<{ "calendar-link"?: string }>;
}) {
  const user = await requireUser();
  // Features are picked before any of the student's data shows (sign-up
  // sends a new account to /welcome; this catches one that got here
  // another way). Accounts from before the picker see a card instead.
  const demo = isDemoAccount(user.email);
  if (needsFeaturePick(user, { demo })) redirect("/welcome?new=1");
  const now = new Date();
  const week = weekBounds(now, user.timezone);
  const timesNotNow = (await cookies()).has(CLASS_TIMES_NOT_NOW_COOKIE);
  // The iPhone app adds this to its user agent (capacitor.config.json); only
  // it can show reminders, so only it gets the deadlines for them.
  const inApp = (await headers()).get("user-agent")?.includes("CampusOSApp") ?? false;

  // Everything below needs only the signed-in user, so it's all asked for at
  // once: one wait on the database instead of several in a row (Today took
  // about a second on the server on Nov 9, 2026). The lookups behind a
  // feature wait only for the feature check. AppShell's own lookups (features,
  // the LMS link) are cached for the request, so they reuse these.
  const featured = featuresFor(user).then(async (features) => {
    const [planSessions, weekSessions, dueDecks, gradedClasses] = await Promise.all([
      features.has("exam-prep")
        ? prisma.studySession.findMany({
            where: {
              userId: user.id,
              status: "PLANNED",
              startsAt: { lte: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000) },
              exam: { examAt: { gt: now } },
              class: { archived: false },
            },
            include: { class: { select: { name: true } }, exam: { select: { name: true } } },
            orderBy: { startsAt: "asc" },
            take: 8,
          })
        : Promise.resolve([]),
      features.has("exam-prep")
        ? prisma.studySession.findMany({ where: { userId: user.id, startsAt: { gte: week.start, lt: week.end } }, select: { status: true } })
        : Promise.resolve([]),
      features.has("smart-review")
        ? prisma.flashcardDeck.findMany({
            where: { class: { userId: user.id, archived: false } },
            select: { classId: true, class: { select: { name: true } }, _count: { select: { cards: { where: { dueAt: { lte: now } } } } } },
          })
        : Promise.resolve([]),
      features.has("grades")
        ? prisma.class.findMany({
            where: { userId: user.id, archived: false, gradePercent: { not: null } },
            select: {
              id: true,
              name: true,
              gradePercent: true,
              gradeTarget: true,
              officeHours: true,
              gradeSnapshots: { where: { takenAt: { gte: new Date(now.getTime() - SLIP_WINDOW_DAYS * 24 * 60 * 60 * 1000) } }, select: { percent: true, takenAt: true } },
            },
          })
        : Promise.resolve([]),
    ]);
    return { features, planSessions, weekSessions, dueDecks, gradedClasses };
  });
  const [
    { features, planSessions, weekSessions, dueDecks, gradedClasses },
    items,
    availableMinutesToday,
    pendingChangeCount,
    classCount,
    meetingCount,
    reminderDeadlines,
    connections,
    emailAccount,
    finishedClasses,
    hiddenCount,
  ] = await Promise.all([
    featured,
    loadWorkItemsForUser(user.id),
    getAvailableMinutesToday(user.id, now, user.timezone),
    prisma.pendingChange.count({ where: { userId: user.id, status: "PENDING" } }),
    prisma.class.count({ where: { userId: user.id, archived: false } }),
    // Only to decide whether to ask for class times, so not asked once the student has said "not now".
    timesNotNow ? Promise.resolve(0) : prisma.scheduleEvent.count({ where: { class: { userId: user.id, archived: false } } }),
    inApp
      ? prisma.assignment.findMany({
          where: {
            class: { userId: user.id, archived: false },
            dueAt: { gt: now, lte: new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000) },
            status: { notIn: ["SUBMITTED", "GRADED"] },
          },
          select: { name: true, dueAt: true, class: { select: { name: true } } },
          orderBy: { dueAt: "asc" },
          take: 100,
        })
      : Promise.resolve([]),
    getConnections(user.id),
    prisma.emailAccount.findUnique({ where: { userId: user.id }, select: { connectedAt: true, aiSorting: true } }),
    cookies().then((jar) => finishedClassesToAskAbout(prisma, user.id, jar.get(KEEP_FINISHED_COOKIE)?.value)),
    prisma.class.count({ where: { userId: user.id, archived: true } }),
  ]);
  // After this page is sent: refresh Canvas grades and notice a refused token (src/lib/grades-server.ts).
  const canvas = connections.find((c) => c.provider === "canvas");
  if (canvas) after(() => checkCanvasOnOpen(user.id, { recordGrades: features.has("grades") }));
  const reviewByClass = new Map<string, { classId: string; className: string; due: number }>();
  for (const d of dueDecks) {
    if (d._count.cards === 0) continue;
    const row = reviewByClass.get(d.classId) ?? { classId: d.classId, className: d.class.name, due: 0 };
    row.due += d._count.cards;
    reviewByClass.set(d.classId, row);
  }
  const gradeAlerts: GradeAlert[] = gradedClasses.flatMap((c) => {
    const slip = gradeSlip(c.gradePercent as number, c.gradeSnapshots, now, c.gradeTarget);
    return slip ? [{ classId: c.id, className: c.name, percent: c.gradePercent as number, slip, officeHours: c.officeHours }] : [];
  });
  const weekKept = weekSessions.filter((s) => s.status !== "SKIPPED");

  // For two weeks after connecting an LMS that doesn't say what's turned in
  // (Brightspace, Blackboard), a reminder that work here stays open until
  // it's checked off. The Assignments page always says so.
  const checkOffNames = namesWithoutSubmissionStatus(
    connections.filter((c) => now.getTime() - c.connectedAt.getTime() < 14 * 24 * 60 * 60 * 1000)
  );

  const ranked = rankWorkItems(items, now, user.timezone);
  const summary = computeWorkloadSummary(items, now, user.timezone, availableMinutesToday);
  const risk = assessRisk(ranked, summary, now, user.timezone);

  const grouped = new Map<UrgencyBucket, typeof ranked>();
  for (const r of ranked) {
    const list = grouped.get(r.bucket) ?? [];
    list.push(r);
    grouped.set(r.bucket, list);
  }

  // A brand-new account has nothing to rank yet; a green "on track" status
  // would be wrong, so it gets the first step instead.
  if (classCount === 0) {
    return (
      <AppShell active="/dashboard" userName={user.name ?? user.email}>
        {canvas?.tokenRefused && (
          <div className="mb-6">
            <CanvasStoppedCard />
          </div>
        )}
        <FirstClassesCard
          connected={connections.map((c) => c.provider)}
          extensionReady={!!process.env.CHROME_EXTENSION_URL?.trim()}
          emailOpen={gmailOpenTo(user.email)}
          pickFeatures={!user.featuresChosenAt}
          demo={demo}
          hiddenCount={hiddenCount}
        />
      </AppShell>
    );
  }

  // Every count on Today is of rows, the same rows the list shows: an
  // assignment broken into steps counts each step.
  const rows = (bucket: UrgencyBucket): TodayRow[] =>
    (grouped.get(bucket) ?? []).map((r) => ({
      id: r.item.id,
      kind: r.item.kind,
      title: r.item.title,
      classLabel: r.item.classCode?.trim() || r.item.className,
      className: r.item.className,
      dueShort: dueShort(bucket, r.item.dueAt, user.timezone),
      estimatedMinutes: r.item.estimatedMinutes,
      reason: r.reason,
      description: r.item.description ? stripHtml(r.item.description).trim() || null : null,
      lmsLink: r.item.lmsLink,
    }));
  const sections: TodaySection[] = SECTION_ORDER.filter((b) => b !== "OVERDUE" && b !== "REVIEW" && grouped.has(b)).map((bucket) => ({
    key: bucket,
    title: SECTION_TITLES[bucket],
    rows: rows(bucket),
  }));
  const count = (bucket: UrgencyBucket) => grouped.get(bucket)?.length ?? 0;

  return (
    <AppShell active="/dashboard" userName={user.name ?? user.email}>
      {/* One column on phones; on wide screens the list on the left and the
          rest on the right. */}
      <div className="grid grid-cols-1 gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_340px]">
        <TodayBoard
          dateLabel={heroDate(now, user.timezone)}
          dueToday={count("TODAY")}
          dueLaterThisWeek={count("TOMORROW") + count("THIS_WEEK")}
          overdue={rows("OVERDUE")}
          review={rows("REVIEW")}
          sections={sections}
          emptyText="Nothing on file right now. New assignments show up here after a sync."
        >
          {canvas?.tokenRefused && <CanvasStoppedCard />}
          {(await searchParams)["calendar-link"] === "kept" && <CalendarLinkNote />}
          {features.has("risk") && <RiskStatusCard risk={risk} />}
          <WhatNowPanel />
          {/* Always here, so what it says after hiding stays on screen. */}
          <FinishedClassesCard classes={finishedClasses} />
          {!user.featuresChosenAt && !demo && <FeatureChooserCard />}
          {asksForClassTimes({ classCount, meetingCount, dismissed: timesNotNow }) && <ClassTimesCard recordOn={features.has("lectures")} />}
          {!hasAiConsent(user) && !(await cookies()).get(AI_NOT_NOW_COOKIE) && <AiConsentCard />}
          {emailAccount && emailAiChoice(user, emailAccount) === "ask" && <EmailAiAsk />}
          {checkOffNames && <CheckOffNote names={checkOffNames} />}
          {inApp && (
            <NativeReminders
              timezone={user.timezone}
              deadlines={reminderDeadlines.map((a) => ({
                title: a.name,
                className: a.class.name,
                dueAt: (a.dueAt as Date).toISOString(),
              }))}
            />
          )}
          {features.has("email") && pendingChangeCount > 0 && (
            <Link
              href="/email"
              className="card flex items-center gap-3 px-4 py-3.5 text-sm transition-colors hover:bg-surface-2"
            >
              <MailIcon className="h-[18px] w-[18px] flex-none text-ink-soft" />
              <span className="flex-1 text-ink">
                <strong className="font-semibold">{pendingChangeCount}</strong> email-derived change{pendingChangeCount === 1 ? "" : "s"} waiting on your decision
              </span>
              <span className="flex flex-none items-center gap-0.5 font-semibold">
                Review
                <ChevronRightIcon className="h-4 w-4" />
              </span>
            </Link>
          )}
          {canvas?.lastSyncedAt && (
            <Link href="/connect/canvas" className="self-start text-xs text-ink-faint underline-offset-4 hover:underline">
              Canvas last synced {formatPastMoment(canvas.lastSyncedAt, now, user.timezone)}
            </Link>
          )}
        </TodayBoard>

        <div className="flex flex-col gap-3 lg:pt-1">
          {gradeAlerts.length > 0 && <GradeAlertsCard alerts={gradeAlerts} tz={user.timezone} helpOn={features.has("get-help")} />}
          {planSessions.length > 0 && (
            <StudyPlanCard
              sessions={planSessions.map((s) => ({
                id: s.id,
                classId: s.classId,
                className: s.class.name,
                examName: s.exam.name,
                startsAt: s.startsAt.toISOString(),
                minutes: s.minutes,
                status: s.status,
              }))}
              doneThisWeek={weekKept.filter((s) => s.status === "DONE").length}
              plannedThisWeek={weekKept.length}
              tz={user.timezone}
            />
          )}
          {reviewByClass.size > 0 && <ReviewDueCard classes={[...reviewByClass.values()]} />}
          {features.has("assistant") && <AskPanel />}
        </div>
      </div>
    </AppShell>
  );
}
