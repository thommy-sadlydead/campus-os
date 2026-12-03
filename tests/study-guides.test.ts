import { describe, expect, it } from "vitest";
import { isStudyGuideRequest, savedNoteBody, savedNoteTitle } from "../src/lib/study-guides";
import { CUT_OFF_NOTE } from "../src/lib/study-agent/text";

const now = new Date("2026-12-03T23:30:00Z"); // Dec 3, 6:30 PM in New York; Dec 4 in Tokyo

describe("isStudyGuideRequest", () => {
  it("is the quick action, or a question that says study guide", () => {
    expect(isStudyGuideRequest({ quickAction: "study-guide" })).toBe(true);
    expect(isStudyGuideRequest({ question: "create me a study guide" })).toBe(true);
    expect(isStudyGuideRequest({ question: "Make a Study-Guide for Quiz 4" })).toBe(true);
    expect(isStudyGuideRequest({ question: "studyguide for the midterm please" })).toBe(true);
    expect(isStudyGuideRequest({ question: "Can you make study guides for both exams?" })).toBe(true);
  });

  it("isn't other questions or quick actions", () => {
    expect(isStudyGuideRequest({ quickAction: "quiz-me" })).toBe(false);
    expect(isStudyGuideRequest({ question: "Help me study for my quiz" })).toBe(false);
    expect(isStudyGuideRequest({ question: "make it shorter" })).toBe(false);
    expect(isStudyGuideRequest({})).toBe(false);
  });
});

describe("savedNoteTitle", () => {
  it("uses the answer's first heading, without markdown", () => {
    expect(savedNoteTitle("Intro line\n## **Quiz 4** study guide ##\n# Later", "Study guide", now, "America/New_York")).toBe("Quiz 4 study guide");
    expect(savedNoteTitle("# `Cell` _cycle_\n", "Study guide", now, "America/New_York")).toBe("Cell cycle");
  });

  it("ignores deeper headings and code, and falls back to the label and the student's date", () => {
    expect(savedNoteTitle("#### Too deep\nplain text", "Study guide", now, "America/New_York")).toBe("Study guide · Dec 3");
    expect(savedNoteTitle("no headings at all", "From the assistant", now, "Asia/Tokyo")).toBe("From the assistant · Dec 4");
    expect(savedNoteTitle("#hashtag isn't a heading", "Study guide", now, "America/New_York")).toBe("Study guide · Dec 3");
  });

  it("cuts a very long heading", () => {
    const title = savedNoteTitle(`## ${"word ".repeat(60)}`, "Study guide", now, "America/New_York");
    expect(title.length).toBeLessThanOrEqual(100);
    expect(title.endsWith("…")).toBe(true);
  });
});

describe("savedNoteBody", () => {
  it("drops the cut-off line, which only makes sense in the conversation", () => {
    expect(savedNoteBody(`## Guide\n- a${CUT_OFF_NOTE}`)).toBe("## Guide\n- a");
    expect(savedNoteBody("  ## Guide\n- a  \n")).toBe("## Guide\n- a");
  });
});
