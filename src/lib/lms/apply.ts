// Writes what an LMS reported into the student's own classes, assignments
// and exams. Every provider's sync (Canvas, Schoology, the Brightspace and
// Blackboard calendar feeds) turns its data into LmsCourseInput and calls
// applyLmsCourses, so they all follow the same rules:
//
// - Identity is per account: (user, provider, course id) for a class and
//   (class, item id) for an assignment or exam. Classmates get their own
//   rows for a shared course; one student's sync never touches another's.
// - One course failing doesn't stop the rest. Each course is written on its
//   own, and a course whose assignments couldn't be loaded keeps the ones
//   already stored (assignments: null) rather than losing them.
// - Nothing the LMS stops listing is deleted, and a student's own marks
//   stick unless the LMS knows better (src/lib/lms/status.ts).
// - A date the student approved from an email (src/lib/pending-changes.ts)
//   stays until the LMS's own date changes; the newest news wins.
// - Rows are only written when something changed.
// - A course's name loses its section and term ("(01) 2026FA"), and an
//   exam the LMS gave no date gets the one written in its name ("Exam #2 –
//   October 30th"); see prepareCourse.
//
// Takes a PrismaClient rather than importing the app's singleton, so the
// CLI script (scripts/sync-canvas.ts) can use it too.

import type { PrismaClient } from "@prisma/client";
import { heuristicEstimateMinutes } from "@/lib/priority-engine";
import { decideAssignmentStatus, type LmsSubmission } from "@/lib/lms/status";
import type { LmsProvider } from "@/lib/lms/providers";
import type { ClassSyncResult } from "@/lib/lms/report";
import { recordGrade } from "@/lib/grade-records";
import { cleanCourseName } from "@/lib/lms/course-name";
import { examDateFromName } from "@/lib/lms/exams";

export interface LmsAssignmentInput {
  /** The LMS's id for it, unique within the course. */
  id: string;
  name: string;
  /** Directions, as HTML or plain text. */
  description: string | null;
  dueAt: Date | null;
  /** Undefined when this source doesn't say: what's stored is kept. */
  pointsPossible: number | null | undefined;
  /** Its page in the LMS. */
  url: string | null;
  /** What the LMS says about the student's own submission; null when it doesn't say. */
  submission: LmsSubmission | null;
  /** Whether the LMS takes submissions for it (see decideAssignmentStatus). */
  tracksSubmissions: boolean;
  /** Also list it on the Exams tab. */
  isExam: boolean;
}

/** An exam the LMS lists apart from any assignment (a calendar event). */
export interface LmsExamInput {
  /** Prefixed so it can't collide with an assignment id, e.g. "event:123". */
  id: string;
  name: string;
  examAt: Date | null;
  location: string | null;
  url: string | null;
}

export interface LmsCourseInput {
  id: string;
  name: string;
  /** The name was chosen on purpose (a student's rename, a section added to tell two sections apart): stored as given, not tidied. */
  nameIsFinal?: boolean;
  code: string;
  /** Null when they couldn't be loaded this time: what's stored is kept. */
  assignments: LmsAssignmentInput[] | null;
  exams: LmsExamInput[];
  /** Why assignments couldn't be loaded, for the sync report. */
  problem: string | null;
  /** The student's current grade, when the LMS shows it (Canvas only, so far). */
  grade?: { percent: number; letter: string | null } | null;
}

export interface ApplyResult {
  classes: ClassSyncResult[];
  reopened: { className: string; name: string }[];
  /** New assignments that came in checked off: already past, and the LMS doesn't say (see status.ts). */
  checkedOff: number;
}

const COLORS = 8;

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "P2002";
}

function sameTime(a: Date | null, b: Date | null): boolean {
  return (a?.getTime() ?? null) === (b?.getTime() ?? null);
}

/**
 * The date to store. It only moves when the LMS's own date did, so an LMS
 * that keeps repeating the old date doesn't undo one approved from an email.
 * Compared to the minute: Canvas says 11:59:59 PM with a token and 11:59:00
 * in its calendar link, and moving from one to the other isn't a new date.
 */
function nextDate(current: Date | null, lmsBefore: Date | null, lmsNow: Date | null): Date | null {
  const minute = (d: Date | null) => (d ? Math.floor(d.getTime() / 60_000) : null);
  return minute(lmsBefore) === minute(lmsNow) ? current : lmsNow;
}

/** Later entries with the same id are dropped (a calendar feed can list one event twice). */
function uniqueById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)));
}

/**
 * What a course looks like once stored: a tidied name, and a date for each
 * exam the LMS gave none, taken from its name when the name has exactly
 * one. This runs on every sync, before anything is compared with what's
 * stored, so a date the LMS later sets wins and one it never sets stays.
 */
