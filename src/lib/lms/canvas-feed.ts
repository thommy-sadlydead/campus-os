// Reads a Canvas calendar feed (Calendar → Calendar Feed), for students who
// connect Canvas without an access token. Pure, tested in
// tests/lms-canvas-feed.test.ts.
//
// The layout is the one Canvas's public code writes (instructure/canvas-lms,
// app/models/calendar_event.rb, IcalEvent#to_ics, read Dec 30, 2026):
//   SUMMARY  "Essay 1 [ENG-1400-02]", the course code last. A due date set
//            for one section or student adds "(Section 2)" before it.
//   URL      ".../calendar?include_contexts=course_11&...#assignment_501"
//   UID      event-assignment-501, event-assignment-override-9,
//            event-sub-assignment-71 or event-calendar-event-55
//   DTSTART  the due time in UTC, or only the date for work due at 11:59 PM.
// The feed covers the last 30 days and the next year.
//
// Courses and items get the ids Canvas's API gives them, the same ones the
// access token sync stores (canvas-sync.ts), so a student can switch
// between the two without anything showing up twice.

import { calendarOnlyExams, isExamLikeName } from "@/lib/lms/exams";
import type { FeedAnalysis, FeedInput, FeedItem } from "@/lib/lms/feed-courses";
import type { IcsEvent } from "@/lib/lms/ics";

/** "Essay 1 [ENG-1400-02]" as the title and the course code. */
function splitCode(summary: string): { title: string; code: string | null } {
  const m = summary.match(/^(.*\S)\s*\[([^[\]]+)\]$/s);
  return m ? { title: m[1], code: m[2].trim() } : { title: summary, code: null };
}

/** Takes the last "(...)" off, with any parentheses inside it. */
function withoutLastParenthesis(title: string): string {
  if (!title.endsWith(")")) return title;
  let depth = 0;
  for (let i = title.length - 1; i > 0; i--) {
    if (title[i] === ")") depth += 1;
    else if (title[i] === "(" && --depth === 0) return title.slice(0, i).trim() || title;
  }
  return title;
}

/** A discussion can have two due dates, listed as two items of one assignment. */
function discussionPart(title: string): string {
  if (/ Reply to Topic$/.test(title)) return ":topic";
  if (/ Required Replies \(\d+\)$/.test(title)) return ":replies";
  return "";
}

function originOf(url: string | null): string | null {
  try {
    return url ? new URL(url).origin : null;
  } catch {
    return null;
  }
}

function toItem(event: IcsEvent, title: string, courseKey: string): FeedItem | null {
  const uid = event.uid ?? "";
  const base = { courseKey, description: event.props["X-ALT-DESC"]?.trim() || event.description, at: event.start?.date ?? null };

  const eventId = uid.match(/^event-calendar-event-(\d+)$/)?.[1];
  if (eventId) {
    if (!isExamLikeName(title)) return null;
    return { ...base, id: `event:${eventId}`, kind: "exam", title, url: event.url, location: event.location, isExam: true };
  }

  const assignmentId = event.url?.match(/#assignment_(\d+)$/)?.[1] ?? uid.match(/^event-assignment-(\d+)$/)?.[1];
  if (!assignmentId) return null;
  const name = uid.startsWith("event-assignment-override-") ? withoutLastParenthesis(title) : title;
  const origin = originOf(event.url);
  return {
    ...base,
    id: `${assignmentId}${discussionPart(name)}`,
    kind: "assignment",
    title: name,
    url: origin ? `${origin}/courses/${courseKey}/assignments/${assignmentId}` : null,
    location: null,
    isExam: isExamLikeName(name),
  };
}

export function analyzeCanvasFeeds(feeds: FeedInput[]): FeedAnalysis {
  const located = feeds
    .flatMap((f) => f.calendar.events)
    .map((event) => ({
      event,
      ...splitCode(event.summary),
      courseId: event.url?.match(/[?&]include_contexts=course_(\d+)(?:[&#]|$)/)?.[1] ?? null,
    }));

  const codes = new Map<string, string>();
  const idsByCode = new Map<string, Set<string>>();
  for (const { courseId, code } of located) {
    if (!courseId || !code) continue;
    codes.set(courseId, code);
    idsByCode.set(code, (idsByCode.get(code) ?? new Set()).add(courseId));
  }

  const items: FeedItem[] = [];
  let ignored = 0;
  for (const { event, title, code, courseId } of located) {
    // An event for one section names the section, not the course; its code
    // still says which course, when only one course has that code.
    const sameCode = code ? [...(idsByCode.get(code) ?? [])] : [];
    const courseKey = courseId ?? (sameCode.length === 1 ? sameCode[0] : null);
    // Without a course it's the student's own event, or a group's.
    const item = courseKey ? toItem(event, title, courseKey) : null;
    if (item) items.push(item);
    else ignored += 1;
  }

  const keys = [...new Set(items.map((i) => i.courseKey))];
  const kept = keys.flatMap((key) => {
    const mine = items.filter((i) => i.courseKey === key);
    const work = mine.filter((i) => i.kind === "assignment");
    const exams = mine.filter((i) => i.kind === "exam").map((i) => ({ ...i, name: i.title }));
    const extra = new Set(calendarOnlyExams(exams, work.filter((i) => i.isExam).map((i) => i.title)).map((e) => e.id));
    return mine.filter((i) => i.kind === "assignment" || extra.has(i.id));
  });
  return {
    courses: keys
      .map((key) => ({ key, name: codes.get(key) ?? `Canvas course ${key}`, code: codes.get(key) ?? "" }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    items: kept,
    ignored,
  };
}
