// An approved date must survive moving between a Canvas token and a calendar link (nextDate in src/lib/lms/apply.ts).
import { describe, expect, it } from "vitest";
import { applyLmsCourses, type LmsCourseInput } from "@/lib/lms/apply";
import { analyzeCanvasFeeds } from "@/lib/lms/canvas-feed";
import { feedCourseInputs } from "@/lib/lms/feed-sync";
import { parseIcs } from "@/lib/lms/ics";
import { createFakePrisma } from "./helpers/fake-prisma";

const NOW = new Date("2027-01-20T12:00:00Z");
const API = new Date("2027-02-06T04:59:59Z"); // Feb 5, 11:59:59 PM Eastern
const APPROVED = new Date("2027-02-09T04:59:00Z");
const ics = [
  "BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:event-assignment-501", "DTSTART;VALUE=DATE:20270205", "SUMMARY:Essay 1 [ENG-1400-02]",
  "URL:https://canvas.example.edu/calendar?include_contexts=course_11&month=02&year=2027#assignment_501", "END:VEVENT", "END:VCALENDAR",
].join("\r\n");
const token = (): LmsCourseInput[] => [{
  id: "11", name: "English", code: "ENG-1400-02", problem: null, exams: [],
  assignments: [{ id: "501", name: "Essay 1", description: null, dueAt: API, pointsPossible: 10, url: null, submission: "unsubmitted", tracksSubmissions: true, isExam: false }],
}];
const link = () => feedCourseInputs("canvas", analyzeCanvasFeeds([{ calendar: parseIcs(ics, "America/New_York") } as never]), { courses: {} } as never);

describe.each([["token to link", token, link], ["link to token", link, token]])("%s", (_name, first, second) => {
  it("keeps one assignment", async () => {
    const { prisma, db } = createFakePrisma();
    await applyLmsCourses(prisma, "me", "canvas", first(), NOW);
    await applyLmsCourses(prisma, "me", "canvas", second(), NOW);
    expect(db.assignment).toHaveLength(1);
  });
  it("keeps the approved date", async () => {
    const { prisma, db } = createFakePrisma();
    await applyLmsCourses(prisma, "me", "canvas", first(), NOW);
    db.assignment[0].dueAt = APPROVED;
    await applyLmsCourses(prisma, "me", "canvas", first(), NOW);
    expect(db.assignment[0].dueAt).toEqual(APPROVED);
    await applyLmsCourses(prisma, "me", "canvas", second(), NOW);
    expect(db.assignment[0].dueAt).toEqual(APPROVED);
  });
});