function prepareCourse(course: LmsCourseInput, now: Date, tz: string): LmsCourseInput {
  return {
    ...course,
    name: course.nameIsFinal ? course.name : cleanCourseName(course.name),
    assignments: course.assignments
      ? course.assignments.map((a) => (a.isExam && !a.dueAt ? { ...a, dueAt: examDateFromName(a.name, now, tz) } : a))
      : null,
    exams: course.exams.map((e) => (e.examAt ? e : { ...e, examAt: examDateFromName(e.name, now, tz) })),
  };
}

async function timezoneOf(prisma: PrismaClient, userId: string): Promise<string> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } });
  return user?.timezone ?? "America/New_York";
}

/** Gives each new class the color the account uses least, so classes stay easy to tell apart. */
async function colorPicker(prisma: PrismaClient, userId: string): Promise<() => number> {
  const used = await prisma.class.findMany({ where: { userId, archived: false }, select: { color: true } });
  const counts = Array.from({ length: COLORS }, (_, i) => used.filter((c) => c.color === i + 1).length);
  return () => {
    const index = counts.indexOf(Math.min(...counts));
    counts[index] += 1;
    return index + 1;
  };
}

export async function applyLmsCourses(
  prisma: PrismaClient,
  userId: string,
  provider: LmsProvider,
  courses: LmsCourseInput[],
  now: Date,
  /** recordGrades: keep course grades (only for students with Grades on, see gradesOn). */
  options: { recordGrades?: boolean } = {}
): Promise<ApplyResult> {
  const result: ApplyResult = { classes: [], reopened: [], checkedOff: 0 };
  const nextColor = await colorPicker(prisma, userId);
  const tz = await timezoneOf(prisma, userId);

  for (const reported of uniqueById(courses)) {
    const course = prepareCourse(reported, now, tz);
    const classResult: ClassSyncResult = {
      name: course.name,
      assignments: course.assignments?.length ?? 0,
      newAssignments: 0,
      exams: 0,
      ...(course.problem ? { problem: course.problem } : {}),
    };
    try {
      const cls = await findOrCreateClass(prisma, userId, provider, course, nextColor);
      if (course.assignments) {
        const { created, reopened, checkedOff } = await applyAssignments(prisma, cls.id, course.assignments, now);
        classResult.newAssignments = created;
        result.reopened.push(...reopened.map((name) => ({ className: cls.name, name })));
        result.checkedOff += checkedOff;
      }
      classResult.exams = await applyExams(prisma, cls.id, course);
      if (options.recordGrades && course.grade) await recordGrade(prisma, cls.id, course.grade, "canvas", now);
    } catch (err) {
      console.error(`LMS sync (${provider}) couldn't save course ${course.id} for user ${userId}:`, err);
      classResult.problem = "Campus OS couldn't save this class. Sync again to retry.";
    }
    result.classes.push(classResult);
  }
  return result;
}

async function findOrCreateClass(
  prisma: PrismaClient,
  userId: string,
  provider: LmsProvider,
  course: LmsCourseInput,
  nextColor: () => number
) {
  const where = { userId_lmsProvider_lmsCourseId: { userId, lmsProvider: provider, lmsCourseId: course.id } };
  const existing = await prisma.class.findUnique({ where });
  if (existing) {
    if (existing.name === course.name && existing.code === course.code) return existing;
    return prisma.class.update({ where: { id: existing.id }, data: { name: course.name, code: course.code } });
  }
  try {
    return await prisma.class.create({
      data: { userId, lmsProvider: provider, lmsCourseId: course.id, name: course.name, code: course.code, color: nextColor() },
    });
  } catch (err) {
    // Another sync for this account (a double-click) created it a moment ago.
    if (!isUniqueViolation(err)) throw err;
    return prisma.class.findUniqueOrThrow({ where });
  }
}

