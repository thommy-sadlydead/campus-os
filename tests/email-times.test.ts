import { beforeEach, describe, expect, it, vi } from "vitest";

// A time in an email is the student's: 2 PM must be compared, shown and saved
// as 2 PM where they are, not where the server is.

const db = vi.hoisted(() => ({
  exam: { findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
  pendingChange: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { proposeChange, resolvePendingChange } from "@/lib/pending-changes";

const TZ = "America/New_York";
const TWO_PM = "2027-01-20T19:00:00.000Z";
const propose = (newValueText: string, entityId: string | null = "x") =>
  proposeChange({
    userId: "u", classId: "c", sourceEmailId: "e", sourceLabel: "an email", entityType: "Exam", entityId, field: "examAt", newValueText, timeZone: TZ,
  }); // prettier-ignore
const saved = () => db.pendingChange.create.mock.calls.map(([call]) => call.data);

beforeEach(() => {
  for (const model of Object.values(db)) for (const fn of Object.values(model)) fn.mockReset();
  db.exam.findUnique.mockResolvedValue({ examAt: new Date(TWO_PM) });
});

describe("an exam time from an email", () => {
  it("asks nothing when it's the time on file, or names only its day", async () => {
    await propose("2027-01-20T14:00:00");
    await propose("2027-01-20");
    expect(saved().map((c) => c.status)).toEqual(["ACCEPTED", "ACCEPTED"]);
    expect(db.exam.update).not.toHaveBeenCalled();
  });

  it("is stored as an exact moment when it differs", async () => {
    await propose("2027-01-21T14:00:00");
    await propose("2027-01-21T14:00:00", null);
    expect(saved().map((c) => [c.status, c.newValueText])).toEqual([
      ["PENDING", "2027-01-21T19:00:00.000Z"],
      ["PENDING", "2027-01-21T19:00:00.000Z"],
    ]);
  });

  it("isn't asked about when it can't be read", async () => {
    await propose("next Friday");
    expect(saved()).toEqual([]);
  });

  it("is saved right when accepted, also for a question from before this was fixed", async () => {
    const change = { id: "p", userId: "u", classId: "c", status: "PENDING", entityType: "Exam", field: "examAt" };
    for (const newValueText of [TWO_PM, "2027-01-20T14:00:00"]) {
      db.pendingChange.findUnique.mockResolvedValue({ ...change, entityId: "x", newValueText });
      await resolvePendingChange("p", "u", "accept", TZ);
      expect(db.exam.update).toHaveBeenLastCalledWith({ where: { id: "x" }, data: { examAt: new Date(TWO_PM) } });
      db.pendingChange.findUnique.mockResolvedValue({ ...change, entityId: null, newValueText });
      await resolvePendingChange("p", "u", "accept", TZ);
      expect(db.exam.create.mock.lastCall?.[0].data.examAt).toEqual(new Date(TWO_PM));
    }
  });
});
