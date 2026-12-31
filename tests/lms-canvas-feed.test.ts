import { describe, it, expect, vi, afterEach } from "vitest";
import { analyzeFeeds } from "../src/lib/lms/feed-courses";
import { feedCourseInputs, syncFeedForUser, withStoredNames } from "../src/lib/lms/feed-sync";
import { parseIcs } from "../src/lib/lms/ics";
import { capabilitiesFor, namesWithoutSubmissionStatus } from "../src/lib/lms/providers";
import { createFakePrisma } from "./helpers/fake-prisma";

const fetchPublicText = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/lms/safe-fetch", async (original) => ({
  ...(await original<typeof import("../src/lib/lms/safe-fetch")>()),
  fetchPublicText,
}));
afterEach(() => vi.clearAllMocks());

const TZ = "America/New_York";
const NOW = new Date("2027-01-15T15:00:00Z");

// Made-up items in the layout Canvas's own public code writes
// (CalendarEvent::IcalEvent#to_ics in instructure/canvas-lms).
function item(uid: string, summary: string, when: string, context: string, anchor: string, more: string[] = []): string[] {
  return [`UID:event-${uid}`, `SUMMARY:${summary}`, when, `URL:https://canvas.school.edu/calendar?include_contexts=${context}&month=01&year=2027#${anchor}`, ...more];
}

