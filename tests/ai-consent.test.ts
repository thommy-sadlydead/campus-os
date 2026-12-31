import { describe, expect, it } from "vitest";
import { EMAIL_AI_WORDING_SINCE, emailAiChoice } from "@/lib/ai-consent";

const BEFORE = new Date("2026-11-01T12:00:00Z");
const AFTER = new Date(EMAIL_AI_WORDING_SINCE.getTime() + 1000);
const inbox = (connectedAt: Date, aiSorting: boolean | null = null) => ({ connectedAt, aiSorting });

describe("emailAiChoice", () => {
  it("asks a student who allowed AI and connected Gmail before the wording changed", () => {
    expect(emailAiChoice({ aiConsentAt: BEFORE }, inbox(BEFORE))).toBe("ask");
  });

  it("doesn't ask one who saw the new wording, allowing AI or connecting Gmail", () => {
    expect(emailAiChoice({ aiConsentAt: AFTER }, inbox(BEFORE))).toBe("allowed");
    expect(emailAiChoice({ aiConsentAt: BEFORE }, inbox(AFTER))).toBe("allowed");
  });

  it("keeps the answer", () => {
    expect(emailAiChoice({ aiConsentAt: BEFORE }, inbox(BEFORE, true))).toBe("allowed");
    expect(emailAiChoice({ aiConsentAt: BEFORE }, inbox(BEFORE, false))).toBe("declined");
    // Turning AI features off and on again doesn't undo a no to email.
    expect(emailAiChoice({ aiConsentAt: AFTER }, inbox(BEFORE, false))).toBe("declined");
  });

  it("is off with AI features off, whatever was answered", () => {
    expect(emailAiChoice({ aiConsentAt: null }, inbox(AFTER, true))).toBe("off");
  });
});
