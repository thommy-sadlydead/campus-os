import { beforeEach, describe, expect, it, vi } from "vitest";

// What an email may do on its own: nothing but ask.

const db = vi.hoisted(() => ({
  assignment: { findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
  class: { findUnique: vi.fn(), update: vi.fn() },
  pendingChange: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { proposeChange, resolvePendingChange } from "@/lib/pending-changes";

const base = { userId: "u", classId: "c", sourceEmailId: "e", sourceLabel: "an email from Dr. Smith", timeZone: "America/New_York" };
const saved = () => db.pendingChange.create.mock.calls.map(([call]) => call.data);

beforeEach(() => {
  for (const model of Object.values(db)) for (const fn of Object.values(model)) fn.mockReset();
});

describe("a fact from an email", () => {
  it("doesn't fill in an empty due date or room; it asks", async () => {
    db.assignment.findUnique.mockResolvedValue({ dueAt: null });
    await proposeChange({ ...base, entityType: "Assignment", entityId: "a", field: "dueAt", newValueText: "2026-10-09T10:00:00Z" });
    db.class.findUnique.mockResolvedValue({ room: "" });
    await proposeChange({ ...base, entityType: "Class", entityId: "c", field: "room", newValueText: "Room 2" });
    expect(db.assignment.update).not.toHaveBeenCalled();
    expect(db.class.update).not.toHaveBeenCalled();
    expect(saved().map((c) => c.status)).toEqual(["PENDING", "PENDING"]);
    expect(saved()[0].reason).toBe("an email from Dr. Smith has something that isn't on file yet.");
  });

  it("asks nothing when it matches, or can't be read", async () => {
    db.assignment.findUnique.mockResolvedValue({ dueAt: new Date("2026-10-09T10:00:00Z") });
    await proposeChange({ ...base, entityType: "Assignment", entityId: "a", field: "dueAt", newValueText: "2026-10-09T10:00:00.000Z" });
    await proposeChange({ ...base, entityType: "Assignment", entityId: "a", field: "dueAt", newValueText: "next Friday" });
    await proposeChange({ ...base, entityType: "Assignment", entityId: null, field: "dueAt", newValueText: "soon" });
    expect(saved().map((c) => c.status)).toEqual(["ACCEPTED"]);
    expect(db.assignment.update).not.toHaveBeenCalled();
  });

  it("is saved once the student accepts it", async () => {
    db.pendingChange.findUnique.mockResolvedValue({
      id: "p", userId: "u", classId: "c", status: "PENDING", entityType: "Class", entityId: "c", field: "room", newValueText: "Room 2",
    }); // prettier-ignore
    await resolvePendingChange("p", "u", "accept", "America/New_York");
    expect(db.class.update).toHaveBeenCalledWith({ where: { id: "c" }, data: { room: "Room 2" } });
    await expect(resolvePendingChange("p", "someone else", "accept", "America/New_York")).rejects.toThrow("Not found.");
  });
});
