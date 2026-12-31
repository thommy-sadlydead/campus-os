import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  QUESTION_LIMITS,
  questionAllowance,
  questionLimitMessage,
  questionLimitsFor,
  questionsLeftNote,
} from "@/lib/question-limit";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const now = new Date("2026-12-30T17:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);
const { standard, subscriber } = QUESTION_LIMITS;

describe("questionAllowance", () => {
  it("starts full", () => {
    expect(questionAllowance([], standard, now)).toEqual({ left: 10, reached: null, nextAt: null });
  });

  it("frees one up a day after the oldest of the day's questions", () => {
    const asked = Array.from({ length: 10 }, (_, i) => ago((i + 1) * HOUR));
    expect(questionAllowance(asked, standard, now)).toEqual({ left: 0, reached: "day", nextAt: new Date(now.getTime() + 14 * HOUR) });
    expect(questionAllowance(asked.slice(1), standard, now).left).toBe(1);
  });

  it("stops at the 30-day limit even on a quiet day", () => {
    const asked = Array.from({ length: 50 }, (_, i) => ago(2 * DAY + i * HOUR));
    const result = questionAllowance(asked, standard, now);
    expect(result).toMatchObject({ left: 0, reached: "month" });
    expect(result.nextAt).toEqual(new Date(now.getTime() + 28 * DAY - 49 * HOUR));
  });

  it("forgets questions older than 30 days", () => {
    expect(questionAllowance(Array.from({ length: 60 }, () => ago(31 * DAY)), standard, now).left).toBe(10);
  });

  it("still says when, for an account over a limit that got lower", () => {
    const asked = Array.from({ length: 40 }, (_, i) => ago((i + 1) * 60_000));
    const { nextAt } = questionAllowance(asked, standard, now);
    // Only once the count drops below 10: the 10th newest has to age out.
    expect(nextAt).toEqual(new Date(now.getTime() + DAY - 10 * 60_000));
  });
});

it("gives more to subscribers and free-access accounts only", () => {
  expect(questionLimitsFor({ kind: "free" })).toBe(subscriber);
  expect(questionLimitsFor({ kind: "trial", trialEndsAt: now, daysLeft: 1 })).toBe(standard);
  expect(questionLimitsFor({ kind: "none", trialEndedAt: now })).toBe(standard);
});

it("tells the student when they can ask again, in their time zone", () => {
  const reached = { left: 0, reached: "day" as const, nextAt: new Date("2026-12-31T20:40:00Z") };
  const message = questionLimitMessage(reached, standard, { tz: "America/New_York", canUpgrade: true });
  expect(message).toContain("your 10 questions");
  expect(message).toContain("Thursday, December 31 at 3:40 PM");
  expect(message).toContain("Subscribers get more");
  expect(questionLimitMessage(reached, subscriber, { tz: "America/New_York", canUpgrade: false })).not.toContain("Subscribers");
});

it("mentions what's left only when it's nearly out", () => {
  expect(questionsLeftNote(undefined)).toBeNull();
  expect(questionsLeftNote(4)).toBeNull();
  expect(questionsLeftNote(1)).toBe("1 question left for now.");
  expect(questionsLeftNote(0)).toBe("That was your last question for now.");
});

const db = vi.hoisted(() => ({ rows: [] as { id: string; key: string; createdAt: Date }[], access: { kind: "none" } as { kind: string } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/billing-server", () => ({ getAccess: async () => db.access }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    rateLimitEvent: {
      findMany: async ({ where }: { where: { key: string; id?: { not: string } } }) =>
        db.rows.filter((r) => r.key === where.key && r.id !== where.id?.not),
      count: async ({ where }: { where: { key: string } }) => db.rows.filter((r) => r.key === where.key).length,
      create: async ({ data }: { data: { key: string } }) => {
        const row = { id: String(db.rows.length + Math.random()), key: data.key, createdAt: new Date() };
        db.rows.push(row);
        return row;
      },
      deleteMany: async ({ where }: { where: { id?: string } }) => {
        if (where.id) db.rows = db.rows.filter((r) => r.id !== where.id);
      },
    },
  },
}));

describe("takeQuestion", () => {
  const student = { id: "s1", timezone: "America/New_York" };
  beforeEach(() => {
    db.rows = [];
    db.access = { kind: "none" };
  });

  it("allows 10, refuses the 11th, and leaves other students alone", async () => {
    const { takeQuestion } = await import("@/lib/question-limit-server");
    for (let i = 9; i >= 0; i--) expect(await takeQuestion(student)).toMatchObject({ ok: true, left: i });
    expect(await takeQuestion(student)).toMatchObject({ ok: false });
    expect(await takeQuestion({ ...student, id: "s2" })).toMatchObject({ ok: true, left: 9 });
    db.access = { kind: "subscribed" };
    expect(await takeQuestion(student)).toMatchObject({ ok: true, left: 29 });
  });

  it("never answers more than the limit when many are asked at once", async () => {
    const { takeQuestion } = await import("@/lib/question-limit-server");
    const burst = await Promise.all(Array.from({ length: 60 }, () => takeQuestion(student)));
    expect(burst.filter((t) => t.ok).length).toBeLessThanOrEqual(10);
    expect(db.rows.filter((r) => r.key === "question:s1").length).toBeLessThanOrEqual(10);
  });

  it("gives back a question that got no answer", async () => {
    const { takeQuestion } = await import("@/lib/question-limit-server");
    const taken = await takeQuestion(student);
    if (taken.ok) await taken.giveBack();
    expect(await takeQuestion(student)).toMatchObject({ ok: true, left: 9 });
  });
});