function ics(events: string[][]): string {
  return [
    "BEGIN:VCALENDAR",
    "X-WR-CALNAME:Sam Student Calendar (Canvas)",
    ...events.flatMap((lines) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"]),
    "END:VCALENDAR",
  ].join("\r\n");
}

const analyze = (...events: string[][]) => analyzeFeeds("canvas", [{ key: "f", calendar: parseIcs(ics(events), TZ) }]);

const ESSAY = item("assignment-501", "Essay 1 [ENG-1400-02]", "DTSTART;VALUE=DATE;VALUE=DATE:20270120", "course_11", "assignment_501", [
  "DESCRIPTION:Two pages",
  "X-ALT-DESC;FMTTYPE=text/html:<p>Two pages</p>",
]);
const LAB = item("assignment-502", "Lab 3 [BIO-1000-01]", "DTSTART:20270121T190000Z", "course_22", "assignment_502", ["DTEND:20270121T190000Z"]);

describe("a Canvas calendar feed", () => {
  it("keeps work due at 11:59 PM, which Canvas lists as a whole day", () => {
    expect(analyze(ESSAY).items).toEqual([
      expect.objectContaining({ id: "501", kind: "assignment", title: "Essay 1", at: new Date("2027-01-21T04:59:00Z"), description: "<p>Two pages</p>" }),
    ]);
  });

  it("separates classes by Canvas's own course ids and links to the assignment", () => {
    const result = analyze(ESSAY, LAB);
    expect(result.courses).toEqual([
      { key: "22", name: "BIO-1000-01", code: "BIO-1000-01" },
      { key: "11", name: "ENG-1400-02", code: "ENG-1400-02" },
    ]);
    expect(result.items[1].url).toBe("https://canvas.school.edu/courses/22/assignments/502");
  });

  it("uses the assignment's id and plain name when a section or student has its own due date", () => {
    const own = item("assignment-override-9", "Essay (draft) 1 (Section 2 (evening)) [ENG-1400-02]", "DTSTART;VALUE=DATE:20270122", "course_11", "assignment_501");
    expect(analyze(own).items).toEqual([expect.objectContaining({ id: "501", title: "Essay (draft) 1" })]);
  });

  it("keeps both parts of a discussion with two due dates", () => {
    const topic = item("sub-assignment-71", "Week 2 Reply to Topic [ENG-1400-02]", "DTSTART;VALUE=DATE:20270120", "course_11", "assignment_600");
    const replies = item("sub-assignment-72", "Week 2 Required Replies (2) [ENG-1400-02]", "DTSTART;VALUE=DATE:20270123", "course_11", "assignment_600");
    expect(analyze(topic, replies).items.map((i) => [i.id, i.title])).toEqual([
      ["600:topic", "Week 2 Reply to Topic"],
      ["600:replies", "Week 2 Required Replies (2)"],
    ]);
  });

  it("takes exams from the calendar, not class meetings or the student's own events", () => {
    const exam = item("calendar-event-55", "Midterm Exam [ENG-1400-02]", "DTSTART:20270201T150000Z", "course_11", "calendar_event_55", ["DTEND:20270201T160000Z", "LOCATION:Room 4"]);
    const lecture = item("calendar-event-56", "Lecture [ENG-1400-02]", "DTSTART:20270202T150000Z", "course_11", "calendar_event_56");
    const own = item("calendar-event-57", "Eye exam", "DTSTART:20270203T150000Z", "user_5", "calendar_event_57");
    const result = analyze(ESSAY, exam, lecture, own);
    expect(result.items.slice(1)).toEqual([
      expect.objectContaining({ id: "event:55", kind: "exam", courseKey: "11", title: "Midterm Exam", location: "Room 4", at: new Date("2027-02-01T15:00:00Z") }),
    ]);
    expect(result.ignored).toBe(2);
  });

  it("puts a section's exam in its course, and doesn't list an exam twice", () => {
    const section = item("calendar-event-58", "Final Exam [ENG-1400-02]", "DTSTART:20270501T150000Z", "course_section_9", "calendar_event_58");
    expect(analyze(ESSAY, section).items[1]).toMatchObject({ id: "event:58", courseKey: "11" });
    const graded = item("assignment-503", "Final Exam [ENG-1400-02]", "DTSTART:20270501T150000Z", "course_11", "assignment_503");
    expect(analyze(graded, section).items.map((i) => i.id)).toEqual(["503"]);
  });
});

describe("switching a class from an access token to the calendar link", () => {
  it("keeps the class, its name, points, and what's turned in, and adds nothing twice", async () => {
    const { prisma, db } = createFakePrisma({
      class: [{ id: "c1", userId: "u", lmsProvider: "canvas", lmsCourseId: "11", name: "Composition", code: "ENG-1400-02", archived: false }],
      assignment: [
        { id: "a1", classId: "c1", lmsItemId: "501", name: "Essay 1", description: null, dueAt: null, pointsPossible: 50, lmsUrl: null, status: "SUBMITTED", lmsSubmission: "submitted" },
      ],
    });
    fetchPublicText.mockResolvedValue(ics([ESSAY, LAB]));
    const report = await syncFeedForUser(prisma, "u", "canvas", { feedUrls: ["https://canvas.school.edu/feeds/calendars/user_x.ics"] }, { courses: {} }, TZ, NOW);
    expect(report.error ?? null).toBeNull();
    expect(db.class.map((c) => c.name).sort()).toEqual(["BIO-1000-01", "Composition"]);
    expect(db.assignment).toHaveLength(2);
    expect(db.assignment[0]).toMatchObject({ pointsPossible: 50, status: "SUBMITTED", lmsSubmission: "submitted", dueAt: new Date("2027-01-21T04:59:00Z") });
  });

  it("still lets the student rename a class", () => {
    const analysis = withStoredNames(analyze(ESSAY), [{ lmsCourseId: "11", name: "Composition" }]);
    expect(analysis.courses[0].name).toBe("Composition");
    expect(feedCourseInputs("canvas", analysis, { courses: { "11": { name: "English" } } })[0]).toMatchObject({ id: "11", name: "English", code: "ENG-1400-02" });
  });
});

describe("what Canvas brings in by calendar link", () => {
  it("has directions, but not turned-in work or files", () => {
    expect(capabilitiesFor("canvas", "feed")).toEqual({ directions: true, submissionStatus: false, materials: false });
    expect(capabilitiesFor("canvas", null).submissionStatus).toBe(true);
    expect(namesWithoutSubmissionStatus([{ provider: "canvas", method: "feed" }])).toBe("Canvas");
  });
});
