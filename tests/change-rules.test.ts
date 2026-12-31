import { describe, it, expect } from "vitest";
import { decideChangeOutcome, findByHint, isUsableValue, normalizeForCompare, isAllowedField, parseEmailDate, ENTITY_FIELDS } from "../src/lib/change-rules";

describe("normalizeForCompare", () => {
  it("treats equivalent ISO date strings as equal even with different formatting", () => {
    expect(normalizeForCompare("examAt", "2026-09-03T14:00:00.000Z")).toBe(
      normalizeForCompare("examAt", "2026-09-03T14:00:00Z")
    );
  });

  it("treats equivalent numbers as equal even with different string formatting", () => {
    expect(normalizeForCompare("weight", "12")).toBe(normalizeForCompare("weight", "12.0"));
  });

  it("is case- and whitespace-insensitive for plain text fields", () => {
    expect(normalizeForCompare("location", "  Engineering Hall 210  ")).toBe(
      normalizeForCompare("location", "engineering hall 210")
    );
  });

  it("treats null as the empty string", () => {
    expect(normalizeForCompare("location", null)).toBe("");
  });
});

describe("parseEmailDate", () => {
  const at = (value: string, tz = "America/New_York") => parseEmailDate(value, tz)?.toISOString() ?? null;

  it("reads a time with no zone where the student is, in winter and in summer", () => {
    expect(at("2027-01-20T14:00:00")).toBe("2027-01-20T19:00:00.000Z");
    expect(at("2027-07-20 14:00")).toBe("2027-07-20T18:00:00.000Z");
    expect(at("2027-01-20T14:00:00", "America/Los_Angeles")).toBe("2027-01-20T22:00:00.000Z");
  });

  it("keeps a zone the value names", () => {
    expect(at("2027-01-20T14:00:00.000Z")).toBe("2027-01-20T14:00:00.000Z");
    expect(at("2027-01-20T14:00:00-08:00")).toBe("2027-01-20T22:00:00.000Z");
  });

  it("puts a day with no time at the end of that day, not the evening before", () => {
    expect(at("2027-01-20")).toBe("2027-01-21T04:59:00.000Z");
  });

  it("refuses what isn't a date", () => {
    for (const value of ["", "next Friday", "2027-13-40", "2027-01-20T14:00 or so"]) expect(at(value)).toBeNull();
  });
});

describe("decideChangeOutcome", () => {
  it("returns 'same' when the new value matches what's already on file", () => {
    expect(decideChangeOutcome("2026-09-03T14:00:00Z", "2026-09-03T14:00:00.000Z", "examAt")).toBe("same");
  });

  it("asks when there's nothing on file yet, because anyone can send an email", () => {
    expect(decideChangeOutcome(null, "Engineering Hall 210", "location")).toBe("ask");
    expect(decideChangeOutcome("", "Engineering Hall 210", "location")).toBe("ask");
  });

  it("asks when the new value genuinely differs from an existing value", () => {
    // The canonical example from the spec: schedule says Tuesday, email says Wednesday.
    expect(decideChangeOutcome("2026-09-01T14:00:00Z", "2026-09-02T15:00:00Z", "examAt")).toBe("ask");
  });

  it("never auto-applies over an existing value, even a short/likely one", () => {
    expect(decideChangeOutcome("A-", "A", "currentGrade")).toBe("ask");
  });
});

describe("isUsableValue", () => {
  it("drops dates and numbers that can't be read", () => {
    expect(isUsableValue("dueAt", "2026-10-09T10:00:00")).toBe(true);
    expect(isUsableValue("dueAt", "next Friday")).toBe(false);
    expect(isUsableValue("weight", "20")).toBe(true);
    expect(isUsableValue("weight", "a lot")).toBe(false);
    expect(isUsableValue("location", "  ")).toBe(false);
    expect(isUsableValue("location", "Room 2")).toBe(true);
  });
});

describe("findByHint", () => {
  const exams = [{ name: "Exam 1" }, { name: "Exam 2" }, { name: "Final" }];
  it("finds the one the email names", () => {
    expect(findByHint(exams, "exam 2")?.name).toBe("Exam 2");
    expect(findByHint(exams, "Final exam")).toBeNull(); // "exam" fits two others as well
    expect(findByHint([{ name: "Lab report" }, { name: "Essay" }], "the report")?.name).toBe("Lab report");
    expect(findByHint([{ name: "Quiz 1" }, { name: "Quiz 10" }], "Quiz 1")?.name).toBe("Quiz 1");
  });
  it("gives up when it could be several", () => {
    expect(findByHint(exams, "Exam 3")).toBeNull();
    expect(findByHint(exams, "exam")).toBeNull();
    expect(findByHint(exams, "")).toBeNull();
  });
});

describe("isAllowedField / ENTITY_FIELDS", () => {
  it("accepts every documented field for each entity type", () => {
    for (const [entityType, fields] of Object.entries(ENTITY_FIELDS)) {
      for (const field of fields) {
        expect(isAllowedField(entityType as any, field)).toBe(true);
      }
    }
  });

  it("rejects a field not in the allowlist — defense against a hallucinated field name", () => {
    expect(isAllowedField("Assignment", "userId")).toBe(false);
    expect(isAllowedField("Exam", "id")).toBe(false);
    expect(isAllowedField("Class", "passwordHash")).toBe(false);
  });
});
