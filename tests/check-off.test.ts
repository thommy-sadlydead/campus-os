import { beforeEach, describe, expect, it, vi } from "vitest";

// Checking work off (toggleWorkItemAction), with a pretend database. The page
// may be out of date, so what it asks for must win over what's stored.
type Row = Record<string, unknown>;
type Condition = unknown | { in?: unknown[]; notIn?: unknown[] };

const db = vi.hoisted(() => ({ assignment: {} as Row, task: {} as Row }));

function table(name: "assignment" | "task") {
  const matches = (where: Record<string, Condition>) =>
    Object.entries(where).every(([key, want]) => {
      const c = want as { in?: unknown[]; notIn?: unknown[] };
      if (Array.isArray(c?.in)) return c.in.includes(db[name][key]);
      if (Array.isArray(c?.notIn)) return !c.notIn.includes(db[name][key]);
      return db[name][key] === want;
    });
  return {
    findUnique: async () => ({ ...db[name] }),
    update: async ({ data }: { data: Row }) => Object.assign(db[name], data),
    updateMany: async ({ where, data }: { where: Record<string, Condition>; data: Row }) => {
      const hit = matches(where);
      if (hit) Object.assign(db[name], data);
      return { count: hit ? 1 : 0 };
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "me" }) }));
vi.mock("@/lib/prisma", () => ({ prisma: { assignment: table("assignment"), task: table("task") } }));

const { toggleWorkItemAction } = await import("@/app/dashboard/actions");

const mine = { classId: "c1", class: { userId: "me" } };
beforeEach(() => {
  db.assignment = { id: "a1", status: "NOT_STARTED", ...mine };
  db.task = { id: "t1", completed: false, completedAt: null, assignment: mine };
});

describe("checking off an assignment", () => {
  it("marks it done, and not done again", async () => {
    await toggleWorkItemAction("assignment", "a1", true);
    expect(db.assignment.status).toBe("SUBMITTED");
    await toggleWorkItemAction("assignment", "a1", false);
    expect(db.assignment.status).toBe("NOT_STARTED");
  });

  it.each(["SUBMITTED", "GRADED"])("leaves it %s when a page that's out of date checks it off", async (status) => {
    db.assignment.status = status;
    await toggleWorkItemAction("assignment", "a1", true);
    expect(db.assignment.status).toBe(status);
  });

  it("doesn't reset work that was started when it's already not done", async () => {
    db.assignment.status = "IN_PROGRESS";
    await toggleWorkItemAction("assignment", "a1", false);
    expect(db.assignment.status).toBe("IN_PROGRESS");
  });

  it("still means done from a page opened before the app sent which one", async () => {
    db.assignment.status = "SUBMITTED";
    await toggleWorkItemAction("assignment", "a1");
    expect(db.assignment.status).toBe("SUBMITTED");
  });

  it("refuses someone else's", async () => {
    db.assignment.class = { userId: "someone else" };
    await expect(toggleWorkItemAction("assignment", "a1", true)).rejects.toThrow("Not found.");
    expect(db.assignment.status).toBe("NOT_STARTED");
  });
});

describe("checking off a step", () => {
  it("marks it done, and not done again", async () => {
    await toggleWorkItemAction("task", "t1", true);
    expect(db.task).toMatchObject({ completed: true, completedAt: expect.any(Date) });
    await toggleWorkItemAction("task", "t1", false);
    expect(db.task).toMatchObject({ completed: false, completedAt: null });
  });

  it("keeps a step that was already done, and when it was done", async () => {
    const before = new Date("2026-12-01T12:00:00Z");
    Object.assign(db.task, { completed: true, completedAt: before });
    await toggleWorkItemAction("task", "t1", true);
    expect(db.task).toMatchObject({ completed: true, completedAt: before });
  });
});