async function applyAssignments(
  prisma: PrismaClient,
  classId: string,
  assignments: LmsAssignmentInput[],
  now: Date
): Promise<{ created: number; reopened: string[]; checkedOff: number }> {
  const stored = await prisma.assignment.findMany({
    where: { classId, lmsItemId: { not: null } },
    select: {
      id: true,
      lmsItemId: true,
      name: true,
      description: true,
      dueAt: true,
      lmsDueAt: true,
      pointsPossible: true,
      lmsUrl: true,
      status: true,
      lmsSubmission: true,
    },
  });
  const byItem = new Map(stored.map((a) => [a.lmsItemId as string, a]));
  let created = 0;
  let checkedOff = 0;
  const reopened: string[] = [];

  for (const input of uniqueById(assignments)) {
    const existing = byItem.get(input.id) ?? null;
    const dueAt = existing ? nextDate(existing.dueAt, existing.lmsDueAt, input.dueAt) : input.dueAt;
    const decision = decideAssignmentStatus({
      existing,
      reported: input.submission,
      tracksSubmissions: input.tracksSubmissions,
      dueAt,
      now,
    });

    if (!existing) {
      try {
        await prisma.assignment.create({
          data: {
            classId,
            lmsItemId: input.id,
            lmsUrl: input.url,
            lmsSubmission: decision.lmsSubmission,
            name: input.name,
            description: input.description,
            dueAt,
            lmsDueAt: input.dueAt,
            pointsPossible: input.pointsPossible ?? null,
            status: decision.status,
            // A heuristic estimate so the dashboard is useful immediately;
            // the AI breakdown (or the student) can refine it later.
            estimatedMinutes: heuristicEstimateMinutes({
              name: input.name,
              pointsPossible: input.pointsPossible ?? null,
              description: input.description,
            }),
          },
        });
        created += 1;
        if (decision.assumedDone) checkedOff += 1;
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
      }
      continue;
    }

    const data: Record<string, unknown> = {};
    if (existing.name !== input.name) data.name = input.name;
    if (existing.description !== input.description) data.description = input.description;
    if (!sameTime(existing.dueAt, dueAt)) data.dueAt = dueAt;
    if (!sameTime(existing.lmsDueAt, input.dueAt)) data.lmsDueAt = input.dueAt;
    if (input.pointsPossible !== undefined && existing.pointsPossible !== input.pointsPossible) data.pointsPossible = input.pointsPossible;
    if (input.url && existing.lmsUrl !== input.url) data.lmsUrl = input.url;
    if (existing.status !== decision.status) data.status = decision.status;
    if (existing.lmsSubmission !== decision.lmsSubmission) data.lmsSubmission = decision.lmsSubmission;
    if (Object.keys(data).length > 0) await prisma.assignment.update({ where: { id: existing.id }, data });
    if (decision.reopened) reopened.push(input.name);
  }

  return { created, reopened, checkedOff };
}

/**
 * The class's exams from this sync: assignments the LMS treats as exams,
 * plus exams it only lists on its calendar. An exam whose assignment the
 * LMS no longer treats as one (an older name rule caught "Final Draft"
 * once) is removed; the assignment stays, and an email change still
 * waiting on that exam is closed as rejected. Exams added by hand or from
 * an email have no lmsItemId and are never touched.
 */
async function applyExams(prisma: PrismaClient, classId: string, course: LmsCourseInput): Promise<number> {
  const fromAssignments = (course.assignments ?? [])
    .filter((a) => a.isExam)
    .map((a) => ({ id: a.id, name: a.name, examAt: a.dueAt, location: null, url: a.url }));
  const exams = uniqueById([...fromAssignments, ...course.exams]);

  const stored = await prisma.exam.findMany({
    where: { classId, lmsItemId: { not: null } },
    select: { id: true, lmsItemId: true, name: true, examAt: true, lmsExamAt: true, location: true, lmsUrl: true },
  });
  const byItem = new Map(stored.map((e) => [e.lmsItemId as string, e]));

  for (const exam of exams) {
    const existing = byItem.get(exam.id);
    if (!existing) {
      try {
        await prisma.exam.create({
          data: {
            classId,
            lmsItemId: exam.id,
            lmsUrl: exam.url,
            name: exam.name,
            examAt: exam.examAt,
            lmsExamAt: exam.examAt,
            location: exam.location,
          },
        });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
      }
      continue;
    }
    const data: Record<string, unknown> = {};
    if (existing.name !== exam.name) data.name = exam.name;
    const examAt = nextDate(existing.examAt, existing.lmsExamAt, exam.examAt);
    if (!sameTime(existing.examAt, examAt)) data.examAt = examAt;
    if (!sameTime(existing.lmsExamAt, exam.examAt)) data.lmsExamAt = exam.examAt;
    if (exam.url && existing.lmsUrl !== exam.url) data.lmsUrl = exam.url;
    // A room the student typed in stays; the LMS only fills an empty one.
    if (exam.location && !existing.location) data.location = exam.location;
    if (Object.keys(data).length > 0) await prisma.exam.update({ where: { id: existing.id }, data });
  }

  if (course.assignments) {
    const notExams = new Set(course.assignments.filter((a) => !a.isExam).map((a) => a.id));
    const remove = stored.filter((e) => notExams.has(e.lmsItemId as string)).map((e) => e.id);
    if (remove.length > 0) {
      await prisma.pendingChange.updateMany({
        where: { entityType: "Exam", entityId: { in: remove }, status: "PENDING" },
        data: { status: "REJECTED", resolvedAt: new Date() },
      });
      await prisma.exam.deleteMany({ where: { id: { in: remove } } });
    }
  }
  return exams.length;
}
